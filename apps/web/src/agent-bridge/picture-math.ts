/**
 * The pure parts of the picture, text and track tools: how a plain-words request ("crop top and bottom, fill the
 * canvas, zoom 1.15 on this point") becomes the editor's Transform, keyframes and text style. Nothing here reads the
 * editor, so every rule can be tested with numbers.
 *
 * How the editor draws a clip (packages/core/src/video/video-engine.ts, drawFrameToContext):
 *  - the visible part of the source is `transform.crop` (x, y, width, height, each 0..1 of the source);
 *  - that part is fitted to the canvas by `fitMode` (contain, cover, stretch);
 *  - the fitted picture is scaled by `scale`, and its centre sits at the canvas centre plus `position` in canvas pixels
 *    (the anchor is the middle of the picture, 0.5, 0.5).
 * Only position, scale, rotation and opacity are animated by keyframes. The crop and the anchor are not, so a zoom
 * or a pan that moves is made from scale and position.
 */

export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type FitMode = "contain" | "cover" | "stretch" | "none";
export interface TransformLike {
  position: Point;
  scale: Point;
  rotation: number;
  anchor: Point;
  opacity: number;
  fitMode?: FitMode;
  crop?: Crop;
  [other: string]: unknown;
}

export interface TransformRequest {
  crop?: { left: number; right: number; top: number; bottom: number };
  fit?: "fill" | "fit" | "none";
  zoom?: number;
  center?: Point;
  widthShare?: number;
  position?: Point;
  rotation?: number;
  opacity?: number;
}

const EPS = 1e-6;
export const round = (value: number, places = 4): number => {
  const k = 10 ** places;
  return Math.round(value * k) / k;
};
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isPoint = (value: unknown): value is Point => typeof value === "object" && value !== null && finite((value as Point).x) && finite((value as Point).y);

/** The size the editor draws a source of this size at, before the clip's own scale (same rule as the engine). */
export function fittedSize(fit: FitMode | undefined, source: Size, canvas: Size): Size {
  const mode = !fit || fit === "none" ? "contain" : fit;
  if (mode === "stretch") return { ...canvas };
  const sourceAspect = source.width / source.height;
  const canvasAspect = canvas.width / canvas.height;
  const byHeight = mode === "cover" ? sourceAspect > canvasAspect : sourceAspect <= canvasAspect;
  return byHeight ? { width: canvas.height * sourceAspect, height: canvas.height } : { width: canvas.width, height: canvas.width / sourceAspect };
}

const FULL: Crop = { x: 0, y: 0, width: 1, height: 1 };
const regionOf = (transform: Pick<TransformLike, "crop">): Crop => transform.crop ?? FULL;

/** The picture as the canvas sees it: how big it is drawn, and which part of the source shows. */
export interface Look {
  /** Drawn size of the visible part of the source, in canvas pixels. */
  drawn: Size;
  /** The part of the source on screen, each 0..1 of the whole source. May run past 0..1 when the picture does not fill the canvas. */
  window: Crop;
  /** True when the picture covers the whole canvas with no gap. */
  coversCanvas: boolean;
}

export function lookOf(transform: TransformLike, source: Size, canvas: Size): Look {
  const region = regionOf(transform);
  const fitted = fittedSize(transform.fitMode, { width: source.width * region.width, height: source.height * region.height }, canvas);
  const drawn = { width: fitted.width * transform.scale.x, height: fitted.height * transform.scale.y };
  const u0 = 0.5 + (-canvas.width / 2 - transform.position.x) / drawn.width;
  const u1 = 0.5 + (canvas.width / 2 - transform.position.x) / drawn.width;
  const v0 = 0.5 + (-canvas.height / 2 - transform.position.y) / drawn.height;
  const v1 = 0.5 + (canvas.height / 2 - transform.position.y) / drawn.height;
  const window: Crop = { x: region.x + region.width * u0, y: region.y + region.height * v0, width: region.width * (u1 - u0), height: region.height * (v1 - v0) };
  const slack = 0.5; // half a pixel: the engine's own rounding
  const coversCanvas = Math.abs(transform.position.x) <= (drawn.width - canvas.width) / 2 + slack && Math.abs(transform.position.y) <= (drawn.height - canvas.height) / 2 + slack && drawn.width + slack >= canvas.width && drawn.height + slack >= canvas.height;
  return { drawn, window, coversCanvas };
}

