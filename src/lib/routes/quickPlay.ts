import type { NormalizedPlaylist } from "../catalog/normalizeCatalog";

export type QuickPlayRequest = {
  type: string;
  id: string;
};

export type QuickPlayCatalog = {
  trackIds: { has(id: string): boolean };
  /** Catalog order, used by playlist id all-tricks. */
  orderedTrackIds: readonly string[];
  playlists: readonly NormalizedPlaylist[];
};

/** Queue already in the player. Used when the link asks to continue it. */
export type QuickPlaySession = {
  queue: readonly string[];
  currentId: string | null;
};

export type QuickPlayPlan =
  | { kind: "play"; sourceIds: string[] }
  | { kind: "resume" }
  | { kind: "invalid" }
  | { kind: "not-found"; target: "track" | "playlist" }
  | { kind: "empty" }
  | { kind: "idle" };

/** Canonical URL type is `song` (matches configs `songs`); `track`/`trick` stay for old links. */
const SONG_TYPES = new Set(["song", "track", "trick"]);
const NOW_PLAYING_ID = "now-playing";
const ALL_TRACKS_ID = "all-tricks";

function searchText(value: unknown): string {
  if (typeof value === "string") return value;
  // The router JSON-parses query values, so `id=1332` arrives as a number.
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/** Read type and id from the search object the router already parsed. */
export function parseQuickPlaySearch(search: Record<string, unknown>): QuickPlayRequest {
  return {
    type: searchText(search.type),
    id: searchText(search.id),
  };
}

/** Resolve a /quick-play link to a queue, or a reason it cannot play. */
export function planQuickPlay(
  request: QuickPlayRequest,
  catalog: QuickPlayCatalog,
  session: QuickPlaySession = { queue: [], currentId: null },
): QuickPlayPlan {
  const type = request.type.trim().toLowerCase();
  const id = request.id.trim();
  if (!id || (type !== "playlist" && !SONG_TYPES.has(type))) {
    return { kind: "invalid" };
  }

  if (type === "playlist" && id.toLowerCase() === NOW_PLAYING_ID) {
    if (!session.currentId || !session.queue.includes(session.currentId)) return { kind: "idle" };
    return { kind: "resume" };
  }

  if (type === "playlist" && id.toLowerCase() === ALL_TRACKS_ID) {
    if (!catalog.orderedTrackIds.length) return { kind: "empty" };
    return { kind: "play", sourceIds: [...catalog.orderedTrackIds] };
  }

  if (SONG_TYPES.has(type)) {
    if (!catalog.trackIds.has(id)) return { kind: "not-found", target: "track" };
    return { kind: "play", sourceIds: [id] };
  }

  const playlist = catalog.playlists.find((item) => item.id === id);
  if (!playlist) return { kind: "not-found", target: "playlist" };
  const sourceIds = playlist.trackIds.filter((trackId) => catalog.trackIds.has(trackId));
  if (!sourceIds.length) return { kind: "empty" };
  return { kind: "play", sourceIds };
}
