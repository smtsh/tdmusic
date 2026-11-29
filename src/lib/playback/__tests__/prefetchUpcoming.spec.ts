import { describe, expect, it, vi } from "vitest";

import * as musicCache from "../../cache/musicCache";
import { prefetchUpcoming } from "../prefetchUpcoming";

describe("prefetchUpcoming", () => {
  it("calls ensureTrackCached for selected upcoming playable tracks", async () => {
    const ensure = vi.spyOn(musicCache, "ensureTrackCached").mockResolvedValue(undefined);
    const resolveTrack = (id: string) => {
      const urls: Record<string, string> = {
        b: "https://example.com/b.mp3",
        c: "/c.mp3",
        d: "https://example.com/d.mp3",
      };
      const url = urls[id];
      return url ? { id, url } : undefined;
    };

    await prefetchUpcoming(["a", "b", "c", "d"], 0, {
      count: 3,
      repeatMode: "off",
      shuffle: false,
      resolveTrack,
    });

    expect(ensure).toHaveBeenCalledTimes(3);
    expect(ensure).toHaveBeenCalledWith("https://example.com/b.mp3", "b");
    expect(ensure).toHaveBeenCalledWith("/c.mp3", "c");
    expect(ensure).toHaveBeenCalledWith("https://example.com/d.mp3", "d");
  });

  it("skips missing tracks and non-playable paths", async () => {
    const ensure = vi.spyOn(musicCache, "ensureTrackCached").mockResolvedValue(undefined);
    const resolveTrack = (id: string) => {
      if (id === "b") return { id, url: "relative.mp3" };
      if (id === "c") return undefined;
      if (id === "d") return { id, url: "https://example.com/d.mp3" };
      return undefined;
    };

    await prefetchUpcoming(["a", "b", "c", "d"], 0, {
      count: 3,
      repeatMode: "off",
      shuffle: false,
      resolveTrack,
    });

    expect(ensure).toHaveBeenCalledTimes(1);
    expect(ensure).toHaveBeenCalledWith("https://example.com/d.mp3", "d");
  });

  it("swallows ensureTrackCached failures", async () => {
    vi.spyOn(musicCache, "ensureTrackCached").mockRejectedValue(new Error("network"));
    await expect(
      prefetchUpcoming(["a", "b"], 0, {
        count: 3,
        repeatMode: "off",
        shuffle: false,
        resolveTrack: (id) => (id === "b" ? { id, url: "https://example.com/b.mp3" } : undefined),
      }),
    ).resolves.toBeUndefined();
  });

  it("does nothing for repeat one", async () => {
    const ensure = vi.spyOn(musicCache, "ensureTrackCached").mockResolvedValue(undefined);
    await prefetchUpcoming(["a", "b", "c"], 0, {
      count: 3,
      repeatMode: "one",
      shuffle: false,
      resolveTrack: (id) => ({ id, url: `https://example.com/${id}.mp3` }),
    });
    expect(ensure).not.toHaveBeenCalled();
  });

  it("invokes onTrackCached after each successful ensureTrackCached", async () => {
    const ensure = vi.spyOn(musicCache, "ensureTrackCached").mockResolvedValue(undefined);
    const onTrackCached = vi.fn<(id: string) => void>();

    await prefetchUpcoming(["a", "b", "c", "d"], 0, {
      count: 3,
      repeatMode: "off",
      shuffle: false,
      resolveTrack: (id) => ({ id, url: `https://example.com/${id}.mp3` }),
      onTrackCached,
    });

    expect(ensure).toHaveBeenCalledTimes(3);
    expect(onTrackCached).toHaveBeenCalledTimes(3);
    expect(onTrackCached).toHaveBeenCalledWith("b");
    expect(onTrackCached).toHaveBeenCalledWith("c");
    expect(onTrackCached).toHaveBeenCalledWith("d");
  });

  it("does not invoke onTrackCached when ensure fails or track is skipped", async () => {
    vi.spyOn(musicCache, "ensureTrackCached").mockRejectedValue(new Error("network"));
    const onTrackCached = vi.fn<(id: string) => void>();

    await prefetchUpcoming(["a", "b", "c"], 0, {
      count: 3,
      repeatMode: "off",
      shuffle: false,
      resolveTrack: (id) => {
        if (id === "b") return { id, url: "relative.mp3" };
        if (id === "c") return { id, url: "https://example.com/c.mp3" };
        return undefined;
      },
      onTrackCached,
    });

    expect(onTrackCached).not.toHaveBeenCalled();
  });
});
