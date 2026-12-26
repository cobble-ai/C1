/** The faces on screen over a stretch of the cut: which clips show, what their footage shows there, and where the frame draws it. */
import { AnimationEngine, ASSUMED_FACE, clipLocalToSourceTime, DEFAULT_LAYOUT_TRANSFORM, type Clip, type LayoutSize, type MediaItem, type Project, type Transform } from "@openreel/core";
import { useEngineStore } from "../../stores/engine-store";
import { getSourceTranscriptStore } from "../../stores/source-transcript-store";
import { useTimelineStore } from "../../stores/timeline-store";
import { createTrackingTimeMapper } from "../motion-tracking-source";
import { believed, covered, nobodyThere, type Box, type FaceMoment, type Head } from "./face-boxes";
import { facesAt, faceTime, setFaceHelp } from "./face-reader";
import { inFrame } from "./in-frame";

setFaceHelp({
  decode: async (media, time) => (await useEngineStore.getState().getVideoEngine()?.decodeFrame(media, time)) ?? null,
  playing: () => useTimelineStore.getState().playbackState === "playing",
});

/** About two pictures a second. */
const EVERY = 0.5;
/** A long stretch is looked at less often, never at more moments than this. */
const MOST = 240;
/** Half the width and height of a talking head in its own footage, where no face was found: round ASSUMED_FACE. */
const FACE_HALF = { x: 0.16, y: 0.1 };
const ASSUMED: Box = { x: ASSUMED_FACE.x - FACE_HALF.x, y: ASSUMED_FACE.y - FACE_HALF.y, w: FACE_HALF.x * 2, h: FACE_HALF.y * 2 };
/** Smaller than this share of the frame's width is someone in a crowd, or a profile picture on a screen. */
const SMALLEST = 0.04;
/** A clip with nobody known in it keeps a face for this long after it was last found (a blink, a turn). */
const LINGER = 1;

let animation: AnimationEngine | undefined;
/** The clip's transform at a moment of its own, keyframes and all. */
export function transformAt(clip: Clip, local: number): Transform {
  const base = clip.transform ?? DEFAULT_LAYOUT_TRANSFORM;
  if (!clip.keyframes?.length) return base;
  const engine = (animation ??= new AnimationEngine());
  const at = (property: string, still: number) => {
    const keys = clip.keyframes!.filter((key) => key.property === property);
    const value = keys.length ? engine.getValueAtTime(keys, local).value : still;
    return typeof value === "number" ? value : still;
  };
  return {
    ...base, position: { x: at("position.x", base.position.x), y: at("position.y", base.position.y) }, scale: { x: at("scale.x", base.scale.x), y: at("scale.y", base.scale.y) },
    rotation: at("rotation", base.rotation), opacity: at("opacity", base.opacity),
  };
}

const pictureTracks = (project: Project) => project.timeline.tracks.filter((track) => (track.type === "video" || track.type === "image") && !track.hidden);

/** The moments looked at: the start, middle and end of every shot under the stretch, and about every half second between. */
export function momentsOver(project: Project, start: number, end: number): number[] {
  const step = Math.max(EVERY, (end - start) / MOST);
  const cuts = pictureTracks(project).flatMap((track) => track.clips.flatMap((clip) => [clip.startTime, clip.startTime + clip.duration])).filter((time) => time > start + 0.02 && time < end - 0.02);
  const edges = [start, ...[...new Set(cuts)].sort((a, b) => a - b), end];
  return edges.slice(1).flatMap((to, i) => {
    const from = edges[i];
    if (to - from <= 0.1) return [];
    const [first, last] = [from + 0.04, to - 0.04];
    const gaps = Math.max(1, Math.ceil((last - first) / step - 1e-6));
    return Array.from({ length: gaps + 1 }, (_, n) => first + ((last - first) * n) / gaps);
  });
}

export interface Shown { readonly clip: Clip; readonly media: MediaItem; readonly transform: Transform; readonly source: LayoutSize; readonly time: number; readonly above: readonly Box[]; readonly talking: boolean }