/** Where, in source terms (0..1), the centre of the canvas looks now. */
export function centerOf(transform: TransformLike, source: Size, canvas: Size): Point {
  const look = lookOf(transform, source, canvas);
  return { x: look.window.x + look.window.width / 2, y: look.window.y + look.window.height / 2 };
}

/**
 * The position (canvas pixels) that puts source point `center` (0..1 of the whole source) at the canvas centre, for a
 * picture with this crop region, fit and scale.
 */
export function offsetFor(center: Point, region: Crop, fit: FitMode | undefined, scale: number, source: Size, canvas: Size): Point {
  const fitted = fittedSize(fit, { width: source.width * region.width, height: source.height * region.height }, canvas);
  const u = (center.x - region.x) / region.width;
  const v = (center.y - region.y) / region.height;
  return { x: -(u - 0.5) * fitted.width * scale, y: -(v - 0.5) * fitted.height * scale };
}

export interface TransformContext {
  current: TransformLike;
  /** Display size of the media in pixels; null when it is not known. */
  source: Size | null;
  canvas: Size;
}

export type TransformPlan = { transform: TransformLike; notes: string[] } | { error: string };

/**
 * Turn the request into a full Transform.
 *
 * Rules:
 *  - crop (insets) becomes `transform.crop`; all zero removes it.
 *  - fit fill = cover, fit = contain, none = leave the fit as it is.
 *  - zoom: 1 is the picture as fitted; 1.5 is 50% larger. It is `scale`.
 *  - center: the point of the source (0..1) at the canvas centre. It is `position`, worked out from the zoom.
 *  - With fit fill, zoom or center and no crop in the same call, the window is worked out against the whole source (the
 *    person's rule: a 4:3 window at zoom z is 1/z of the width and 0.4219/z of the height of a 2160x3840 portrait on a
 *    1440x1080 canvas, centred at the point), and an earlier crop is replaced by that window. Otherwise they work inside
 *    the crop.
 *  - widthShare: the picture is drawn that share of the canvas width wide. Its centre is `position`, or `center` read as a
 *    place on the canvas when position is not given, since an overlay has no window to move.
 *  - position: where the picture's centre sits on the canvas, 0..1.
 */
