import { afterEach, describe, expect, it, vi } from "vitest";

import { createPlaybackSession, type PlaybackAudioElement } from "@/lib/playback/playbackSession";
import { createPlaybackTransport } from "@/lib/playback/playbackTransport";

type TestAudio = PlaybackAudioElement & { emit: (type: string) => void };

function noop() {
  return vi.fn<() => void>();
}

function makeAudio(): TestAudio {
  const listeners = new Map<string, Set<() => void>>();
  return {
    src: "",
    currentTime: 0,
    duration: 0,
    loop: false,
    ended: false,
    error: null,
    load: vi.fn<() => void>(),
    play: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    pause: vi.fn<() => void>(),
    addEventListener: (type: string, handler: EventListener) => {
      const set = listeners.get(type) ?? new Set();
      set.add(handler as () => void);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, handler: EventListener) => {
      listeners.get(type)?.delete(handler as () => void);
    },
    emit(type: string) {
      for (const handler of listeners.get(type) ?? []) handler();
    },
  };
}

describe("playbackTransport", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("throttles progress updates to about 4Hz and syncs media session position only", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const audio = makeAudio();
    audio.duration = 100;
    const setCurrentTime = vi.fn<(time: number) => void>();
    const setDuration = vi.fn<(duration: number) => void>();
    const syncMediaSession = vi.fn<(options?: { metadata?: boolean }) => void>();

    const transport = createPlaybackTransport({
      getAudio: () => audio,
      getCurrentId: () => "t1",
      getQueueLength: () => 1,
      getSeekTo: () => null,
      getPendingPlay: () => false,
      getRepeatMode: () => "off",
      clearSeekTo: noop(),
      pause: noop(),
      skip: noop(),
      onEnded: noop(),
      getTrack: () => ({ id: "t1", url: "/t1.mp3", volumeRatio: 100 }),
      setPlaying: vi.fn<(playing: boolean) => void>(),
      clearPendingPlay: noop(),
      flushPersist: noop(),
      setCurrentTime,
      setDuration,
      syncMediaSession,
      schedulePrefetch: noop(),
      resolvePlayableUrl: () => Promise.resolve("blob:t1"),
      appendAppLog: vi.fn<(message: string) => void>(),
      scheduleEnrichTrack: vi.fn<(id: string) => void>(),
      setVolumeRatio: vi.fn<(percent: number) => void>(),
    });

    await transport.loadCurrent();
    audio.currentTime = 1;
    transport.onTimeUpdate();
    expect(setCurrentTime).toHaveBeenCalledExactlyOnceWith(1);
    expect(setDuration).toHaveBeenCalledExactlyOnceWith(100);
    expect(syncMediaSession).toHaveBeenCalledExactlyOnceWith({ metadata: false });

    vi.setSystemTime(1_000_100);
    audio.currentTime = 1.1;
    transport.onTimeUpdate();
    expect(setCurrentTime).toHaveBeenCalledOnce();
    expect(syncMediaSession).toHaveBeenCalledOnce();

    vi.setSystemTime(1_000_250);
    audio.currentTime = 1.25;
    transport.onTimeUpdate();
    expect(setCurrentTime).toHaveBeenLastCalledWith(1.25);
    expect(syncMediaSession).toHaveBeenCalledOnce();

    vi.setSystemTime(1_000_300);
    audio.currentTime = 20;
    transport.onTimeUpdate();
    expect(setCurrentTime).toHaveBeenLastCalledWith(20);

    vi.setSystemTime(1_001_300);
    audio.currentTime = 21;
    transport.onTimeUpdate();
    expect(syncMediaSession).toHaveBeenLastCalledWith({ metadata: false });
    expect(syncMediaSession).toHaveBeenCalledTimes(2);
  });

  it("pendingPlay resumes only when the audio element is bound to the current track", async () => {
    const audio = makeAudio();
    const currentId: string | null = "t1";
    const pause = noop();

    const transport = createPlaybackTransport({
      getAudio: () => audio,
      getCurrentId: () => currentId,
      getQueueLength: () => 1,
      getSeekTo: () => null,
      getPendingPlay: () => true,
      getRepeatMode: () => "off",
      clearSeekTo: noop(),
      pause,
      skip: noop(),
      onEnded: noop(),
      getTrack: (id) => (id === "t1" ? { id: "t1", url: "/t1.mp3", volumeRatio: 100 } : undefined),
      setPlaying: vi.fn<(playing: boolean) => void>(),
      clearPendingPlay: noop(),
      flushPersist: noop(),
      setCurrentTime: vi.fn<(time: number) => void>(),
      setDuration: vi.fn<(duration: number) => void>(),
      syncMediaSession: noop(),
      schedulePrefetch: noop(),
      resolvePlayableUrl: () => Promise.resolve("blob:t1"),
      appendAppLog: vi.fn<(message: string) => void>(),
      scheduleEnrichTrack: vi.fn<(id: string) => void>(),
      setVolumeRatio: vi.fn<(percent: number) => void>(),
    });

    transport.onPendingPlayChange(true);
    expect(audio.play).not.toHaveBeenCalled();

    await transport.loadCurrent();
    audio.emit("loadedmetadata");
    expect(transport.isBoundToCurrent()).toBe(true);

    vi.mocked(audio.play).mockClear();
    transport.onPendingPlayChange(true);
    expect(audio.play).toHaveBeenCalled();
  });

  it("ignores pause and ended events while unbound during a track switch", () => {
    const audio = makeAudio();
    const clearPendingPlay = noop();
    const setPlaying = vi.fn<(playing: boolean) => void>();
    const onEnded = noop();
    const flushPersist = noop();

    const transport = createPlaybackTransport({
      getAudio: () => audio,
      getCurrentId: () => "t2",
      getQueueLength: () => 2,
      getSeekTo: () => null,
      getPendingPlay: () => true,
      getRepeatMode: () => "off",
      clearSeekTo: noop(),
      pause: noop(),
      skip: noop(),
      onEnded,
      getTrack: () => undefined,
      setPlaying,
      clearPendingPlay,
      flushPersist,
      setCurrentTime: vi.fn<(time: number) => void>(),
      setDuration: vi.fn<(duration: number) => void>(),
      syncMediaSession: noop(),
      schedulePrefetch: noop(),
      resolvePlayableUrl: () => Promise.resolve("blob:x"),
      appendAppLog: vi.fn<(message: string) => void>(),
      scheduleEnrichTrack: vi.fn<(id: string) => void>(),
      setVolumeRatio: vi.fn<(percent: number) => void>(),
      createSession: () => ({ loadCurrent: () => Promise.resolve() }),
    });

    transport.onLoadStart("t2");
    expect(transport.isBoundToCurrent()).toBe(false);

    transport.onPause();
    expect(clearPendingPlay).not.toHaveBeenCalled();
    expect(setPlaying).not.toHaveBeenCalled();
    expect(flushPersist).not.toHaveBeenCalled();

    transport.onEnded();
    expect(onEnded).not.toHaveBeenCalled();
  });

  it("uses createPlaybackSession by default", async () => {
    const audio = makeAudio();

    const transport = createPlaybackTransport({
      getAudio: () => audio,
      getCurrentId: () => "t1",
      getQueueLength: () => 1,
      getSeekTo: () => null,
      getPendingPlay: () => false,
      getRepeatMode: () => "off",
      clearSeekTo: noop(),
      pause: noop(),
      skip: noop(),
      onEnded: noop(),
      getTrack: () => ({ id: "t1", url: "/t1.mp3", volumeRatio: 100 }),
      setPlaying: vi.fn<(playing: boolean) => void>(),
      clearPendingPlay: noop(),
      flushPersist: noop(),
      setCurrentTime: vi.fn<(time: number) => void>(),
      setDuration: vi.fn<(duration: number) => void>(),
      syncMediaSession: noop(),
      schedulePrefetch: noop(),
      resolvePlayableUrl: () => Promise.resolve("blob:ok"),
      appendAppLog: vi.fn<(message: string) => void>(),
      scheduleEnrichTrack: vi.fn<(id: string) => void>(),
      setVolumeRatio: vi.fn<(percent: number) => void>(),
      createSession: (getAudio, player, hooks) => createPlaybackSession(getAudio, player, hooks),
    });

    await transport.loadCurrent();
    expect(transport.isBoundToCurrent()).toBe(true);
  });

  it("prints a bound media error to the console and the app log", async () => {
    const audio = makeAudio();
    audio.error = { code: 4, message: "" };
    const appendAppLog = vi.fn<(message: string) => void>();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const transport = createPlaybackTransport({
      getAudio: () => audio,
      getCurrentId: () => "t1",
      getQueueLength: () => 1,
      getSeekTo: () => null,
      getPendingPlay: () => false,
      getRepeatMode: () => "off",
      clearSeekTo: noop(),
      pause: noop(),
      skip: noop(),
      onEnded: noop(),
      getTrack: () => ({ id: "t1", url: "/t1.mp3", volumeRatio: 100 }),
      setPlaying: vi.fn<(playing: boolean) => void>(),
      clearPendingPlay: noop(),
      flushPersist: noop(),
      setCurrentTime: vi.fn<(time: number) => void>(),
      setDuration: vi.fn<(duration: number) => void>(),
      syncMediaSession: noop(),
      schedulePrefetch: noop(),
      resolvePlayableUrl: () => Promise.resolve("blob:ok"),
      appendAppLog,
      scheduleEnrichTrack: vi.fn<(id: string) => void>(),
      setVolumeRatio: vi.fn<(percent: number) => void>(),
    });

    await transport.loadCurrent();
    transport.onError();
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to play track "t1" from /t1.mp3: MEDIA_ERR_SRC_NOT_SUPPORTED',
    );
    expect(appendAppLog).toHaveBeenCalledWith(
      'Failed to play track "t1" from /t1.mp3: MEDIA_ERR_SRC_NOT_SUPPORTED',
    );

    appendAppLog.mockClear();
    consoleError.mockClear();
    transport.onLoadStart("t1");
    transport.onError();
    expect(consoleError).not.toHaveBeenCalled();
    expect(appendAppLog).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("prints play() rejection to the console without an app log", async () => {
    const audio = makeAudio();
    const playError = new Error("NotAllowedError");
    const pause = noop();
    const appendAppLog = vi.fn<(message: string) => void>();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const transport = createPlaybackTransport({
      getAudio: () => audio,
      getCurrentId: () => "t1",
      getQueueLength: () => 1,
      getSeekTo: () => null,
      getPendingPlay: () => true,
      getRepeatMode: () => "off",
      clearSeekTo: noop(),
      pause,
      skip: noop(),
      onEnded: noop(),
      getTrack: () => ({ id: "t1", url: "/t1.mp3", volumeRatio: 100 }),
      setPlaying: vi.fn<(playing: boolean) => void>(),
      clearPendingPlay: noop(),
      flushPersist: noop(),
      setCurrentTime: vi.fn<(time: number) => void>(),
      setDuration: vi.fn<(duration: number) => void>(),
      syncMediaSession: noop(),
      schedulePrefetch: noop(),
      resolvePlayableUrl: () => Promise.resolve("blob:t1"),
      appendAppLog,
      scheduleEnrichTrack: vi.fn<(id: string) => void>(),
      setVolumeRatio: vi.fn<(percent: number) => void>(),
    });

    await transport.loadCurrent();
    audio.emit("loadedmetadata");
    vi.mocked(audio.play).mockClear();
    vi.mocked(audio.play).mockRejectedValueOnce(playError);
    transport.onPendingPlayChange(true);
    await Promise.resolve();

    expect(consoleError).toHaveBeenCalledWith(playError);
    expect(pause).toHaveBeenCalledOnce();
    expect(appendAppLog).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("records play history on play, pause, ended, and track-switch load start", async () => {
    const audio = makeAudio();
    const onPlay = vi.fn<(trackId: string) => void>();
    const onStop = vi.fn<() => void>();
    let currentId: string | null = "t1";

    const transport = createPlaybackTransport({
      getAudio: () => audio,
      getCurrentId: () => currentId,
      getQueueLength: () => 2,
      getSeekTo: () => null,
      getPendingPlay: () => false,
      getRepeatMode: () => "off",
      clearSeekTo: noop(),
      pause: noop(),
      skip: noop(),
      onEnded: noop(),
      getTrack: (id) =>
        id === "t1" || id === "t2" ? { id, url: `/${id}.mp3`, volumeRatio: 100 } : undefined,
      setPlaying: vi.fn<(playing: boolean) => void>(),
      clearPendingPlay: noop(),
      flushPersist: noop(),
      setCurrentTime: vi.fn<(time: number) => void>(),
      setDuration: vi.fn<(duration: number) => void>(),
      syncMediaSession: noop(),
      schedulePrefetch: noop(),
      resolvePlayableUrl: () => Promise.resolve("blob:ok"),
      appendAppLog: vi.fn<(message: string) => void>(),
      scheduleEnrichTrack: vi.fn<(id: string) => void>(),
      setVolumeRatio: vi.fn<(percent: number) => void>(),
      playHistory: { onPlay, onStop },
    });

    await transport.loadCurrent();
    onPlay.mockClear();
    onStop.mockClear();

    transport.onPlay();
    expect(onPlay).toHaveBeenCalledExactlyOnceWith("t1");

    transport.onPause();
    expect(onStop).toHaveBeenCalledOnce();

    onPlay.mockClear();
    onStop.mockClear();
    transport.onPlay();
    transport.onEnded();
    expect(onPlay).toHaveBeenCalledExactlyOnceWith("t1");
    expect(onStop).toHaveBeenCalledOnce();

    onStop.mockClear();
    currentId = "t2";
    transport.onLoadStart("t2");
    expect(onStop).toHaveBeenCalledOnce();
  });
});
