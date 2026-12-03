import { beforeEach, describe, expect, it, vi } from "vitest";

import { readAudioFile, setAudioFileDiskForTests, writeAudioFile } from "../audioDisk";

type FakeDir = {
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FakeFile>;
  removeEntry: (name: string) => Promise<void>;
};

type FakeFile = {
  name: string;
  createWritable: () => Promise<WritableStream<Uint8Array>>;
  getFile: () => Promise<File>;
};

function stubPrivateFiles() {
  const removed: string[] = [];
  const chunkLengths: number[] = [];
  const files = new Map<string, Uint8Array[]>();

  const dir: FakeDir = {
    getFileHandle(name, options) {
      if (!files.has(name) && !options?.create) {
        return Promise.reject(Object.assign(new Error("not found"), { name: "NotFoundError" }));
      }
      const file: FakeFile = {
        name,
        createWritable() {
          const parts: Uint8Array[] = [];
          files.set(name, parts);
          return Promise.resolve(
            new WritableStream<Uint8Array>({
              write(chunk) {
                chunkLengths.push(chunk.byteLength);
                parts.push(chunk);
              },
            }),
          );
        },
        getFile() {
          const parts = files.get(name);
          if (!parts) {
            return Promise.reject(Object.assign(new Error("not found"), { name: "NotFoundError" }));
          }
          return Promise.resolve(
            new File(
              parts.map((part) => new Uint8Array(part)),
              name,
            ),
          );
        },
      };
      return Promise.resolve(file);
    },
    removeEntry(name) {
      removed.push(name);
      files.delete(name);
      return Promise.resolve();
    },
  };

  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      getDirectory() {
        return Promise.resolve({
          getDirectoryHandle() {
            return Promise.resolve(dir);
          },
        });
      },
    },
  });

  return { chunkLengths, removed, files };
}

describe("audioDisk", () => {
  beforeEach(() => {
    setAudioFileDiskForTests(null);
    vi.restoreAllMocks();
  });

  it("writes a download stream to a private file without merging the chunks", async () => {
    const { chunkLengths } = stubPrivateFiles();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });

    await writeAudioFile("https://example.com/a.mp3", body, new AbortController().signal);

    expect(chunkLengths).toEqual([3, 2]);
    const stored = await readAudioFile("https://example.com/a.mp3");
    expect(stored).toBeInstanceOf(File);
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  });

  it("drops the partial file when the stream fails", async () => {
    const { removed } = stubPrivateFiles();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        controller.error(new Error("connection reset"));
      },
    });

    await expect(
      writeAudioFile("https://example.com/partial.mp3", body, new AbortController().signal),
    ).rejects.toThrow(/connection reset/);
    expect(removed).toHaveLength(1);
    expect(await readAudioFile("https://example.com/partial.mp3")).toBeNull();
  });
});
