/**
 * Layouts as pictures: the transform each clip of a line gets, and the reverse, which layout a stretch of the
 * timeline actually shows. Pure maths, so every layout is tested with numbers at 9:16 and 16:9.
 *
 * How the editor draws a clip (video-engine.ts drawFrameToContext; the same rule as agent-bridge/picture-math.ts):
 *  - `transform.crop` is the visible part of the source (x, y, width, height, each 0..1 of the source);
 *  - that part is fitted to the canvas by `fitMode` (contain: inside, cover: covering);
 *  - the fitted picture is scaled by `scale`, and its centre sits at the canvas centre plus `position` (canvas pixels).
 *
 * Every layout is built from one move: show a window of the source whose shape is exactly the shape of a rectangle on
 * the canvas, and draw it at exactly that rectangle ("fill a rect"). With `fitMode: "contain"` and a crop of the same
 * shape as the rect, the drawn size is the rect's size, so two halves meet on one clean line with no gap or overlap.
 *
 * Split layout (`face-top-screen-bottom`):
 *  - a canvas taller than wide, or square (9:16, 4:5, 1:1): the speaker fills the top half, the picture the bottom half;
 *  - a canvas wider than tall (16:9, 4:3): the speaker fills the left half, the picture the right half. Top and bottom
 *    halves of a 16:9 frame are 3.6:1 strips, too thin for a face or a screen.
 * The picture is on the track above the speaker (track index 0 draws on top), muted; the voice is the speaker's.
 */
import type { Clip, Track, Transform } from "../types/timeline";
import type { ClipKind, LayoutId } from "./plan-types";
import { PLAN_LINE_META_KEY } from "./plan-types";

export interface LayoutSize {
  readonly width: number;
  readonly height: number;
}
export interface LayoutPoint {
  readonly x: number;
  readonly y: number;
}
/** A rectangle on the canvas, in canvas pixels from the top left. */
export interface LayoutRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type SplitOrientation = "stacked" | "side-by-side";

/** How much a face-close crop zooms in from the fitted picture. 1.35 keeps the head and shoulders in a 9:16 frame. */
export const FACE_CLOSE_ZOOM = 1.35;
/**
 * Where a face is taken to be when nothing detected it: the middle of the frame across, on the upper third line down
 * (where the eyes of a framed talking head sit). The window is kept inside the footage, so it never shows past an edge.
 */
export const ASSUMED_FACE: LayoutPoint = { x: 0.5, y: 1 / 3 };
const CENTRE: LayoutPoint = { x: 0.5, y: 0.5 };

const round = (value: number, places = 6) => {
  const k = 10 ** places;
  return Math.round(value * k) / k;
};
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export const DEFAULT_LAYOUT_TRANSFORM: Transform = {
  position: { x: 0, y: 0 },
  scale: { x: 1, y: 1 },
  rotation: 0,
  anchor: { x: 0.5, y: 0.5 },
  opacity: 1,
  fitMode: "contain",
};

export function splitOrientation(canvas: LayoutSize): SplitOrientation {
  return canvas.height >= canvas.width ? "stacked" : "side-by-side";
}

/** How a split is laid out when the person asks for something else than the shape's own way (prompt 27). */
export interface SplitChoice {
  readonly orientation?: SplitOrientation;
  /** The picture in the top (or left) half, the speaker in the other. */
  readonly pictureFirst?: boolean;
}

/** The two halves of the split layout: `speaker` is the top (or left) half, `picture` the bottom (or right) half. Whole pixels. */
export function splitRects(canvas: LayoutSize, choice: SplitChoice = {}): { speaker: LayoutRect; picture: LayoutRect; orientation: SplitOrientation } {
  const orientation = choice.orientation ?? splitOrientation(canvas);
  if (choice.pictureFirst) {
    const { speaker: first, picture: second } = splitRects(canvas, { orientation });
    return { orientation, speaker: second, picture: first };
  }
  if (orientation === "stacked") {
    const top = Math.round(canvas.height / 2);
    return {
      orientation,
      speaker: { x: 0, y: 0, width: canvas.width, height: top },
      picture: { x: 0, y: top, width: canvas.width, height: canvas.height - top },
    };
  }
  const left = Math.round(canvas.width / 2);
  return {
    orientation,
    speaker: { x: 0, y: 0, width: left, height: canvas.height },
    picture: { x: left, y: 0, width: canvas.width - left, height: canvas.height },
  };
}

