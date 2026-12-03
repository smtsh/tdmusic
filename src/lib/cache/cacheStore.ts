import Dexie, { type EntityTable, type Table } from "dexie";

import {
  audioFilesTotalBytes,
  clearAudioFiles,
  deleteAudioFile,
  installMemoryAudioFileDiskForTests,
  readAudioFile,
} from "./audioDisk";
import { blobForPlayableObjectUrl } from "./audioMimeFromPath";

export type TrackCacheMeta = {
  sourceUrl: string;
  id?: string;
  status: "pending" | "ready";
  downloadedAt: number;
};

export type ExtractedTrackMeta = {
  sourceUrl: string;
  title?: string;
  artist?: string;
  album?: string;
  updatedAt: number;
};

/** A user-requested (manual) download that has not finished yet. */
export type DownloadQueueEntry = {
  sourceUrl: string;
  id?: string;
  addedAt: number;
};

export const AUDIO_FILE_KEY = "__audio__";
export const COVER_FILE_KEY = "__cover__";
const KEY_SEP = "\0";

const db = new Dexie("music-cache") as Dexie & {
  meta: EntityTable<TrackCacheMeta, "sourceUrl">;
  /** Outbound keys from `fileRecordKey`; values are raw Blobs. */
  files: Table<Blob, string>;
  trackMeta: EntityTable<ExtractedTrackMeta, "sourceUrl">;
  downloadQueue: EntityTable<DownloadQueueEntry, "sourceUrl">;
};

db.version(1).stores({
  meta: "sourceUrl",
  files: "",
  trackMeta: "sourceUrl",
});

db.version(2).stores({
  downloadQueue: "sourceUrl, addedAt",
});

const blobUrlCache = new Map<string, string>();

export function fileRecordKey(sourceUrl: string, relativePath: string) {
  return `${sourceUrl}${KEY_SEP}${relativePath}`;
}

function revokeAllBlobUrls() {
  for (const [, url] of blobUrlCache) {
    URL.revokeObjectURL(url);
  }
  blobUrlCache.clear();
}

function revokeBlobUrlsForSource(sourceUrl: string) {
  const prefix = `${sourceUrl}${KEY_SEP}`;
  for (const [key, url] of blobUrlCache) {
    if (key.startsWith(prefix)) {
      URL.revokeObjectURL(url);
      blobUrlCache.delete(key);
    }
  }
}

export async function isTrackCached(sourceUrl: string): Promise<boolean> {
  const meta = await db.meta.get(sourceUrl);
  return meta?.status === "ready";
}

export async function getCachedFile(
  sourceUrl: string,
  relativePath: string = AUDIO_FILE_KEY,
): Promise<Blob | null> {
  if (relativePath === AUDIO_FILE_KEY) {
    const file = await readAudioFile(sourceUrl);
    if (file) return file;
  }
  const blob = await db.files.get(fileRecordKey(sourceUrl, relativePath));
  return blob instanceof Blob ? blob : null;
}

export async function getCachedBlobUrl(
  sourceUrl: string,
  relativePath: string = AUDIO_FILE_KEY,
): Promise<string | null> {
  const cacheKey = fileRecordKey(sourceUrl, relativePath);
  const existing = blobUrlCache.get(cacheKey);
  if (existing) return existing;

  const blob = await getCachedFile(sourceUrl, relativePath);
  if (!blob) return null;

  const forUrl = relativePath === AUDIO_FILE_KEY ? blobForPlayableObjectUrl(sourceUrl, blob) : blob;
  const url = URL.createObjectURL(forUrl);
  blobUrlCache.set(cacheKey, url);
  return url;
}

export function peekBlobUrl(
  sourceUrl: string,
  relativePath: string = AUDIO_FILE_KEY,
): string | undefined {
  return blobUrlCache.get(fileRecordKey(sourceUrl, relativePath));
}

const AUDIO_BLOB_KEY_SUFFIX = `${KEY_SEP}${AUDIO_FILE_KEY}`;

/** Drop audio object URLs other than `keepUrl`. Cover URLs stay. */
export function releaseAudioBlobUrlsExcept(keepUrl: string | null): void {
  for (const [key, url] of blobUrlCache) {
    if (!key.endsWith(AUDIO_BLOB_KEY_SUFFIX)) continue;
    if (keepUrl != null && url === keepUrl) continue;
    URL.revokeObjectURL(url);
    blobUrlCache.delete(key);
  }
}

