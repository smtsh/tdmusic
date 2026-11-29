import Alert from "@mui/material/Alert";
import { useTranslation } from "react-i18next";

import { CatalogPageShell } from "@/components/CatalogPageShell";
import { PlayAllButtons } from "@/components/PlayAllButtons";
import { TRACK_ROW_HEIGHT, TrackListItem } from "@/components/TrackListItem";
import { VirtualRowList } from "@/components/VirtualRowList";
import { useTrackListPlayback } from "@/hooks/useTrackListPlayback";
import { selectTracks, useCatalogStore } from "@/stores/catalog";

export function SongsPage() {
  const { t } = useTranslation();
  const tracks = useCatalogStore(selectTracks);
  const loading = useCatalogStore((s) => s.loading);
  const loadError = useCatalogStore((s) => s.loadError);
  const errors = useCatalogStore((s) => s.errors);
  const { currentId, playAt, playTrackAt, playNextTrack, addTrackToQueue } = useTrackListPlayback(
    tracks.map((track) => track.id),
  );

  function playAllInOrder() {
    if (!tracks.length) return;
    playAt(0, { shuffle: false });
  }

  function shufflePlayAll() {
    if (!tracks.length) return;
    const start = Math.floor(Math.random() * tracks.length);
    playAt(start, { shuffle: true });
  }

  return (
    <CatalogPageShell
      className="songs-page"
      loading={loading}
      headerExtra={
        <>
          {loadError ? (
            <Alert severity="error" sx={{ mb: 2 }}>
              {loadError}
            </Alert>
          ) : null}
          {errors.map((err, i) => (
            // Messages can repeat (e.g. several duplicate ids); the list is static per load.
            // oxlint-disable-next-line react/no-array-index-key
            <Alert key={i} severity="warning" sx={{ mb: 1 }}>
              {t("catalog.configError", { message: err })}
            </Alert>
          ))}
          {tracks.length > 0 ? (
            <PlayAllButtons
              onPlayAll={playAllInOrder}
              onShuffleAll={shufflePlayAll}
              downloadTracks={tracks}
            />
          ) : null}
        </>
      }
    >
      <VirtualRowList
        items={tracks}
        itemHeight={TRACK_ROW_HEIGHT}
        fillHost
        listClassName="track-list"
        getItemKey={(track) => track.id}
        renderRow={(track, index) => (
          <TrackListItem
            track={track}
            active={currentId === track.id}
            onSelect={() => playTrackAt(index)}
            onPlayNext={() => playNextTrack(track.id)}
            onAddToQueue={() => addTrackToQueue(track.id)}
          />
        )}
      />
    </CatalogPageShell>
  );
}