/** The clips on screen at a moment, each with what covers it. */
export function shownAt(project: Project, at: number, canvas: LayoutSize, talking: (id: string) => boolean): Shown[] {
  const out: Shown[] = [];
  const above: Box[] = [];
  // Top first: track index 0 draws on top.
  for (const track of pictureTracks(project)) {
    const mine: Box[] = [];
    for (const clip of track.clips) {
      if (at < clip.startTime - 1e-6 || at >= clip.startTime + clip.duration - 1e-6) continue;
      const media = project.mediaLibrary.items.find((item) => item.id === clip.mediaId);
      const source = { width: media?.metadata.width ?? 0, height: media?.metadata.height ?? 0 };
      if (!media || !(source.width > 0) || !(source.height > 0)) continue;
      const local = at - clip.startTime;
      const transform = transformAt(clip, local);
      if (transform.opacity <= 0.01) continue;
      out.push({ clip, media, transform, source, time: media.type === "image" ? 0 : faceTime(clip.speedKeyframes?.length || clip.freezeFrames?.length ? createTrackingTimeMapper(clip)(local) : clipLocalToSourceTime(clip, local)), above: [...above], talking: talking(media.id) });
      const box = inFrame({ x: 0, y: 0, w: 1, h: 1 }, transform, source, canvas) ?? undefined;
      if (box && transform.opacity > 0.9) mine.push(box);
    }
    above.push(...mine);
  }
  return out;
}

/** Each clip on screen at a moment, and the part of the frame it fills. */
export function pictureBoxesAt(project: Project, at: number): Array<{ mediaId: string; box: Box }> {
  const canvas = { width: Math.max(2, Math.round(project.settings.width || 1080)), height: Math.max(2, Math.round(project.settings.height || 1920)) };
  return shownAt(project, at, canvas, () => false).flatMap(({ media, transform, source, above }) => {
    const box = inFrame({ x: 0, y: 0, w: 1, h: 1 }, transform, source, canvas);
    return box && !above.some((cover) => covered(box, cover) > 0.9) ? [{ mediaId: media.id, box }] : [];
  });
}

/**
 * The faces on screen from `start` to `end`, moment by moment, in the frame's pixels. A clip of someone talking with no
 * face found in it at all is taken to have one where a talking head usually is, and the moment says it is a guess. A
 * clip with nobody in it has none.
 */
export async function facesOver(project: Project, start: number, end: number): Promise<FaceMoment[]> {
  const canvas = { width: Math.max(2, Math.round(project.settings.width || 1080)), height: Math.max(2, Math.round(project.settings.height || 1920)) };
  const files = getSourceTranscriptStore().getState().entries;
  const chosen = project.videoPlan?.mediaKinds ?? {};
  const talking = (id: string) => (chosen[id]?.kind ? chosen[id].kind === "talking" : (files[id]?.transcript?.words?.length ?? 0) >= 2);
  const moments = momentsOver(project, start, end).map((at) => ({ at, shown: shownAt(project, at, canvas, talking) }));
  const wanted = new Map<string, { media: MediaItem; times: Set<number> }>();
  for (const { shown } of moments) for (const { media, time } of shown) {
    if (!wanted.has(media.id)) wanted.set(media.id, { media, times: new Set() });
    wanted.get(media.id)!.times.add(time);
  }
  const found = new Map<string, Map<number, Head[] | null>>();
  for (const [id, { media, times }] of wanted) found.set(id, await facesAt(media, [...times]));
  // A likely face counts only where someone is talking: in B-roll it is mostly hands and writing.
  const heads = new Map([...found].map(([id, samples]) => [id, talking(id) ? believed([...samples]) : [...samples].map(([at, all]) => [at, (all ?? []).filter((head) => !head.likely)] as const)]));
  return moments.map(({ at, shown }) => {
    const faces: Box[] = [];
    let guess = false;
    for (const { media, transform, source, time, above, talking: speaker } of shown) {
      if (nobodyThere(media, time)) continue;
      const seen = [...(heads.get(media.id) ?? [])].flatMap(([when, boxes]) => (boxes.length ? [{ when, boxes, away: Math.abs(when - time) }] : [])).sort((a, b) => a.away - b.away)[0];
      const here = seen && (seen.away < 0.05 || speaker || seen.away <= LINGER) ? seen.boxes : !seen && speaker ? [ASSUMED] : [];
      for (const head of here) {
        const box = inFrame(head, transform, source, canvas);
        if (!box || box.w < canvas.width * SMALLEST || above.some((cover) => covered(box, cover) > 0.5)) continue;
        faces.push(box);
        if (here[0] === ASSUMED) guess = true;
      }
    }
    return { at, faces, guess };
  });
}
