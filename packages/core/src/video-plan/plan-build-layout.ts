/**
 * A layout as a reusable action on clips already on the timeline, with or without a plan: the speaker clip is framed
 * for the layout over its whole length, and the picture (a clip already above it, or a file placed now on the track
 * above) is framed, muted and fitted to the same stretch. The agent tool apply_layout calls this; the cut builder uses
 * the same `layoutFrame` maths.
 */
import type { Action } from "../types/actions";
import type { Project } from "../types/project";
import type { Clip, Track } from "../types/timeline";
import { layoutFrame, type LayoutPoint } from "./plan-layouts";
import { pictureTrackOf } from "./plan-build";
import { PICTURE_LAYOUTS, type LayoutId } from "./plan-types";

export interface LayoutRequest {
  readonly speakerClipId: string;
  readonly layout: LayoutId;
  /** An existing clip on a track above the speaker, or a file (with where in it to start) to place there now. */
  readonly picture?: { readonly clipId: string } | { readonly mediaId: string; readonly sourceIn?: number };
  readonly face?: LayoutPoint;
  readonly centreFace?: boolean;
  readonly newId?: (hint: string) => string;
  readonly now?: number;
}

export interface LayoutPlan {
  readonly actions: Action[];
  readonly error?: string;
  readonly notes: string[];
  readonly faceAssumed: boolean;
  readonly pictureClipId?: string;
  readonly start: number;
  readonly end: number;
}

const round = (value: number, places = 6) => Math.round(value * 10 ** places) / 10 ** places;

