/**
 * The captions Cobble makes keep off faces. If one would sit on a face, all of them move to the nearest band that is
 * clear for the whole video: one height, never a jump. A height the person or their style chose by hand is left alone,
 * and nothing moves on a guess: only for faces that were really found.
 */
import { captionFont, layoutCaption } from "@openreel/core/captions/caption-layout";
import { PHONE_SAFE, type CueSettings, type Project, type Subtitle } from "@openreel/core";
import { covered, within, type Box, type FaceMoment } from "./face-boxes";
import { facesOver } from "./faces-over";

/** A caption that hides more of a face than this is on it. */
const TOUCH = 0.03;
/** Where a caption's middle may go, as shares of the frame's height: clear of the buttons a phone puts over a video. */
const TOP = 0.12;
const BOTTOM = 0.83;

type Measure = (cue: Subtitle) => (text: string) => number;
let context: OffscreenCanvasRenderingContext2D | null | undefined;
const measured: Measure = (cue) => {
  const px = cue.style?.fontSize || 24;
  context ??= typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
  if (!context) return (text) => text.length * px * 0.55;
  const font = captionFont(px, cue.style?.fontFamily, cue.style?.fontWeight);
  return (text) => { context!.font = font; return context!.measureText(text).width; };
};

/** The box a caption fills, in the frame's pixels; null for one that isn't drawn. */
export function captionBox(cue: Subtitle, canvas: { width: number; height: number }, measure: Measure = measured): Box | null {
  if (cue.hidden || !cue.text.trim()) return null;
  const { boxes } = layoutCaption(cue, canvas.width, canvas.height, measure(cue));
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  const box = { x, y, w: Math.max(...boxes.map((item) => item.x + item.width)) - x, h: Math.max(...boxes.map((item) => item.y + item.height)) - y };
  return within(box, { x: 0, y: 0, w: canvas.width, h: canvas.height });
}

/** Everything the captions fill while a stretch of the cut plays, as one box. */
export function captionsOver(project: Project, start: number, end: number): Box | null {
  const canvas = { width: project.settings.width, height: project.settings.height };
  const boxes = (project.timeline.subtitles ?? []).filter((cue) => cue.endTime > start && cue.startTime < end).flatMap((cue) => captionBox(cue, canvas) ?? []);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
}

/** The height for every caption, as a share of the frame (the middle of the caption); null when they are fine where they are. */
export function clearCaptionHeight(cues: readonly Subtitle[], moments: readonly FaceMoment[], canvas: { width: number; height: number }, measure: Measure = measured): number | null {
  const pairs = cues.flatMap((cue) => {
    const box = captionBox(cue, canvas, measure);
    const faces = box ? moments.filter((moment) => !moment.guess && moment.at >= cue.startTime - 0.3 && moment.at <= cue.endTime + 0.3).flatMap((moment) => moment.faces) : [];
    return box && faces.length ? [{ box, faces }] : [];
  });
  const worst = (move: (box: Box) => Box) => Math.max(0, ...pairs.flatMap(({ box, faces }) => faces.map((face) => covered(face, move(box)))));
  const now = worst((box) => box);
  if (now <= TOUCH) return null;
  const middles = pairs.map(({ box }) => (box.y + box.h / 2) / canvas.height);
  const from = middles.sort((a, b) => a - b)[Math.floor(middles.length / 2)];
  // The whole caption stays above the phone's own buttons, not only its middle.
  const tallest = Math.max(...pairs.map(({ box }) => box.h)) / canvas.height;
  const lowest = Math.min(BOTTOM, (canvas.height > canvas.width ? PHONE_SAFE.tall : PHONE_SAFE.wide).bottom - tallest / 2);
  const heights = Array.from({ length: Math.max(1, Math.floor((lowest - TOP) * 100 + 1e-6) + 1) }, (_, i) => Math.round((TOP + i / 100) * 100) / 100).sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
  const tried = heights.map((height) => ({ height, cover: worst((box) => ({ ...box, y: height * canvas.height - box.h / 2 })) }));
  const clear = tried.find((item) => item.cover <= 0.001);
  if (clear) return clear.height;
  // Nowhere is clear all the way through: the least of it, if that is worth moving for.
  const least = tried.reduce((best, item) => (item.cover < best.cover - 0.001 ? item : best));
  return least.cover < now / 2 ? least.height : null;
}

/** The heights Cobble chose, by project, so a later build tells its own choice from the person's. */
const chosen = new Map<string, number>();
const lineOf = (height: number): CueSettings => ({ line: Math.round(height * 1000) / 10, snapToLines: false, lineAlign: "center" });

/** The height somebody chose by hand for these captions, if they did. */
export function placedByHand(cues: readonly Subtitle[], projectId: string): CueSettings | undefined {
  const own = chosen.get(projectId);
  return cues.find((cue) => cue.cueSettings?.line !== undefined && cue.cueSettings.line !== own)?.cueSettings;
}

/** The captions, off every face. `moved` is their new height in percent of the frame, when they had to move. */
export async function keepCaptionsOffFaces(project: Project, cues: readonly Subtitle[], measure: Measure = measured): Promise<{ cues: Subtitle[]; moved?: number }> {
  if (!cues.length || placedByHand(cues, project.id)) return { cues: [...cues] };
  const plain: Subtitle[] = cues.map((cue) => { const { cueSettings, ...rest } = cue; return cueSettings?.line === undefined ? cue : rest; });
  try {
    const moments = await facesOver(project, Math.max(0, Math.min(...cues.map((cue) => cue.startTime))), Math.max(...cues.map((cue) => cue.endTime)));
    const height = clearCaptionHeight(plain, moments, { width: project.settings.width, height: project.settings.height }, measure);
    if (height === null) { chosen.delete(project.id); return { cues: plain }; }
    const settings = lineOf(height);
    chosen.set(project.id, settings.line!);
    return { cues: plain.map((cue) => ({ ...cue, cueSettings: { ...cue.cueSettings, ...settings } })), moved: Math.round(settings.line!) };
  } catch {
    return { cues: [...cues] };
  }
}