export function planTransform(request: TransformRequest, context: TransformContext): TransformPlan {
  const { current, source, canvas } = context;
  const notes: string[] = [];
  const asked = Object.entries(request).filter(([, value]) => value !== undefined).map(([key]) => key);
  if (!asked.length) return { error: "Pass at least one of crop, fit, zoom, center, widthShare, position, rotation or opacity." };

  if (request.crop !== undefined) {
    const { left, right, top, bottom } = request.crop;
    if (![left, right, top, bottom].every(finite) || [left, right, top, bottom].some((value) => value < 0 || value > 0.95)) return { error: "crop insets are four numbers from 0 to 0.95 (a share of the source)." };
    if (left + right > 0.95 || top + bottom > 0.95) return { error: "crop leaves nothing: left + right and top + bottom must each be 0.95 or less." };
  }
  if (request.zoom !== undefined && (!finite(request.zoom) || request.zoom < 0.05 || request.zoom > 20)) return { error: "zoom is a number from 0.05 to 20 (1 is the fitted size)." };
  if (request.widthShare !== undefined && (!finite(request.widthShare) || request.widthShare <= 0 || request.widthShare > 10)) return { error: "widthShare is a number above 0 and up to 10 (1 is the whole canvas width)." };
  for (const [name, point] of [["center", request.center], ["position", request.position]] as const) {
    if (point !== undefined && !isPoint(point)) return { error: `${name} is {x, y}, each 0 to 1.` };
    if (point !== undefined && name === "center" && (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)) return { error: "center is {x, y}, each from 0 to 1 of the source." };
    if (point !== undefined && name === "position" && (point.x < -1 || point.x > 2 || point.y < -1 || point.y > 2)) return { error: "position is {x, y} as a share of the canvas, from -1 to 2 (0 to 1 is on the canvas)." };
  }
  if (request.rotation !== undefined && !finite(request.rotation)) return { error: "rotation is a number of degrees." };
  if (request.opacity !== undefined && (!finite(request.opacity) || request.opacity < 0 || request.opacity > 1)) return { error: "opacity is a number from 0 to 1." };
  if (request.widthShare !== undefined && request.zoom !== undefined) return { error: "Pass widthShare or zoom, not both: widthShare sets the size from the canvas width, zoom from the fitted size." };
  if (request.position !== undefined && request.center !== undefined && request.widthShare === undefined) return { error: "Pass center (a point of the source at the canvas centre) or position (where the clip's centre sits on the canvas), not both." };

  const needsSource = request.crop !== undefined || request.zoom !== undefined || request.center !== undefined || request.widthShare !== undefined || request.fit !== undefined;
  const blind = needsSource && (!source || !(source.width > 0) || !(source.height > 0));
  // Without the footage's size only the things that do not need it can be done.
  if (blind && (request.zoom !== undefined || request.center !== undefined || request.widthShare !== undefined || request.crop !== undefined)) {
    return { error: "The size of that footage is not known yet, so crop, zoom, center and widthShare cannot be worked out. Try again in a moment, or use read_media." };
  }
  const size = (source ?? { width: canvas.width, height: canvas.height }) as Size;

  let fitMode: FitMode = current.fitMode ?? "contain";
  if (request.fit === "fill") fitMode = "cover";
  else if (request.fit === "fit") fitMode = "contain";

  const hasWindowWords = (request.zoom !== undefined || request.center !== undefined) && request.widthShare === undefined && request.position === undefined;
  const explicitCrop = request.crop !== undefined;
  const windowOfWholeSource = hasWindowWords && !explicitCrop && fitMode === "cover";

  // The visible part of the source.
  let region: Crop | undefined;
  if (explicitCrop) {
    const { left, right, top, bottom } = request.crop!;
    region = left + right + top + bottom < EPS ? undefined : { x: round(left, 6), y: round(top, 6), width: round(1 - left - right, 6), height: round(1 - top - bottom, 6) };
  } else if (windowOfWholeSource) {
    if (current.crop) notes.push("The earlier crop was replaced by the window.");
    region = undefined;
  } else region = current.crop;

  // What the picture looks at now, so what the request leaves out stays as it was.
  const before = lookOf(current, size, canvas);
  const nowCenter: Point = { x: before.window.x + before.window.width / 2, y: before.window.y + before.window.height / 2 };

  let scale = current.scale.x;
  let position = { ...current.position };
  const regionFull: Crop = region ?? FULL;
  const next: TransformLike = { ...current, fitMode, anchor: { x: 0.5, y: 0.5 } };
  if (region) next.crop = region;
  else delete next.crop;

  if (request.widthShare !== undefined) {
    const fitted = fittedSize(fitMode, { width: size.width * regionFull.width, height: size.height * regionFull.height }, canvas);
    scale = (request.widthShare * canvas.width) / fitted.width;
    const where = request.position ?? request.center;
    if (request.center !== undefined && request.position === undefined) notes.push("center was read as a place on the canvas (0 to 1), because widthShare sizes the picture as an overlay.");
    if (where) position = { x: round((where.x - 0.5) * canvas.width, 3), y: round((where.y - 0.5) * canvas.height, 3) };
  } else if (hasWindowWords) {
    scale = request.zoom ?? current.scale.x;
    let center = request.center ?? nowCenter;
    if (fitMode === "cover" && !explicitCrop) {
      // Keep the window inside the footage: a window larger than the footage cannot move.
      const fitted = fittedSize(fitMode, size, canvas);
      const halfX = canvas.width / (2 * fitted.width * scale);
      const halfY = canvas.height / (2 * fitted.height * scale);
      const cx = halfX >= 0.5 ? 0.5 : clamp(center.x, halfX, 1 - halfX);
      const cy = halfY >= 0.5 ? 0.5 : clamp(center.y, halfY, 1 - halfY);
      if (Math.abs(cx - center.x) > 1e-4 || Math.abs(cy - center.y) > 1e-4) notes.push(`center was moved to ${round(cx, 3)}, ${round(cy, 3)} to keep the picture inside the footage.`);
      center = { x: cx, y: cy };
    }
    const offset = offsetFor(center, regionFull, fitMode, scale, size, canvas);
    position = { x: round(offset.x, 3), y: round(offset.y, 3) };
  } else if (request.position !== undefined) {
    position = { x: round((request.position.x - 0.5) * canvas.width, 3), y: round((request.position.y - 0.5) * canvas.height, 3) };
  }
  // A crop or fit alone leaves scale and position as they are: the new picture is centred where the old one was.

  next.scale = { x: round(scale, 5), y: round(scale, 5) };
  next.position = position;
  if (request.rotation !== undefined) next.rotation = request.rotation;
  if (request.opacity !== undefined) next.opacity = request.opacity;
  if (request.fit === "none") notes.push("fit none: the fit of the clip was left as it is.");
  return { transform: next, notes };
}