export function planLayoutForClip(project: Project, request: LayoutRequest): LayoutPlan {
  const at = request.now ?? 0;
  let seq = 0;
  const act = (type: string, params: Record<string, unknown>): Action => ({ type, id: `layout-${at.toString(36)}-${(++seq).toString(36)}`, timestamp: at, params });
  const newId = request.newId ?? ((hint: string) => `${hint}-${request.speakerClipId}`);
  const tracks = project.timeline.tracks;
  const find = (clipId: string): { clip: Clip; track: Track; index: number } | undefined => {
    for (let index = 0; index < tracks.length; index += 1) {
      const clip = tracks[index].clips.find((item) => item.id === clipId);
      if (clip) return { clip, track: tracks[index], index };
    }
    return undefined;
  };
  const fail = (error: string): LayoutPlan => ({ actions: [], error, notes: [], faceAssumed: false, start: 0, end: 0 });
  const speaker = find(request.speakerClipId);
  if (!speaker) return fail(`There is no clip ${request.speakerClipId} on the timeline.`);
  if (speaker.track.locked) return fail(`${speaker.track.name} is locked.`);
  const start = speaker.clip.startTime;
  const end = start + speaker.clip.duration;
  const mediaOf = (id: string) => project.mediaLibrary.items.find((item) => item.id === id);
  const speakerMedia = mediaOf(speaker.clip.mediaId);
  if (!speakerMedia || speakerMedia.type === "audio") return fail("The speaker clip must be a video clip.");
  const canvas = { width: project.settings.width, height: project.settings.height };
  const notes: string[] = [];
  const actions: Action[] = [];

  let pictureClip: { clip: Clip; track: Track; index: number } | undefined;
  let placeMedia: { mediaId: string; sourceIn: number } | undefined;
  if (PICTURE_LAYOUTS.has(request.layout)) {
    if (request.picture && "clipId" in request.picture) {
      pictureClip = find(request.picture.clipId);
      if (!pictureClip) return fail(`There is no clip ${request.picture.clipId} on the timeline.`);
      if (pictureClip.index >= speaker.index) return fail("The picture clip must be on a track above the speaker's (higher on the timeline).");
    } else if (request.picture && "mediaId" in request.picture) {
      const media = mediaOf(request.picture.mediaId);
      if (!media || media.type === "audio") return fail("The picture must be a video or a still from the media library.");
      placeMedia = { mediaId: media.id, sourceIn: Math.max(0, request.picture.sourceIn ?? 0) };
    } else {
      // A picture already above the speaker at the middle of its stretch.
      const middle = (start + end) / 2;
      for (let index = 0; index < speaker.index; index += 1) {
        const track = tracks[index];
        if (track.type !== "video" && track.type !== "image") continue;
        const clip = track.clips.find((item) => item.startTime <= middle && item.startTime + item.duration > middle);
        if (clip) {
          pictureClip = { clip, track, index };
          break;
        }
      }
      if (!pictureClip) return fail("This layout needs a screen recording or B-roll: pass pictureClipId (a clip above the speaker) or pictureMediaId.");
    }
  }
  const pictureMedia = pictureClip ? mediaOf(pictureClip.clip.mediaId) : placeMedia ? mediaOf(placeMedia.mediaId) : undefined;
  const frame = layoutFrame({
    layout: request.layout,
    canvas,
    speakerSize: { width: speakerMedia.metadata.width, height: speakerMedia.metadata.height },
    pictureSize: pictureMedia ? { width: pictureMedia.metadata.width, height: pictureMedia.metadata.height } : undefined,
    face: request.face,
    centreFace: request.centreFace,
  });
  actions.push(act("transform/update", { clipId: speaker.clip.id, transform: frame.speaker, replace: true }));
  if (frame.faceAssumed) notes.push("No face detection: the face was taken to be in the upper third of the frame.");
  let pictureClipId: string | undefined;
  if (pictureClip && frame.picture) {
    if (pictureClip.track.locked) return fail(`${pictureClip.track.name} is locked.`);
    pictureClipId = pictureClip.clip.id;
    actions.push(act("transform/update", { clipId: pictureClip.clip.id, transform: frame.picture, replace: true }));
    if (pictureClip.clip.volume !== 0) actions.push(act("audio/setVolume", { clipId: pictureClip.clip.id, volume: 0 }));
    const pStart = pictureClip.clip.startTime;
    const pEnd = pStart + pictureClip.clip.duration;
    if (Math.abs(pStart - start) > 0.05 || Math.abs(pEnd - end) > 0.05) notes.push(`The picture runs ${round(pStart, 2)}–${round(pEnd, 2)} s and the speaker ${round(start, 2)}–${round(end, 2)} s; trim it with edit_trim to match.`);
  } else if (placeMedia && pictureMedia && frame.picture) {
    let trackId = pictureTrackOf(tracks, speaker.track)?.id;
    if (!trackId) {
      trackId = newId("track-broll");
      actions.push(act("track/add", { trackType: "video", trackId, name: "B-roll", role: "general", mode: "standard", position: speaker.index }));
    } else if (tracks.find((track) => track.id === trackId)?.locked) return fail("B-roll is locked.");
    const still = pictureMedia.type === "image";
    const room = still ? Infinity : Math.max(0, pictureMedia.metadata.duration - placeMedia.sourceIn);
    const length = Math.min(end - start, room);
    if (length < 0.04) return fail(`${pictureMedia.name} has nothing after ${placeMedia.sourceIn} s.`);
    if (length < end - start - 0.05) notes.push(`${pictureMedia.name} has only ${round(length, 2)} s from there, so the picture ends early.`);
    const blocked = tracks.find((track) => track.id === trackId)?.clips.find((clip) => clip.startTime < start + length - 1e-3 && clip.startTime + clip.duration > start + 1e-3);
    if (blocked) return fail(`B-roll already has clip ${blocked.id} there. Remove it, or pass it as pictureClipId.`);
    pictureClipId = newId("pc-layout-picture");
    const metadata = speaker.clip.metadata?.planLineId ? { planLineId: speaker.clip.metadata.planLineId, planPart: "picture", planLayout: request.layout } : undefined;
    const clip = {
      id: pictureClipId, mediaId: placeMedia.mediaId, trackId, startTime: start, duration: round(length), inPoint: placeMedia.sourceIn, outPoint: round(placeMedia.sourceIn + length),
      effects: [], audioEffects: [], transform: frame.picture, volume: 0, keyframes: [], ...(metadata ? { metadata } : {}),
    } as unknown as Clip;
    actions.push(act("clip/add", { trackId, mediaId: placeMedia.mediaId, startTime: start, clipId: pictureClipId, sourceClip: clip }));
  }
  if (!PICTURE_LAYOUTS.has(request.layout)) {
    const middle = (start + end) / 2;
    const above = tracks.slice(0, speaker.index).flatMap((track) => (track.type === "video" || track.type === "image") && !track.hidden ? track.clips : []).find((clip) => clip.startTime <= middle && clip.startTime + clip.duration > middle);
    if (above) notes.push(`Clip ${above.id} is above the speaker there and still covers it; remove it with edit_delete if the face should show.`);
  }
  return { actions, notes, faceAssumed: frame.faceAssumed, pictureClipId, start, end };
}