/** The size a source region is drawn at before `scale`, by the engine's fit rule. */
function fitted(fit: Transform["fitMode"], region: LayoutSize, canvas: LayoutSize): LayoutSize {
  const mode = !fit || fit === "none" ? "contain" : fit;
  if (mode === "stretch") return { ...canvas };
  const sourceAspect = region.width / region.height;
  const canvasAspect = canvas.width / canvas.height;
  const byHeight = mode === "cover" ? sourceAspect > canvasAspect : sourceAspect <= canvasAspect;
  return byHeight ? { width: canvas.height * sourceAspect, height: canvas.height } : { width: canvas.width, height: canvas.width / sourceAspect };
}

/**
 * The transform that shows a window of the source with the rect's shape, `zoom` times closer than the largest such
 * window, centred as near `focus` (0..1 of the source) as the footage allows, drawn exactly over `rect`.
 */
export function fillRect(source: LayoutSize, rect: LayoutRect, canvas: LayoutSize, focus: LayoutPoint = CENTRE, zoom = 1): Transform {
  const aspect = rect.width / rect.height;
  const sourceAspect = source.width / source.height;
  // The largest window of the rect's shape, as a share of the source.
  let w = 1;
  let h = 1;
  if (sourceAspect > aspect) w = aspect / sourceAspect;
  else h = sourceAspect / aspect;
  w /= Math.max(1, zoom);
  h /= Math.max(1, zoom);
  const x = clamp(focus.x - w / 2, 0, 1 - w);
  const y = clamp(focus.y - h / 2, 0, 1 - h);
  const crop = { x: round(x), y: round(y), width: round(w), height: round(h) };
  const full = crop.x === 0 && crop.y === 0 && crop.width === 1 && crop.height === 1;
  const drawn = fitted("contain", { width: source.width * crop.width, height: source.height * crop.height }, canvas);
  const scale = round(rect.width / drawn.width, 6);
  return {
    ...DEFAULT_LAYOUT_TRANSFORM,
    position: { x: round(rect.x + rect.width / 2 - canvas.width / 2, 4), y: round(rect.y + rect.height / 2 - canvas.height / 2, 4) },
    scale: { x: scale, y: scale },
    fitMode: "contain",
    ...(full ? {} : { crop }),
  };
}

export interface LayoutFrame {
  /** The speaker clip's transform. */
  readonly speaker: Transform;
  /** The picture clip's transform; absent when the layout has no picture. */
  readonly picture?: Transform;
  /** True when the speaker is framed on an assumed face position (no detection). */
  readonly faceAssumed: boolean;
}

export interface LayoutFrameInput {
  readonly layout: LayoutId;
  readonly canvas: LayoutSize;
  /** The speaker footage's size; unknown (0) leaves the speaker as it is drawn by default. */
  readonly speakerSize?: LayoutSize;
  readonly pictureSize?: LayoutSize;
  /** A detected face (0..1 of the speaker source). Without it the face is assumed (ASSUMED_FACE). */
  readonly face?: LayoutPoint;
  /** Frame the middle instead of the assumed face (the undo of "face position assumed"). */
  readonly centreFace?: boolean;
  readonly split?: SplitChoice;
}

const known = (size: LayoutSize | undefined): size is LayoutSize => !!size && size.width > 0 && size.height > 0;
const fullCanvas = (canvas: LayoutSize): LayoutRect => ({ x: 0, y: 0, width: canvas.width, height: canvas.height });

