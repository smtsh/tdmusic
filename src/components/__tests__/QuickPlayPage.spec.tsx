import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/__tests__/renderWithProviders";
import { QuickPlayPage } from "@/components/QuickPlayPage";
import type { DisplayTrack } from "@/lib/catalog/catalogIndex";
import { useCatalogStore } from "@/stores/catalog";
import { usePlayerStore } from "@/stores/player";

function track(id: string): DisplayTrack {
  return {
    id,
    url: `/music/${id}.mp3`,
    volumeRatio: 100,
    displayTitle: id,
    displayArtist: "Artist",
    displayAlbum: "Album",
  };
}

describe("QuickPlayPage", () => {
  it("explains when the link cannot start playback", () => {
    useCatalogStore.getState().setTracks([track("a")]);
    useCatalogStore.setState({
      playlists: [{ id: "empty-list", trackIds: ["gone"] }],
    });

    const { rerender } = renderWithProviders(<QuickPlayPage type="song" id="missing" />);
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Track not found.");

    rerender(<QuickPlayPage type="playlist" id="missing" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Playlist not found.");

    rerender(<QuickPlayPage type="playlist" id="empty-list" />);
    expect(screen.getByRole("alert")).toHaveTextContent("This playlist has no tracks to play.");

    usePlayerStore.setState({ queue: [], currentId: null });
    rerender(<QuickPlayPage type="playlist" id="now-playing" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing is playing yet.");

    rerender(<QuickPlayPage type="album" id="a" />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This link needs type=song or type=playlist, and an id.",
    );
  });
});
