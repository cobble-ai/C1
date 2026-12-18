import type { Track } from "@openreel/core";
import { v4 as uuidv4 } from "uuid";

/**
 * A new project starts with one video track, "Main". Every other editing track
 * is made the first time something goes on it, at the place it always had:
 * titles at the top, B-roll just above Main, dialogue then music at the bottom.
 */
export type EditingTrackKind = "titles" | "broll" | "main" | "dialogue" | "music";

export const EDITING_TRACKS: Record<EditingTrackKind, { type: Track["type"]; name: string; role: NonNullable<Track["role"]> }> = {
  titles: { type: "text", name: "Titles", role: "general" },
  broll: { type: "video", name: "B-roll", role: "general" },
  main: { type: "video", name: "Main", role: "general" },
  dialogue: { type: "audio", name: "Dialogue", role: "dialogue" },
  music: { type: "audio", name: "Music", role: "music" },
};

type TrackLike = Pick<Track, "id" | "type" | "name"> & { role?: Track["role"] };

const isPicture = (track: TrackLike) => track.type === "video" || track.type === "image";

/** The track of that kind, by role for audio and by name otherwise. Titles fall back to any text track. */
export function findEditingTrack<T extends TrackLike>(tracks: readonly T[], kind: EditingTrackKind): T | undefined {
  const spec = EDITING_TRACKS[kind];
  const named = tracks.find((track) => track.type === spec.type && track.name === spec.name);
  if (kind === "dialogue" || kind === "music") return tracks.find((track) => track.type === "audio" && track.role === spec.role) ?? named;
  if (kind === "titles") return named ?? tracks.find((track) => track.type === "text");
  return named;
}

const lastIndex = <T>(items: readonly T[], test: (item: T) => boolean) => {
  for (let index = items.length - 1; index >= 0; index -= 1) if (test(items[index])) return index;
  return -1;
};

/** Where a new track of that kind goes. Index 0 is the top of the timeline. */
export function editingTrackPosition(tracks: readonly TrackLike[], kind: EditingTrackKind): number {
  const firstAudio = tracks.findIndex((track) => track.type === "audio");
  const pictureEnd = firstAudio === -1 ? tracks.length : firstAudio;
  if (kind === "titles") return 0;
  if (kind === "broll") {
    const main = findEditingTrack(tracks, "main");
    if (main) return tracks.indexOf(main);
    const firstPicture = tracks.findIndex(isPicture);
    return firstPicture === -1 ? pictureEnd : firstPicture;
  }
  if (kind === "main") {
    const lastPicture = lastIndex(tracks, isPicture);
    return lastPicture === -1 ? pictureEnd : lastPicture + 1;
  }
  if (kind === "dialogue") {
    const music = findEditingTrack(tracks, "music");
    return music ? tracks.indexOf(music) : tracks.length;
  }
  return tracks.length;
}

export interface TrackAddParams {
  trackType: Track["type"];
  trackId: string;
  name: string;
  role: NonNullable<Track["role"]>;
  mode: "standard";
  position: number;
}

/**
 * The track of that kind, or the "track/add" params that make it, so the
 * caller can run it in the same undo step as the edit that needs it.
 */
export function ensureTrack(tracks: readonly TrackLike[], kind: EditingTrackKind, trackId?: string): { trackId: string; add?: TrackAddParams } {
  const found = findEditingTrack(tracks, kind);
  if (found) return { trackId: found.id };
  const spec = EDITING_TRACKS[kind];
  const id = trackId ?? `track-${uuidv4()}`;
  return {
    trackId: id,
    add: { trackType: spec.type, trackId: id, name: spec.name, role: spec.role, mode: "standard", position: editingTrackPosition(tracks, kind) },
  };
}

/** "B-roll", "broll", "Music"… to the kind of editing track it names. */
export function editingTrackKindOf(name: string): EditingTrackKind | undefined {
  const key = name.trim().toLowerCase().replace(/[\s_-]+/g, "");
  return (["titles", "broll", "main", "dialogue", "music"] as const).find((kind) => kind === key);
}

/**
 * Where a library clip goes when an agent names a track: an existing track's
 * id, or the name of an editing track ("B-roll", "Music"…) that is made if it
 * is missing. A name only makes a track that can hold that media.
 */
export function trackForClip(
  tracks: readonly TrackLike[],
  requested: string,
  mediaType: "video" | "audio" | "image" | undefined,
  /** A video file with a sound track: its sound alone can go on an audio track. */
  withSound = false,
): { trackId: string; add?: TrackAddParams; audioOnly?: boolean } | { error: string } {
  const existing = tracks.find((track) => track.id === requested) as (TrackLike & { type?: string; name?: string }) | undefined;
  const kind = existing ? undefined : editingTrackKindOf(requested);
  if (!existing && !kind) return { error: `There is no track ${requested}. Pass a track id from read_timeline, or B-roll, Main, Dialogue or Music to put it on that track, which is made if it is missing.` };
  const wants = existing ? existing.type : EDITING_TRACKS[kind!].type;
  const name = existing ? existing.name ?? "That track" : EDITING_TRACKS[kind!].name;
  if (wants === "audio" && mediaType === "video") {
    if (!withSound) return { error: `${name} is an audio track, and this video file has no sound track, so there is nothing to put there. Check the file: a screen recording often has no sound.` };
    return existing ? { trackId: existing.id, audioOnly: true } : { ...ensureTrack(tracks, kind!), audioOnly: true };
  }
  if (existing) {
    if (wants === "audio" && mediaType !== "audio") return { error: `${name} is an audio track and cannot hold ${mediaType ?? "that"} media.` };
    return { trackId: existing.id };
  }
  const fits = mediaType === "audio" ? wants === "audio" : wants === "video";
  if (!fits) return { error: `${name} cannot hold ${mediaType ?? "that"} media. Use ${mediaType === "audio" ? "Dialogue or Music" : "B-roll or Main"}.` };
  return ensureTrack(tracks, kind!);
}