/** The transforms of one line's clips for a layout. The single reusable piece behind the builder and apply_layout. */
export function layoutFrame(input: LayoutFrameInput): LayoutFrame {
  const { layout, canvas, speakerSize, pictureSize } = input;
  const focus = input.face ?? (input.centreFace ? CENTRE : ASSUMED_FACE);
  const assumed = !input.face && !input.centreFace;
  const cover = (size: LayoutSize | undefined, rect: LayoutRect, point: LayoutPoint = CENTRE, zoom = 1): Transform =>
    known(size) ? fillRect(size, rect, canvas, point, zoom) : { ...DEFAULT_LAYOUT_TRANSFORM, fitMode: "cover" };
  switch (layout) {
    case "face-close":
      if (input.centreFace && !input.face) return { speaker: DEFAULT_LAYOUT_TRANSFORM, faceAssumed: false };
      return { speaker: cover(speakerSize, fullCanvas(canvas), focus, FACE_CLOSE_ZOOM), faceAssumed: assumed && known(speakerSize) };
    case "face-top-screen-bottom": {
      const halves = splitRects(canvas, input.split);
      return {
        speaker: cover(speakerSize, halves.speaker, focus),
        picture: cover(pictureSize, halves.picture),
        faceAssumed: assumed && known(speakerSize),
      };
    }
    case "screen-only":
    case "broll-over-voice":
      return { speaker: DEFAULT_LAYOUT_TRANSFORM, picture: cover(pictureSize, fullCanvas(canvas)), faceAssumed: false };
    case "face-full":
    case "custom":
    default:
      return { speaker: DEFAULT_LAYOUT_TRANSFORM, faceAssumed: false };
  }
}