/** Plain words for what a transform shows. */
export function describeLook(transform: TransformLike, source: Size | null, canvas: Size): string {
  const pct = (value: number) => `${round(value * 100, 1)}%`;
  const parts = [`scale ${round(transform.scale.x, 3)}`, `rotation ${round(transform.rotation, 2)}°`, `opacity ${round(transform.opacity, 3)}`];
  if (!source) return parts.join(", ");
  const look = lookOf(transform, source, canvas);
  const fit = transform.fitMode === "cover" ? "fill" : transform.fitMode === "stretch" ? "stretch" : "fit";
  const w = look.window;
  return `${fit}, drawn ${Math.round(look.drawn.width)}×${Math.round(look.drawn.height)} on a ${canvas.width}×${canvas.height} canvas (${look.coversCanvas ? "covers the canvas" : "does not cover the whole canvas"}), showing x ${pct(w.x)}–${pct(w.x + w.width)} and y ${pct(w.y)}–${pct(w.y + w.height)} of the source, ${parts.join(", ")}, centre ${round(0.5 + transform.position.x / canvas.width, 3)}, ${round(0.5 + transform.position.y / canvas.height, 3)} of the canvas`;
}

// ---------------------------------------------------------------------------------------------------------------
// Keyframes

export type PictureProperty = "zoom" | "center" | "position" | "scale" | "rotation" | "opacity";
export type Easing = "linear" | "ease" | "hold";
export interface KeyPoint {
  time: number;
  value: unknown;
}
export interface KeyframeRecord {
  id: string;
  time: number;
  property: string;
  value: unknown;
  easing: string;
}

/** The editor's name for each easing. "ease" is its ease-in-out, which starts and ends gently. */
export const EASING_OF: Record<Easing, string> = { linear: "linear", ease: "ease-in-out", hold: "hold" };

const OWNED: Record<PictureProperty, string[]> = {
  opacity: ["opacity"],
  rotation: ["rotation"],
  position: ["position.x", "position.y"],
  scale: ["scale.x", "scale.y"],
  zoom: ["scale.x", "scale.y"],
  center: ["position.x", "position.y"],
};

function interpolate(series: Array<{ time: number; value: number }>, time: number): number {
  if (!series.length) return 0;
  if (time <= series[0].time) return series[0].value;
  const last = series[series.length - 1];
  if (time >= last.time) return last.value;
  for (let i = 0; i < series.length - 1; i += 1) {
    const a = series[i];
    const b = series[i + 1];
    if (time >= a.time && time <= b.time) return b.time === a.time ? b.value : a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time);
  }
  return last.value;
}

const lane = (keyframes: readonly KeyframeRecord[], property: string) => keyframes.filter((key) => key.property === property && finite(key.value)).map((key) => ({ time: key.time, value: key.value as number })).sort((a, b) => a.time - b.time);

export interface KeyframeContext {
  current: TransformLike;
  keyframes: readonly KeyframeRecord[];
  duration: number;
  source: Size | null;
  canvas: Size;
  newId: () => string;
}

export type KeyframePlan = { keyframes: KeyframeRecord[]; notes: string[]; summary: string } | { error: string };

/**
 * The clip's whole keyframe list after the request. The property's earlier keyframes are replaced; the others stay.
 * zoom and center share scale and position, so changing one rebuilds both from the other's current keyframes.
 */
