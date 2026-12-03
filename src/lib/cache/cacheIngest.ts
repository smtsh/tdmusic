import { writeAudioFile } from "./audioDisk";
import { isTrackCached, putMeta, deleteTrackCacheRecords, type TrackCacheMeta } from "./cacheStore";
import { ensureQuota } from "./cacheEviction";
import {
  reportCacheDownload,
  reportCacheDownloadFailure,
  clearCacheDownloadState,
} from "./cacheDownloadState";
import {
  startAudioDownloadJob,
  type AudioDownloadJob,
  type DownloadPriority,
} from "./downloadLimiter";
import {
  isMusicCacheStorageError,
  isMusicCacheUnavailable,
  markMusicCacheUnavailable,
  musicCacheUnavailableError,
} from "./musicCacheAvailability";
import { isPlayablePath } from "../paths";

export type CacheProgress = {
  phase: "download" | "done";
  loaded: number;
  total: number | null;
};

const ensureInFlight = new Map<string, AudioDownloadJob<void>>();

function isAbortError(error: unknown): boolean {
  // Duck-type by name: jsdom's DOMException is not `instanceof` the Vitest realm's Error.
  return (
    typeof error === "object" && error !== null && "name" in error && error.name === "AbortError"
  );
}

function emitProgress(
  sourceUrl: string,
  id: string | undefined,
  progress: CacheProgress,
  onProgress?: (progress: CacheProgress) => void,
) {
  reportCacheDownload(sourceUrl, id, progress);
  onProgress?.(progress);
}

function countingStream(
  sourceUrl: string,
  id: string | undefined,
  total: number | null,
  onProgress: ((progress: CacheProgress) => void) | undefined,
): { stream: TransformStream<Uint8Array, Uint8Array>; bytes: () => number } {
  let loaded = 0;
  const stream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      loaded += chunk.byteLength;
      emitProgress(sourceUrl, id, { phase: "download", loaded, total }, onProgress);
      controller.enqueue(chunk);
    },
  });
  return { stream, bytes: () => loaded };
}

async function downloadAndStore(
  sourceUrl: string,
  signal: AbortSignal,
  id?: string,
  onProgress?: (progress: CacheProgress) => void,
): Promise<void> {
  emitProgress(sourceUrl, id, { phase: "download", loaded: 0, total: null }, onProgress);

  try {
    const pendingMeta: TrackCacheMeta = {
      sourceUrl,
      id,
      status: "pending",
      downloadedAt: Date.now(),
    };
    await putMeta(pendingMeta);
    const response = await fetch(sourceUrl, { cache: "no-cache", signal });
    if (!response.ok) {
      throw new Error(`downloadFailed:${response.status}`);
    }
    signal.throwIfAborted();

    const totalHeader = response.headers.get("Content-Length");
    const parsedTotal = totalHeader ? Number.parseInt(totalHeader, 10) : Number.NaN;
    const total = Number.isFinite(parsedTotal) ? parsedTotal : null;
    if (total != null) await ensureQuota(total);

    const source = response.body ?? (await response.blob()).stream();
    const counted = countingStream(sourceUrl, id, total, onProgress);
    await writeAudioFile(sourceUrl, source.pipeThrough(counted.stream), signal);
    if (total == null) await ensureQuota(0);

    const meta: TrackCacheMeta = {
      sourceUrl,
      id,
      status: "ready",
      downloadedAt: Date.now(),
    };
    await putMeta(meta);
    const loaded = counted.bytes();
    emitProgress(sourceUrl, id, { phase: "done", loaded, total: total ?? loaded }, onProgress);
  } catch (error) {
    if (isMusicCacheStorageError(error)) markMusicCacheUnavailable();
    await deleteTrackCacheRecords(sourceUrl).catch(() => {});
    emitProgress(sourceUrl, id, { phase: "done", loaded: 0, total: 0 }, onProgress);
    throw error;
  }
}

/** Cache playable audio (http(s) or site-absolute). No-op for other paths. */
export type EnsureTrackCachedOptions = {
  onProgress?: (progress: CacheProgress) => void;
  priority?: DownloadPriority;
};

export async function ensureTrackCached(
  sourceUrl: string,
  id?: string,
  options?: EnsureTrackCachedOptions,
): Promise<void> {
  if (!isPlayablePath(sourceUrl)) return;
  if (isMusicCacheUnavailable()) throw musicCacheUnavailableError();

  const onProgress = options?.onProgress;
  const priority = options?.priority ?? "normal";

  let cached = false;
  try {
    cached = await isTrackCached(sourceUrl);
  } catch (error) {
    if (isMusicCacheStorageError(error)) markMusicCacheUnavailable();
    throw error;
  }
  if (cached) {
    onProgress?.({ phase: "done", loaded: 0, total: 0 });
    return;
  }

  const existing = ensureInFlight.get(sourceUrl);
  if (existing) {
    existing.raisePriority(priority);
    await existing.done;
    return;
  }

  const job = startAudioDownloadJob(
    (signal) => downloadAndStore(sourceUrl, signal, id, onProgress),
    priority,
  );
  const done = job.done
    .catch((error: unknown) => {
      if (ensureInFlight.get(sourceUrl)?.done === done && !isAbortError(error)) {
        reportCacheDownloadFailure(sourceUrl, error);
      }
      throw error;
    })
    .finally(() => {
      if (ensureInFlight.get(sourceUrl)?.done === done) ensureInFlight.delete(sourceUrl);
    });
  ensureInFlight.set(sourceUrl, { done, raisePriority: job.raisePriority });
  await done;
}

export function cancelEnsureInFlight(sourceUrl: string) {
  ensureInFlight.delete(sourceUrl);
  reportCacheDownload(sourceUrl, undefined, { phase: "done", loaded: 0, total: 0 });
}

export function clearEnsureInFlight() {
  ensureInFlight.clear();
  clearCacheDownloadState();
}
