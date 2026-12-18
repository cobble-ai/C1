import { interpretedDisplaySize, type MediaItem, type Project } from "@openreel/core";

/** The longest side a canvas that follows a clip may have. */
export const MAX_CANVAS_SIDE = 3840;
const MIN_CANVAS_SIDE = 16;

export type CanvasRatioId = "original" | "9:16" | "16:9" | "1:1" | "4:5" | "4:3" | "custom";

export interface CanvasRatio {
  id: CanvasRatioId;
  label: string;
  /** Width over height. Absent for Original and Custom. */
  value?: number;
}

/** The menu next to the viewer, in order. */
export const CANVAS_RATIOS: readonly CanvasRatio[] = [
  { id: "original", label: "Original" },
  { id: "9:16", label: "9:16", value: 9 / 16 },
  { id: "16:9", label: "16:9", value: 16 / 9 },
  { id: "1:1", label: "1:1", value: 1 },
  { id: "4:5", label: "4:5", value: 4 / 5 },
  { id: "4:3", label: "4:3", value: 4 / 3 },
  { id: "custom", label: "Custom" },
];

export interface CanvasSize {
  width: number;
  height: number;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * A canvas the size of a clip: its orientation and ratio, with the long side capped at 4K (the ratio is kept),
 * and both sides even so the encoder accepts it.
 */
export function canvasForClip(width: number, height: number): CanvasSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
  const scale = Math.min(1, MAX_CANVAS_SIDE / Math.max(width, height));
  return { width: even(width * scale), height: even(height * scale) };
}

/** Make a size fit the limits any canvas has: even sides, at least 16 and at most 4K on the long side. */
export function clampCanvas(width: number, height: number): CanvasSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
  const scale = Math.min(1, MAX_CANVAS_SIDE / Math.max(width, height));
  const w = Math.max(MIN_CANVAS_SIDE, even(width * scale));
  const h = Math.max(MIN_CANVAS_SIDE, even(height * scale));
  return { width: w, height: h };
}

/** The picture size of a clip as it is shown: pixel shape and rotation applied. Null for audio or an unread file. */
export function clipPictureSize(item: MediaItem | undefined): CanvasSize | null {
  if (!item || item.type === "audio") return null;
  const size = interpretedDisplaySize(item);
  return size.width > 0 && size.height > 0 ? { width: size.width, height: size.height } : null;
}

/** The first clip added: the first picture in the library (media is kept in the order it was added). */
export function firstPictureSize(project: Pick<Project, "mediaLibrary">): CanvasSize | null {
  for (const item of project.mediaLibrary.items) {
    const size = clipPictureSize(item);
    if (size) return canvasForClip(size.width, size.height);
  }
  return null;
}

/** True when nothing is on the timeline yet: the next clip is the first one. */
export function timelineHasNoClips(project: Pick<Project, "timeline">): boolean {
  return !project.timeline.tracks.some((track) => track.clips.length > 0);
}

/**
 * The canvas for a ratio. The short side stays what it is now (or what the first clip's is, for Original), so
 * 9:16 and 16:9 are the same pixels turned, and 1:1 is the short side squared. The long side is capped at 4K.
 */
export function canvasForRatio(
  id: Exclude<CanvasRatioId, "custom">,
  current: CanvasSize,
  original: CanvasSize | null,
): CanvasSize | null {
  if (id === "original") return original ? clampCanvas(original.width, original.height) : null;
  const ratio = CANVAS_RATIOS.find((entry) => entry.id === id)?.value;
  if (!ratio) return null;
  const short = Math.min(current.width, current.height);
  return ratio >= 1 ? clampCanvas(short * ratio, short) : clampCanvas(short, short / ratio);
}

const close = (a: number, b: number) => Math.abs(a - b) / b < 0.006;

/** Which entry of the menu a canvas is. A named ratio wins over Original. */
export function ratioOf(canvas: CanvasSize, original: CanvasSize | null): CanvasRatioId {
  const value = canvas.width / canvas.height;
  const named = CANVAS_RATIOS.find((entry) => entry.value !== undefined && close(value, entry.value));
  if (named) return named.id;
  if (original && close(value, original.width / original.height)) return "original";
  return "custom";
}

/** Parse a ratio such as "21:9" or "2.35". */
export function parseRatio(text: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:[:/x×]\s*(\d+(?:\.\d+)?))?\s*$/.exec(text);
  if (!match) return null;
  const value = match[2] ? Number(match[1]) / Number(match[2]) : Number(match[1]);
  return Number.isFinite(value) && value > 0.05 && value < 20 ? value : null;
}