export function planKeyframes(property: PictureProperty, points: ReadonlyArray<KeyPoint>, easing: Easing, context: KeyframeContext): KeyframePlan {
  const { current, duration, canvas, source } = context;
  if (!points.length) return { error: "Pass at least one point: {time, value}." };
  const notes: string[] = [];
  const sorted = [...points].sort((a, b) => a.time - b.time);
  for (const point of sorted) {
    if (!finite(point.time) || point.time < 0) return { error: "Each point's time is seconds from the clip's start, 0 or more." };
    if (point.time > duration + 1e-6) return { error: `A point at ${round(point.time, 3)}s is past the end of the clip (${round(duration, 3)}s long). Times are seconds from the clip's start.` };
  }
  for (let i = 1; i < sorted.length; i += 1) if (Math.abs(sorted[i].time - sorted[i - 1].time) < 1e-6) return { error: `Two points share the time ${round(sorted[i].time, 3)}s. Give each its own time.` };
  const easingName = EASING_OF[easing];
  const make = (time: number, key: string, value: unknown): KeyframeRecord => ({ id: context.newId(), time: round(time, 6), property: key, value, easing: easingName });
  const kept = (owned: string[]) => context.keyframes.filter((key) => !owned.includes(key.property));
  const needNumbers = () => sorted.every((point) => finite(point.value));
  const needPoints = () => sorted.every((point) => isPoint(point.value));

  if (property === "opacity") {
    if (!needNumbers() || sorted.some((point) => (point.value as number) < 0 || (point.value as number) > 1)) return { error: "opacity values are numbers from 0 to 1." };
    return { keyframes: [...kept(OWNED.opacity), ...sorted.map((point) => make(point.time, "opacity", point.value))], notes, summary: `opacity ${describePoints(sorted)}` };
  }
  if (property === "rotation") {
    if (!needNumbers()) return { error: "rotation values are numbers of degrees." };
    return { keyframes: [...kept(OWNED.rotation), ...sorted.map((point) => make(point.time, "rotation", point.value))], notes, summary: `rotation ${describePoints(sorted)}` };
  }
  if (property === "scale") {
    if (!needNumbers() || sorted.some((point) => (point.value as number) <= 0)) return { error: "scale values are numbers above 0 (1 is the fitted size)." };
    const keys = sorted.flatMap((point) => [make(point.time, "scale.x", point.value), make(point.time, "scale.y", point.value)]);
    return { keyframes: [...kept(OWNED.scale), ...keys], notes, summary: `scale ${describePoints(sorted)}` };
  }
  if (property === "position") {
    if (!needPoints()) return { error: "position values are {x, y}, each as a share of the canvas (0 to 1)." };
    const keys = sorted.flatMap((point) => {
      const value = point.value as Point;
      return [make(point.time, "position.x", round((value.x - 0.5) * canvas.width, 3)), make(point.time, "position.y", round((value.y - 0.5) * canvas.height, 3))];
    });
    return { keyframes: [...kept(OWNED.position), ...keys], notes, summary: `position ${sorted.length} points` };
  }

  // zoom and center
  if (!source || !(source.width > 0) || !(source.height > 0)) return { error: "The size of that footage is not known yet, so zoom and center cannot be worked out." };
  if (property === "zoom") {
    if (!needNumbers() || sorted.some((point) => (point.value as number) <= 0.05 || (point.value as number) > 20)) return { error: "zoom values are numbers from 0.05 to 20 (1 is the fitted size)." };
  } else if (!needPoints() || sorted.some((point) => { const v = point.value as Point; return v.x < 0 || v.x > 1 || v.y < 0 || v.y > 1; })) return { error: "center values are {x, y}, each 0 to 1 of the source." };

  const region = regionOf(current);
  const fitted = fittedSize(current.fitMode, { width: source.width * region.width, height: source.height * region.height }, canvas);
  const toSource = (u: number, v: number): Point => ({ x: region.x + region.width * u, y: region.y + region.height * v });
  const fromOffset = (offset: Point, zoom: number): Point => toSource(0.5 - offset.x / (fitted.width * zoom), 0.5 - offset.y / (fitted.height * zoom));

  // Today's zoom and centre as series.
  const scaleSeries = lane(context.keyframes, "scale.x");
  const zoomSeries = scaleSeries.length ? scaleSeries : [{ time: 0, value: current.scale.x }];
  const xs = lane(context.keyframes, "position.x");
  const ys = lane(context.keyframes, "position.y");
  const moves = xs.length > 0 || ys.length > 0;
  const times = [...new Set([...xs, ...ys].map((entry) => round(entry.time, 6)))].sort((a, b) => a - b);
  const centerSeries: Array<{ time: number; x: number; y: number }> = moves
    ? times.map((time) => {
        const zoom = interpolate(zoomSeries, time);
        const point = fromOffset({ x: xs.length ? interpolate(xs, time) : current.position.x, y: ys.length ? interpolate(ys, time) : current.position.y }, zoom);
        return { time, x: point.x, y: point.y };
      })
    : [{ time: 0, ...fromOffset(current.position, current.scale.x) }];

  let zoomNow = zoomSeries.map((entry) => ({ ...entry }));
  let centerNow = centerSeries.map((entry) => ({ ...entry }));
  if (property === "zoom") zoomNow = sorted.map((point) => ({ time: point.time, value: point.value as number }));
  else centerNow = sorted.map((point) => ({ time: point.time, x: (point.value as Point).x, y: (point.value as Point).y }));

  const allTimes = [...new Set([...zoomNow.map((entry) => round(entry.time, 6)), ...centerNow.map((entry) => round(entry.time, 6))])].sort((a, b) => a - b);
  const cx = centerNow.map((entry) => ({ time: entry.time, value: entry.x }));
  const cy = centerNow.map((entry) => ({ time: entry.time, value: entry.y }));
  const keys: KeyframeRecord[] = [];
  let anyOffset = moves || property === "center";
  const planned = allTimes.map((time) => {
    const zoom = interpolate(zoomNow, time);
    const point = { x: interpolate(cx, time), y: interpolate(cy, time) };
    const offset = offsetFor(point, region, current.fitMode, zoom, source, canvas);
    if (Math.abs(offset.x) > 0.01 || Math.abs(offset.y) > 0.01) anyOffset = true;
    return { time, zoom, offset };
  });
  for (const step of planned) {
    keys.push(make(step.time, "scale.x", round(step.zoom, 5)), make(step.time, "scale.y", round(step.zoom, 5)));
    if (anyOffset) keys.push(make(step.time, "position.x", round(step.offset.x, 3)), make(step.time, "position.y", round(step.offset.y, 3)));
  }
  if (property === "zoom" && moves) notes.push("The centre stays where it was while the zoom changes.");
  if (property === "center" && scaleSeries.length) notes.push("The zoom keyframes stay as they were.");
  const owned = anyOffset ? [...OWNED.zoom, ...OWNED.center] : OWNED.zoom;
  return { keyframes: [...kept(owned), ...keys], notes, summary: `${property} ${describePoints(sorted)}` };
}

