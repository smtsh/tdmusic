import { beforeEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { act } from "react";

import { AudioHost } from "@/components/AudioHost";
import { renderWithProviders } from "@/__tests__/renderWithProviders";
import { TdLog } from "tdkit";
import type { DisplayTrack } from "@/lib/catalog/catalogIndex";
import { useCatalogStore } from "@/stores/catalog";
import { usePlayerStore } from "@/stores/player";

vi.mock("@/lib/playback/resolvePlayableUrl", () => ({
  resolvePlayableUrl: vi.fn<() => Promise<string>>(() => Promise.resolve("blob:test")),
}));

vi.mock("@/lib/playback/prefetchUpcoming", () => ({
  prefetchUpcoming: vi.fn<() => Promise<void>>(() => Promise.resolve()),
}));

import { prefetchUpcoming } from "@/lib/playback/prefetchUpcoming";
import { resolvePlayableUrl } from "@/lib/playback/resolvePlayableUrl";

function makeTrack(id: string, title = id): DisplayTrack {
  return {
    id,
    url: `https://example.com/${id}.mp3`,
    volumeRatio: 100,
    displayTitle: title,
    displayArtist: "A",
    displayAlbum: "B",
  };
}

async function bumpLoad(trackIds: string[], currentId: string) {
  usePlayerStore.setState({
    queue: trackIds,
    originalQueue: trackIds,
    currentId,
    currentIndex: trackIds.indexOf(currentId),
    pendingPlay: true,
    playing: true,
    loadToken: usePlayerStore.getState().loadToken + 1,
  });
  await act(() => Promise.resolve());
}

describe("AudioHost", () => {
  beforeEach(async () => {
    await TdLog.clean();
    vi.mocked(resolvePlayableUrl).mockReset();
    vi.mocked(resolvePlayableUrl).mockResolvedValue("blob:test");
  });

  it("mounts global-audio", () => {
    const { container } = renderWithProviders(<AudioHost />);
    expect(container.querySelector('[data-testid="global-audio"]')).toBeTruthy();
  });

  it("calls resolvePlayableUrl when loadToken bumps with a track", async () => {
    useCatalogStore.getState().setTracks([makeTrack("t1", "One")]);
    renderWithProviders(<AudioHost />);

    await bumpLoad(["t1"], "t1");

    await waitFor(() => {
      expect(resolvePlayableUrl).toHaveBeenCalledWith("https://example.com/t1.mp3", "t1");
    });
  });

  it("enables native loop when repeat mode is one", async () => {
    const { container } = renderWithProviders(<AudioHost />);
    const audio = container.querySelector('[data-testid="global-audio"]') as HTMLAudioElement;
    expect(audio.loop).toBe(false);

    await act(() => {
      usePlayerStore.setState({ repeatMode: "one" });
      return Promise.resolve();
    });
    expect(audio.loop).toBe(true);

    await act(() => {
      usePlayerStore.setState({ repeatMode: "off" });
      return Promise.resolve();
    });
    expect(audio.loop).toBe(false);
  });

  it("clears pendingPlay on external pause so playback can resume", async () => {
    useCatalogStore.getState().setTracks([makeTrack("smile", "Smile")]);
    const { container } = renderWithProviders(<AudioHost />);
    const audio = container.querySelector('[data-testid="global-audio"]') as HTMLAudioElement;
    const playSpy = vi.spyOn(audio, "play").mockResolvedValue(undefined);
    vi.spyOn(audio, "load").mockImplementation(() => undefined);

    await bumpLoad(["smile"], "smile");
    await waitFor(() => expect(resolvePlayableUrl).toHaveBeenCalled());
    audio.dispatchEvent(new Event("loadedmetadata"));
    await act(() => Promise.resolve());

    playSpy.mockClear();
    audio.dispatchEvent(new Event("pause"));
    await act(() => Promise.resolve());

    expect(usePlayerStore.getState().playing).toBe(false);
    expect(usePlayerStore.getState().pendingPlay).toBe(false);

    await act(() => {
      usePlayerStore.getState().togglePlay();
      return Promise.resolve();
    });
    expect(playSpy).toHaveBeenCalled();
  });

  it("skips a track when resolvePlayableUrl fails and loads the next", async () => {
    useCatalogStore.getState().setTracks([makeTrack("bad", "Bad"), makeTrack("good", "Good")]);
    vi.mocked(resolvePlayableUrl).mockImplementation((_path, id) => {
      if (id === "bad") return Promise.reject(new Error("downloadFailed:404"));
      return Promise.resolve("blob:good");
    });

    const { container } = renderWithProviders(<AudioHost />);
    const audio = container.querySelector('[data-testid="global-audio"]') as HTMLAudioElement;
    vi.spyOn(audio, "play").mockResolvedValue(undefined);
    vi.spyOn(audio, "load").mockImplementation(() => undefined);

    await bumpLoad(["bad", "good"], "bad");

    await waitFor(() => {
      expect(usePlayerStore.getState().currentId).toBe("good");
    });
    expect(usePlayerStore.getState().pendingPlay).toBe(true);

    const { records } = await TdLog.query({ page: 1, pageSize: 100 });
    expect(
      records.some((entry) => /bad/i.test(entry.message) && /fail|download/i.test(entry.message)),
    ).toBe(true);
  });

  it("prefetches upcoming tracks while the document is hidden", async () => {
    vi.mocked(prefetchUpcoming).mockClear();
    useCatalogStore.getState().setTracks([makeTrack("t1", "One"), makeTrack("t2", "Two")]);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      renderWithProviders(<AudioHost />);

      await bumpLoad(["t1", "t2"], "t1");
      await act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
        return Promise.resolve();
      });
      expect(prefetchUpcoming).toHaveBeenCalled();
    } finally {
      hidden.mockRestore();
    }
  });

  it("writes an app log when the bound audio element errors", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    useCatalogStore.getState().setTracks([makeTrack("t1", "One")]);
    const { container } = renderWithProviders(<AudioHost />);
    const audio = container.querySelector('[data-testid="global-audio"]') as HTMLAudioElement;
    vi.spyOn(audio, "play").mockResolvedValue(undefined);
    vi.spyOn(audio, "load").mockImplementation(() => undefined);

    await bumpLoad(["t1"], "t1");
    await waitFor(() => {
      expect(resolvePlayableUrl).toHaveBeenCalledWith("https://example.com/t1.mp3", "t1");
    });

    audio.dispatchEvent(new Event("error"));

    await waitFor(async () => {
      const { records } = await TdLog.query({ page: 1, pageSize: 100 });
      expect(records.some((entry) => /Failed to play track "t1"/.test(entry.message))).toBe(true);
    });
    expect(consoleError).toHaveBeenCalledWith(expect.stringMatching(/Failed to play track "t1"/));
    consoleError.mockRestore();
  });
});
