import type { Clip, Track } from "../types/timeline";

interface TransitionAudioFades {
  readonly fadeIn: number;
  readonly fadeOut: number;
}

/**
 * A cut between two pieces of sound clicks when the waveform jumps. Every clip edge that is a real cut gets this much
 * fade, so the jump is smoothed out; short enough that no one hears a dip. An edge where the clip simply carries on
 * the same media (a split that was not trimmed) is not a cut and gets none.
 */
export const CUT_FADE_SECONDS = 0.004;

type EdgeClip = Pick<Clip, "id" | "mediaId" | "startTime" | "duration" | "inPoint"> & { readonly speed?: number };

function carriesOn(before: EdgeClip, after: EdgeClip): boolean {
  if (before.mediaId !== after.mediaId) return false;
  if (Math.abs(before.startTime + before.duration - after.startTime) > 1e-3) return false;
  const speed = before.speed ?? 1;
  if (Math.abs(speed - (after.speed ?? 1)) > 1e-6) return false;
  return Math.abs(before.inPoint + before.duration * speed - after.inPoint) <= 2e-3;
}

/** Cut fades for one clip's two edges (0 where the edge is not a cut). */
export function getCutAudioFades(clips: readonly EdgeClip[], clipId: string): TransitionAudioFades {
  const clip = clips.find((item) => item.id === clipId);
  if (!clip) return { fadeIn: 0, fadeOut: 0 };
  const edge = Math.min(CUT_FADE_SECONDS, clip.duration / 4);
  const before = clips.find((item) => item.id !== clipId && Math.abs(item.startTime + item.duration - clip.startTime) <= 1e-3);
  const after = clips.find((item) => item.id !== clipId && Math.abs(clip.startTime + clip.duration - item.startTime) <= 1e-3);
  return {
    fadeIn: before && carriesOn(before, clip) ? 0 : edge,
    fadeOut: after && carriesOn(clip, after) ? 0 : edge,
  };
}

export function getTrackTransitionAudioFades(
  track: Pick<Track, "transitions"> & { readonly clips?: readonly EdgeClip[] },
  clipId: string,
): TransitionAudioFades {
  const transition = getTransitionFades(track, clipId);
  if (!track.clips) return transition;
  const cut = getCutAudioFades(track.clips, clipId);
  return { fadeIn: Math.max(transition.fadeIn, cut.fadeIn), fadeOut: Math.max(transition.fadeOut, cut.fadeOut) };
}

function getTransitionFades(
  track: Pick<Track, "transitions">,
  clipId: string,
): TransitionAudioFades {
  let fadeIn = 0;
  let fadeOut = 0;
  for (const transition of track.transitions) {
    if (transition.params.audioFade !== true) continue;
    const duration = Math.max(0, transition.duration);
    if (transition.clipBId) {
      const sideDuration = duration / 2;
      if (transition.clipAId === clipId) fadeOut = Math.max(fadeOut, sideDuration);
      if (transition.clipBId === clipId) fadeIn = Math.max(fadeIn, sideDuration);
      continue;
    }
    if (transition.clipAId !== clipId) continue;
    if (transition.edge === "in") fadeIn = Math.max(fadeIn, duration);
    else fadeOut = Math.max(fadeOut, duration);
  }
  return { fadeIn, fadeOut };
}