export async function putFiles(
  sourceUrl: string,
  entries: Array<{ relativePath: string; blob: Blob }>,
) {
  await db.files.bulkPut(
    entries.map((entry) => entry.blob),
    entries.map((entry) => fileRecordKey(sourceUrl, entry.relativePath)),
  );
}

export async function putMeta(meta: TrackCacheMeta) {
  await db.meta.put(meta);
}

export async function putExtractedTrackMeta(meta: ExtractedTrackMeta) {
  await db.trackMeta.put(meta);
}

export async function getExtractedTrackMeta(sourceUrl: string): Promise<ExtractedTrackMeta | null> {
  return (await db.trackMeta.get(sourceUrl)) ?? null;
}

export type CachedFileInfo = { size: number; type: string };

/** What IndexedDB holds for one track (audio, extracted cover, tags). */
export type TrackCacheDetails = {
  status: TrackCacheMeta["status"] | null;
  downloadedAt: number | null;
  audio: CachedFileInfo | null;
  cover: CachedFileInfo | null;
  extracted: ExtractedTrackMeta | null;
};

function fileInfo(blob: Blob | null): CachedFileInfo | null {
  return blob ? { size: blob.size, type: blob.type } : null;
}

export async function getTrackCacheDetails(sourceUrl: string): Promise<TrackCacheDetails> {
  const [meta, audio, cover, extracted] = await Promise.all([
    db.meta.get(sourceUrl),
    getCachedFile(sourceUrl, AUDIO_FILE_KEY),
    getCachedFile(sourceUrl, COVER_FILE_KEY),
    getExtractedTrackMeta(sourceUrl),
  ]);
  return {
    status: meta?.status ?? null,
    downloadedAt: meta?.downloadedAt ?? null,
    audio: fileInfo(audio),
    cover: fileInfo(cover),
    extracted,
  };
}

export async function listTrackMetas(): Promise<TrackCacheMeta[]> {
  return db.meta.toArray();
}

/** Total size of on-disk audio files plus cover (and legacy audio) blobs. */
export async function getMusicCacheSizeBytes(): Promise<number> {
  let total = await audioFilesTotalBytes();
  await db.files.each((value) => {
    if (value instanceof Blob) total += value.size;
  });
  return total;
}

export async function deleteTrackCacheRecords(sourceUrl: string): Promise<void> {
  revokeBlobUrlsForSource(sourceUrl);
  await deleteAudioFile(sourceUrl);

  await db.transaction("rw", db.meta, db.files, db.trackMeta, async () => {
    await Promise.all([
      db.meta.delete(sourceUrl),
      db.trackMeta.delete(sourceUrl),
      db.files.where(":id").startsWith(`${sourceUrl}${KEY_SEP}`).delete(),
    ]);
  });
}

export async function clearAllCacheRecords(): Promise<void> {
  revokeAllBlobUrls();
  await clearAudioFiles();

  await db.transaction("rw", db.meta, db.files, db.trackMeta, async () => {
    await Promise.all([db.meta.clear(), db.files.clear(), db.trackMeta.clear()]);
  });
}

/** Manual download queue, oldest first. */
export async function listDownloadQueue(): Promise<DownloadQueueEntry[]> {
  return db.downloadQueue.orderBy("addedAt").toArray();
}

export async function putDownloadQueueEntries(entries: DownloadQueueEntry[]): Promise<void> {
  await db.downloadQueue.bulkPut(entries);
}

export async function deleteDownloadQueueEntry(sourceUrl: string): Promise<void> {
  await db.downloadQueue.delete(sourceUrl);
}

export async function clearDownloadQueue(): Promise<void> {
  await db.downloadQueue.clear();
}

/** Clear all records and in-memory blob URLs (tests). */
export async function resetCacheDbForTests(): Promise<void> {
  installMemoryAudioFileDiskForTests();
  await Promise.all([clearAllCacheRecords(), clearDownloadQueue()]);
}

/** @deprecated Prefer resetCacheDbForTests */
export function resetBlobUrlCacheForTests() {
  revokeAllBlobUrls();
}