/** Which part of a clip's own footage shows in its box: the point in the middle (0..1 of the footage) and how close. */
export interface HalfView {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

const EVERY_SPLIT: readonly SplitChoice[] = (["stacked", "side-by-side"] as const).flatMap((orientation) => [{ orientation }, { orientation, pictureFirst: true }]);

/** The half of a split a clip is drawn in, and what shows there; null when it fills no half. */
export function halfOf(transform: Transform, source: LayoutSize, canvas: LayoutSize): { half: "top" | "bottom" | "left" | "right"; rect: LayoutRect; view: HalfView } | null {
  if (!known(source)) return null;
  const drawn = drawnRect(transform, source, canvas);
  const rect = onCanvas(drawn.rect, canvas);
  const slack = Math.max(2, Math.min(canvas.width, canvas.height) * 0.005);
  for (const orientation of ["stacked", "side-by-side"] as const) {
    const { speaker: first, picture: second } = splitRects(canvas, { orientation });
    const which = rect && sameRect(rect, first, slack) ? 0 : rect && sameRect(rect, second, slack) ? 1 : -1;
    if (which < 0) continue;
    const box = which ? second : first;
    const { window } = drawn;
    const largest = Math.min(1, box.width / box.height / (source.width / source.height));
    return {
      half: orientation === "stacked" ? (which ? "bottom" : "top") : which ? "right" : "left",
      rect: box,
      view: { x: round(window.x + window.width / 2, 3), y: round(window.y + window.height / 2, 3), zoom: Math.max(1, round(largest / Math.max(1e-6, window.width), 2)) },
    };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a layout back from the timeline

/** Where a clip is drawn on the canvas, and which part of its source shows (each 0..1 of the source). */
export function drawnRect(transform: Transform, source: LayoutSize, canvas: LayoutSize): { rect: LayoutRect; window: { x: number; y: number; width: number; height: number } } {
  const region = transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const size = fitted(transform.fitMode, { width: source.width * region.width, height: source.height * region.height }, canvas);
  const width = size.width * transform.scale.x;
  const height = size.height * transform.scale.y;
  const cx = canvas.width / 2 + transform.position.x;
  const cy = canvas.height / 2 + transform.position.y;
  const rect = { x: cx - width * transform.anchor.x, y: cy - height * transform.anchor.y, width, height };
  // The part of the source inside the canvas.
  const u0 = clamp((0 - rect.x) / width, 0, 1);
  const u1 = clamp((canvas.width - rect.x) / width, 0, 1);
  const v0 = clamp((0 - rect.y) / height, 0, 1);
  const v1 = clamp((canvas.height - rect.y) / height, 0, 1);
  return {
    rect,
    window: { x: region.x + region.width * u0, y: region.y + region.height * v0, width: region.width * (u1 - u0), height: region.height * (v1 - v0) },
  };
}

/** The visible rect clipped to the canvas. */
function onCanvas(rect: LayoutRect, canvas: LayoutSize): LayoutRect | null {
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(canvas.width, rect.x + rect.width);
  const y1 = Math.min(canvas.height, rect.y + rect.height);
  return x1 - x0 > 0.5 && y1 - y0 > 0.5 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack;
const sameRect = (a: LayoutRect, b: LayoutRect, slack: number) =>
  near(a.x, b.x, slack) && near(a.y, b.y, slack) && near(a.width, b.width, slack) && near(a.height, b.height, slack);

export interface LayoutReadInput {
  readonly tracks: readonly Track[];
  /** Timeline seconds: the line's stretch. The layout is read at its middle. */
  readonly start: number;
  readonly end: number;
  readonly canvas: LayoutSize;
  /** Display size per media id. */
  readonly sizes: Readonly<Record<string, LayoutSize>>;
  /** Talking, B-roll or Screen per media id. Without it, a clip on a track named Main is the speaker. */
  readonly kinds?: Readonly<Record<string, ClipKind>>;
}

export interface LayoutReadBack {
  /** The layout on screen, "none" when no picture shows, "unknown" when it is none of the built layouts. */
  readonly layout: LayoutId | "none" | "unknown";
  /** The speaker clip on screen (or under the picture), if any. */
  readonly speakerClipId?: string;
  /** The picture clip on screen, if any. */
  readonly pictureClipId?: string;
  /** The plan line the visible clips are tagged with, if they agree. */
  readonly lineId?: string;
  /** True when the speaker's framing came from an assumed face position (the builder tags it). */
  readonly faceAssumed: boolean;
  /** For a face layout: how much of the source shows (1 is all of it the canvas shape allows). */
  readonly zoom?: number;
}

interface Visible {
  clip: Clip;
  track: Track;
  rect: LayoutRect;
  window: { x: number; y: number; width: number; height: number };
  covers: boolean;
  speaker: boolean;
}

/**
 * What layout a stretch of the timeline actually shows, from the tracks and the clips' transforms (not from the
 * plan), so the plan check can compare intent with what is there after any hand edit. Read at the stretch's middle.
 */
export function readLayoutFromTracks(input: LayoutReadInput): LayoutReadBack {
  const { tracks, canvas, sizes, kinds } = input;
  const at = (input.start + input.end) / 2;
  const slack = Math.max(2, Math.min(canvas.width, canvas.height) * 0.005);
  const isSpeaker = (clip: Clip, track: Track) => {
    const kind = kinds?.[clip.mediaId];
    if (kind) return kind === "talking";
    return track.name === "Main";
  };
  // Top first: track index 0 draws on top.
  const visible: Visible[] = [];
  const under: Visible[] = [];
  for (const track of tracks) {
    if (track.type !== "video" && track.type !== "image") continue;
    // A picture put over some of the line's words (prompt 31) is on top of the layout, not another layout.
    const clip = track.clips.find((item) => item.startTime <= at + 1e-6 && item.startTime + item.duration > at + 1e-6 && item.metadata?.planPart !== "visual");
    if (!clip) continue;
    const size = sizes[clip.mediaId];
    if (!size || !(size.width > 0) || !(size.height > 0)) continue;
    const drawn = drawnRect(clip.transform ?? DEFAULT_LAYOUT_TRANSFORM, size, canvas);
    const rect = onCanvas(drawn.rect, canvas);
    if (!rect) continue;
    const item: Visible = {
      clip,
      track,
      rect,
      window: drawn.window,
      covers: sameRect(rect, fullCanvas(canvas), slack),
      speaker: isSpeaker(clip, track),
    };
    if (track.hidden || (clip.transform?.opacity ?? 1) <= 0.01) continue;
    // Everything below a picture that already covers the canvas is hidden.
    if (visible.some((v) => v.covers)) under.push(item);
    else visible.push(item);
  }
  const tagOf = (clip?: Clip) => (clip?.metadata?.[PLAN_LINE_META_KEY] as string | undefined) ?? undefined;
  const faceAssumedOf = (clip?: Clip) => clip?.metadata?.planFace === "assumed";
  const zoomOf = (v: Visible, size: LayoutSize) => {
    // How much of the largest window of the canvas's (or rect's) shape is shown.
    const aspect = v.rect.width / v.rect.height;
    const sourceAspect = size.width / size.height;
    const largest = sourceAspect > aspect ? aspect / sourceAspect : 1;
    return round(largest / Math.max(1e-6, v.window.width), 3);
  };
  if (!visible.length) return { layout: "none", faceAssumed: false };
  const top = visible[0];
  const lineOf = (...clips: Array<Clip | undefined>) => {
    const tags = [...new Set(clips.filter(Boolean).map((clip) => tagOf(clip)))];
    return tags.length === 1 && tags[0] ? tags[0] : undefined;
  };
  if (top.covers) {
    if (top.speaker) {
      const zoom = zoomOf(top, sizes[top.clip.mediaId]);
      // Framed on the measured face, the zoom says how far away they stood, not which layout it is.
      const planned = top.clip.metadata?.planFramed ? top.clip.metadata.planLayout : undefined;
      const close = planned === "face-full" || planned === "face-close" ? planned === "face-close" : zoom >= 1.1;
      return {
        layout: close ? "face-close" : "face-full",
        speakerClipId: top.clip.id,
        lineId: lineOf(top.clip),
        faceAssumed: close && faceAssumedOf(top.clip),
        zoom,
      };
    }
    const speakerBelow = under.find((v) => v.speaker);
    const kind = kinds?.[top.clip.mediaId];
    return {
      layout: kind === "screen" ? "screen-only" : "broll-over-voice",
      pictureClipId: top.clip.id,
      speakerClipId: speakerBelow?.clip.id,
      lineId: lineOf(top.clip, speakerBelow?.clip),
      faceAssumed: false,
    };
  }
  // Two pictures that share the canvas in halves.
  const halves = EVERY_SPLIT.map((choice) => splitRects(canvas, choice)).map(({ speaker, picture }) => ({
    speakerHalf: visible.find((v) => v.speaker && sameRect(v.rect, speaker, slack)),
    pictureHalf: visible.find((v) => !v.speaker && sameRect(v.rect, picture, slack)),
  })).find((pair) => pair.speakerHalf && pair.pictureHalf);
  if (halves?.speakerHalf && halves.pictureHalf) {
    const { speakerHalf, pictureHalf } = halves;
    return {
      layout: "face-top-screen-bottom",
      speakerClipId: speakerHalf.clip.id,
      pictureClipId: pictureHalf.clip.id,
      lineId: lineOf(speakerHalf.clip, pictureHalf.clip),
      faceAssumed: faceAssumedOf(speakerHalf.clip),
    };
  }
  // A speaker drawn inside the canvas (a contain fit with bars) is the plain full-frame face.
  const speaker = visible.find((v) => v.speaker);
  if (speaker && visible.length === 1) {
    return { layout: "face-full", speakerClipId: speaker.clip.id, lineId: lineOf(speaker.clip), faceAssumed: false, zoom: zoomOf(speaker, sizes[speaker.clip.mediaId]) };
  }
  return { layout: "unknown", speakerClipId: speaker?.clip.id, lineId: lineOf(...visible.map((v) => v.clip)), faceAssumed: false };
}
