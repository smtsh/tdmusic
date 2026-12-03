/**
 * Audio bytes live in the origin private file system (a real file on disk).
 * IndexedDB keeps only small records (status, covers, tags). A blob URL is
 * created later, and only for a file that is actually read.
 */

const AUDIO_DIR = "audio";

export type AudioFileDisk = {
  write(sourceUrl: string, body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<void>;
  read(sourceUrl: string): Promise<File | null>;
  delete(sourceUrl: string): Promise<void>;
  clear(): Promise<void>;
  totalBytes(): Promise<number>;
};

let override: AudioFileDisk | null = null;
let rootPromise: Promise<FileSystemDirectoryHandle | null> | undefined;

export function setAudioFileDiskForTests(disk: AudioFileDisk | null): void {
  override = disk;
  rootPromise = undefined;
}

/** In-memory stand-in used by unit tests. The app uses the private file system. */
export function installMemoryAudioFileDiskForTests(): void {
  const files = new Map<string, File>();
  setAudioFileDiskForTests({
    async write(_sourceUrl, body) {
      const chunks: Uint8Array[] = [];
      const reader = body.getReader();
      /* oxlint-disable no-await-in-loop -- stream chunks have to be read in order */
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      /* oxlint-enable no-await-in-loop */
      const parts = chunks.map((chunk) => new Uint8Array(chunk));
      files.set(_sourceUrl, new File(parts, "audio"));
    },
    read(sourceUrl) {
      return Promise.resolve(files.get(sourceUrl) ?? null);
    },
    delete(sourceUrl) {
      files.delete(sourceUrl);
      return Promise.resolve();
    },
    clear() {
      files.clear();
      return Promise.resolve();
    },
    totalBytes() {
      let total = 0;
      for (const file of files.values()) total += file.size;
      return Promise.resolve(total);
    },
  });
}

function unavailable(): Error {
  return Object.assign(new Error("Origin private file system is unavailable"), {
    name: "UnsupportedError",
  });
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: unknown }).name === "NotFoundError"
  );
}

async function audioFileName(sourceUrl: string): Promise<string> {
  if (!crypto.subtle) throw unavailable();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sourceUrl));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex}.bin`;
}

const OPEN_TIMEOUT_MS = 2000;

function privateRoot(): Promise<FileSystemDirectoryHandle | null> {
  rootPromise ??= openPrivateRoot();
  return rootPromise;
}

async function openPrivateRoot(): Promise<FileSystemDirectoryHandle | null> {
  const storage = navigator.storage;
  if (!storage?.getDirectory) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      storage.getDirectory(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(unavailable()), OPEN_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function audioDirectory(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  const root = await privateRoot();
  if (!root) return null;
  try {
    return await root.getDirectoryHandle(AUDIO_DIR, { create });
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

const opfsAudioFileDisk: AudioFileDisk = {
  async write(sourceUrl, body, signal) {
    const dir = await audioDirectory(true);
    if (!dir) throw unavailable();
    const name = await audioFileName(sourceUrl);
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable({ keepExistingData: false });
    const reader = body.getReader();
    const writer = writable.getWriter();
    const onAbort = () => {
      void reader.cancel().catch(() => {});
      void writer.abort().catch(() => {});
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new DOMException("The operation was aborted.", "AbortError");
      }
      // Chunks are written as they arrive so the file never sits in a JS buffer.
      /* oxlint-disable no-await-in-loop */
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) await writer.write(value);
      }
      /* oxlint-enable no-await-in-loop */
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      await dir.removeEntry(name).catch(() => {});
      throw error;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  },

  async read(sourceUrl) {
    try {
      const dir = await audioDirectory(false);
      if (!dir) return null;
      const handle = await dir.getFileHandle(await audioFileName(sourceUrl));
      return await handle.getFile();
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  },

  async delete(sourceUrl) {
    try {
      const dir = await audioDirectory(false);
      if (!dir) return;
      await dir.removeEntry(await audioFileName(sourceUrl));
    } catch (error) {
      if (isNotFound(error)) return;
      throw error;
    }
  },

  async clear() {
    try {
      const dir = await audioDirectory(false);
      if (!dir) return;
      const names: string[] = [];
      for await (const [name] of dir) names.push(name);
      await Promise.all(names.map((name) => dir.removeEntry(name)));
    } catch {
      // Removing on-disk audio is best-effort. Metadata clear still finishes.
    }
  },

  async totalBytes() {
    try {
      const dir = await audioDirectory(false);
      if (!dir) return 0;
      const handles: FileSystemFileHandle[] = [];
      for await (const [, handle] of dir) {
        if (handle.kind === "file") handles.push(handle);
      }
      const files = await Promise.all(handles.map((handle) => handle.getFile()));
      return files.reduce((total, file) => total + file.size, 0);
    } catch {
      return 0;
    }
  },
};

function activeDisk(): AudioFileDisk {
  return override ?? opfsAudioFileDisk;
}

export async function writeAudioFile(
  sourceUrl: string,
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<void> {
  await activeDisk().write(sourceUrl, body, signal);
}

export async function readAudioFile(sourceUrl: string): Promise<File | null> {
  return activeDisk().read(sourceUrl);
}

export async function deleteAudioFile(sourceUrl: string): Promise<void> {
  await activeDisk().delete(sourceUrl);
}

export async function clearAudioFiles(): Promise<void> {
  await activeDisk().clear();
}

export async function audioFilesTotalBytes(): Promise<number> {
  return activeDisk().totalBytes();
}