function describePoints(points: ReadonlyArray<KeyPoint>): string {
  const show = (value: unknown) => (finite(value) ? String(round(value, 4)) : isPoint(value) ? `${round(value.x, 3)},${round(value.y, 3)}` : String(value));
  return points.map((point) => `${round(point.time, 3)}s ${show(point.value)}`).join(" → ");
}

/** Volume keyframes in dB, as the clip's volume lane (gain 0..4, times in seconds from the clip's start). */
export function volumeLane(points: ReadonlyArray<{ time: number; value: number }>, easing: Easing, easeFrames: number | undefined, fps: number, duration: number): { points: Array<{ time: number; value: number }>; notes: string[] } | { error: string } {
  if (!points.length) return { error: "Pass at least one point: {time, value in dB}." };
  const sorted = [...points].sort((a, b) => a.time - b.time);
  const notes: string[] = [];
  for (const point of sorted) {
    if (!finite(point.time) || point.time < 0 || point.time > duration + 1e-6) return { error: `A point at ${round(point.time, 3)}s is outside the clip (0 to ${round(duration, 3)}s from its start).` };
    if (!finite(point.value) || point.value > 12 || point.value < -80) return { error: "volume values are dB from -80 to +12 (0 is the clip's own level; the lane tops out at +12 dB)." };
  }
  for (let i = 1; i < sorted.length; i += 1) if (Math.abs(sorted[i].time - sorted[i - 1].time) < 1e-6) return { error: `Two points share the time ${round(sorted[i].time, 3)}s.` };
  if (easeFrames !== undefined && (!Number.isFinite(easeFrames) || easeFrames < 0 || easeFrames > 600)) return { error: "easeFrames is a number of frames from 0 to 600." };
  const gain = (db: number) => round(Math.min(4, 10 ** (db / 20)), 5);
  const out: Array<{ time: number; value: number }> = [];
  const ramp = easing === "hold" ? 0.001 : easeFrames && easeFrames > 0 ? easeFrames / fps : 0;
  for (let i = 0; i < sorted.length; i += 1) {
    const point = sorted[i];
    const previous = sorted[i - 1];
    // A level that changes holds until `ramp` before the new point, then moves to it.
    if (previous && ramp > 0 && Math.abs(previous.value - point.value) > 1e-9) {
      const holdUntil = Math.max(previous.time, point.time - ramp);
      if (holdUntil > previous.time + 1e-6) out.push({ time: round(holdUntil, 6), value: gain(previous.value) });
    }
    out.push({ time: round(point.time, 6), value: gain(point.value) });
  }
  if (easing === "ease") notes.push("ease is drawn as a straight ramp: the clip's volume lane has no curved segments.");
  return { points: out, notes };
}

// ---------------------------------------------------------------------------------------------------------------
// Text

/** Round a time in seconds to a whole frame. */
export function toFrame(seconds: number, fps: number): { frame: number; seconds: number } {
  const frame = Math.round(seconds * fps + 1e-9);
  return { frame, seconds: frame / fps };
}

export interface FrameSpan {
  start: number;
  duration: number;
  startFrame: number;
  endFrame: number;
  changed: boolean;
}

/** A start and an end on exact frames, at least one frame long. */
export function frameSpan(start: number, end: number, fps: number): FrameSpan | { error: string } {
  if (!finite(start) || !finite(end) || start < 0) return { error: "start and end are timeline seconds, start 0 or more." };
  if (end <= start) return { error: "end must be after start." };
  const a = toFrame(start, fps);
  let b = toFrame(end, fps);
  if (b.frame <= a.frame) b = { frame: a.frame + 1, seconds: (a.frame + 1) / fps };
  return {
    start: a.seconds,
    duration: (b.frame - a.frame) / fps,
    startFrame: a.frame,
    endFrame: b.frame,
    changed: Math.abs(a.seconds - start) > 1e-6 || Math.abs(b.seconds - end) > 1e-6,
  };
}

/** "#F4DE43" or "#fff" (and an opacity) as rgba(), the way the text renderer wants it. */
export function colorWithOpacity(color: string | undefined, opacity: number): string | { error: string } {
  const value = (color ?? "#000000").trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (!hex) {
    if (/^rgba?\(/i.test(value) || /^[a-z]+$/i.test(value)) return value;
    return { error: `${value} is not a colour. Use a hex colour such as #F4DE43.` };
  }
  const full = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${round(clamp(opacity, 0, 1), 3)})`;
}

export function hexOk(value: unknown): value is string {
  return typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

/** The font size (px at the canvas size) at which the widest line is `share` of the canvas width wide. */
export function sizeForWidthShare(text: string, share: number, canvasWidth: number, measureAt100: (line: string) => number): number {
  const widest = Math.max(...text.split("\n").map((line) => measureAt100(line)), 1);
  return Math.max(6, Math.round((share * canvasWidth) / (widest / 100)));
}

export interface FontChoice {
  family: string;
  /** What happened, in a sentence, or "" when the font asked for was used. */
  note: string;
}

const SERIF_HINT = /(serif(?!.*sans)|garamond|georgia|times|didot|bodoni|playfair|lora|merriweather|baskerville|cormorant|caslon|palatino|minion|cambria|fraunces|abril|dm serif|zilla|slab|cinzel|book)/i;

/**
 * The first font that is available: the one asked for, then the fallbacks in order, then a serif or a sans like it.
 * `has` says whether a family can be drawn (loaded, installed or built in).
 */
export function chooseFont(requested: string, fallbacks: readonly string[], has: (family: string) => boolean, defaultFamily: string): FontChoice {
  const name = requested.trim();
  if (!name) return { family: defaultFamily, note: "" };
  if (has(name)) return { family: name, note: "" };
  for (const next of fallbacks) {
    const family = next.trim();
    if (family && has(family)) return { family, note: `${name} is not installed, so the fallback ${family} was used.` };
  }
  const generic = SERIF_HINT.test(name) ? "serif" : "sans-serif";
  return { family: generic, note: `${name}${fallbacks.length ? ` and its fallbacks (${fallbacks.join(", ")}) are` : " is"} not installed, so the system ${generic === "serif" ? "serif" : "sans"} font was used, the closest in style.` };
}
