/**
 * The pure parts of the colour, looking and audio tools: how a request in plain units becomes the editor's own
 * grading values, what the numbers of a picture are, and which beats count as strong. Nothing here touches the
 * editor, so every line can be tested alone.
 */
import {
  buildHueCurveLut,
  createDefaultHueCurves,
  DEFAULT_COLOR_WHEELS,
  DEFAULT_TONE,
  hslToRgb,
  sampleHueCurveLut,
  type ClipColorGrading,
  type CurvePoint,
} from "@openreel/core";

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places + 0;

/** The editor's white balance runs -100 to 100. Its own presets (Tungsten -40, Shade +30) sit about 60 K per step. */
export const KELVIN_PER_STEP = 60;
/** Tone sliders are -1 to 1. Exposure is +/-2 stops at the ends, contrast a gain of 2^(+/-1.5) about mid grey. */
export const EXPOSURE_STOPS = 2;
export const CONTRAST_STOPS = 1.5;
/** The widest a colour tint reaches: a wheel offset of this much at amount 1. */
export const TINT_REACH = 0.4;

export interface HueSaturationEntry { hue: number; satScale: number; width?: number }
export interface Tint { hue: number; amount: number }

export interface ColorRequest {
  temperature?: number;
  tint?: number;
  exposure?: number;
  contrast?: number;
  highlights?: number;
  shadows?: number;
  whites?: number;
  blacks?: number;
  saturation?: number;
  hueSaturation?: HueSaturationEntry[];
  shadowsTint?: Tint;
  highlightsTint?: Tint;
  reset?: boolean;
}

/** Kelvin-like shift (+300 warmer) on the editor's white-balance scale. */
export function temperatureToEditor(kelvinShift: number): number {
  return round(clamp(kelvinShift / KELVIN_PER_STEP, -100, 100), 2);
}

export function exposureToTone(stops: number): number {
  return round(clamp(stops / EXPOSURE_STOPS, -1, 1));
}

/** Contrast as a multiplier (1 = none, 1.2 = a fifth more spread) on the editor's -1 to 1 slider. */
export function contrastToTone(multiplier: number): number {
  if (!(multiplier > 0)) return -1;
  return round(clamp(Math.log2(multiplier) / CONTRAST_STOPS, -1, 1));
}

/** The reverse, for reading a grade back in the words it was asked in. */
export function toneToContrast(tone: number): number {
  return round(2 ** (tone * CONTRAST_STOPS), 2);
}

/** The offset one tint adds to the red, green and blue of a tone range: the hue's colour with its brightness taken out. */
export function tintToWheel(tint: Tint): { r: number; g: number; b: number } {
  const amount = clamp(tint.amount, 0, 1);
  const [r, g, b] = hslToRgb((((tint.hue % 360) + 360) % 360) / 360, 1, 0.5);
  const mean = (r + g + b) / 3;
  const scale = amount * TINT_REACH;
  return { r: round((r - mean) * scale), g: round((g - mean) * scale), b: round((b - mean) * scale) };
}

/** Distance between two hues on the wheel, in turns (0 to 0.5). */
function turns(a: number, b: number): number {
  const d = Math.abs(a - b) % 1;
  return d > 0.5 ? 1 - d : d;
}

/**
 * A Hue vs Sat curve for the requested hue ranges. The editor's curve is 0.5 for no change, 1 for twice the
 * saturation, 0 for none. Each range is a raised-cosine bump `width` degrees either side of its hue; ranges that
 * overlap add. Returns a flat curve when nothing changes.
 */
export function hueSaturationCurve(entries: readonly HueSaturationEntry[]): CurvePoint[] {
  const active = entries.filter((entry) => Math.abs(clamp(entry.satScale, 0, 2) - 1) > 1e-6);
  if (!active.length) return [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }];
  const bumps = active.map((entry) => ({
    center: (((entry.hue % 360) + 360) % 360) / 360,
    half: clamp(entry.width ?? 30, 1, 180) / 360,
    deviation: clamp(entry.satScale, 0, 2) / 2 - 0.5,
  }));
  const xs = new Set<number>();
  for (const bump of bumps) {
    for (const k of [-2, -1, 0, 1, 2]) xs.add(round((((bump.center + (k * bump.half) / 2) % 1) + 1) % 1, 5));
  }
  const ordered = [...xs].sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 2e-4);
  return ordered.map((x) => {
    let y = 0.5;
    for (const bump of bumps) {
      const d = turns(x, bump.center);
      if (d < bump.half) y += bump.deviation * 0.5 * (1 + Math.cos((Math.PI * d) / bump.half));
    }
    return { x, y: round(clamp(y, 0, 1), 4) };
  });
}

/** What a Hue vs Sat curve does at a hue, read back as a saturation scale (0 to 2). */
export function saturationScaleAt(curve: readonly CurvePoint[], hue: number): number {
  return round(2 * sampleHueCurveLut(buildHueCurveLut([...curve], true), (((hue % 360) + 360) % 360) / 360, true), 2);
}

export interface GradeResult { grading: ClipColorGrading; notes: string[] }

/**
 * The clip's grade after the request: every field the request leaves out keeps its value. Grade only: no LUT is
 * added or removed, except that `reset` clears the whole grade first.
 */
export function gradeFrom(existing: ClipColorGrading | undefined, request: ColorRequest): GradeResult {
  const notes: string[] = [];
  const hadGrade = !!existing && Object.keys(existing).length > 0;
  const base: ClipColorGrading = request.reset ? {} : structuredClone(existing ?? {});
  const fresh = Object.keys(base).length === 0;

  if (request.temperature !== undefined) base.temperature = temperatureToEditor(request.temperature);
  if (request.tint !== undefined) base.tint = round(clamp(request.tint, -100, 100), 2);

  const toneKeys = ["exposure", "contrast", "highlights", "shadows", "whites", "blacks"] as const;
  if (toneKeys.some((key) => request[key] !== undefined)) {
    const tone = { ...DEFAULT_TONE, ...base.tone };
    if (request.exposure !== undefined) tone.exposure = exposureToTone(request.exposure);
    if (request.contrast !== undefined) {
      tone.contrast = contrastToTone(request.contrast);
      if (request.contrast < 0.35 || request.contrast > 2.83) notes.push("Contrast was held to 0.35 to 2.83, the most the editor's slider reaches.");
    }
    for (const key of ["highlights", "shadows", "whites", "blacks"] as const) {
      if (request[key] !== undefined) tone[key] = round(clamp(request[key] as number, -1, 1));
    }
    base.tone = tone;
  }
  if (request.exposure !== undefined && Math.abs(request.exposure) > EXPOSURE_STOPS) notes.push("Exposure was held to plus or minus 2 stops, the most the editor's slider reaches.");

  if (request.shadowsTint || request.highlightsTint) {
    const wheels = structuredClone(base.colorWheels ?? DEFAULT_COLOR_WHEELS);
    if (request.shadowsTint) wheels.shadows = tintToWheel(request.shadowsTint);
    if (request.highlightsTint) wheels.highlights = tintToWheel(request.highlightsTint);
    base.colorWheels = wheels;
  }

  const wantsCurves = request.saturation !== undefined || request.hueSaturation !== undefined;
  if (wantsCurves) {
    const curves = structuredClone(base.hueCurves ?? createDefaultHueCurves());
    if (request.saturation !== undefined) {
      const y = round(clamp(request.saturation, 0, 2) / 2, 4);
      curves.lumaVsSat = [{ x: 0, y }, { x: 1, y }];
      if (request.saturation > 2) notes.push("Saturation was held to 2, the most the editor's curve reaches.");
    }
    if (request.hueSaturation !== undefined) curves.hueVsSat = hueSaturationCurve(request.hueSaturation);
    base.hueCurves = curves;
  }

  // Hue-keyed curves only draw on the Premiere-order pipeline, which is also what a clip's first grade gets in the editor.
  if (base.pipelineVersion === undefined && fresh === true && Object.keys(base).length > 0) base.pipelineVersion = 2;
  if (wantsCurves && base.pipelineVersion !== 2) {
    base.pipelineVersion = 2;
    if (hadGrade && !request.reset) notes.push("This clip's earlier grade was in the classic order; it now uses the Premiere-order pipeline, which the saturation curves need, so its look may shift a little.");
  }
  return { grading: base, notes };
}

/** What a stored grade says, in the words the request used. */
export function describeGrade(grading: ClipColorGrading | undefined): string {
  if (!grading || !Object.keys(grading).length) return "no grade";
  const parts: string[] = [];
  if (grading.temperature) parts.push(`temperature ${grading.temperature} (about ${Math.round(grading.temperature * KELVIN_PER_STEP)} K shift)`);
  if (grading.tint) parts.push(`tint ${grading.tint}`);
  const tone = grading.tone;
  if (tone) {
    if (tone.exposure) parts.push(`exposure ${round(tone.exposure * EXPOSURE_STOPS, 2)} stops`);
    if (tone.contrast) parts.push(`contrast ${toneToContrast(tone.contrast)}`);
    for (const key of ["highlights", "shadows", "whites", "blacks"] as const) if (tone[key]) parts.push(`${key} ${tone[key]}`);
  }
  const lumaVsSat = grading.hueCurves?.lumaVsSat;
  if (lumaVsSat?.length && Math.abs(lumaVsSat[0].y - 0.5) > 1e-6) parts.push(`saturation ${round(lumaVsSat[0].y * 2, 2)}`);
  const hueVsSat = grading.hueCurves?.hueVsSat;
  if (hueVsSat?.some((point) => Math.abs(point.y - 0.5) > 1e-6)) parts.push("hue ranges adjusted");
  const wheels = grading.colorWheels;
  if (wheels && (Math.abs(wheels.shadows.r) + Math.abs(wheels.shadows.g) + Math.abs(wheels.shadows.b) > 1e-6)) parts.push("shadows tinted");
  if (wheels && (Math.abs(wheels.highlights.r) + Math.abs(wheels.highlights.g) + Math.abs(wheels.highlights.b) > 1e-6)) parts.push("highlights tinted");
  if (grading.lut) parts.push("a LUT (left as it was)");
  return parts.length ? parts.join(", ") : "no change from neutral";
}

// ---- looking at a picture -----------------------------------------------------------------------------------------

export interface PictureStats {
  pixels: number;
  /** Rec. 709 luma of the encoded values, 0 to 100. */
  meanLuma: number;
  /** 1st and 99th percentile of luma, 0 to 100: where the blacks and whites sit. */
  blackLevel: number;
  whiteLevel: number;
  meanRgb: { r: number; g: number; b: number };
  /** Mean HSV saturation, 0 to 100. */
  saturation: number;
  skin: { share: number; hue: number; saturation: number } | null;
  /** Share of pixels with a channel at 254 or more (highlights) and with every channel at 3 or less (blacks), in percent. */
  clippedHighlights: number;
  crushedBlacks: number;
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return [h, max === 0 ? 0 : d / max, max / 255];
}

/** Skin lives between orange-red and yellow, moderately saturated, and not dark. */
export const SKIN = { hueFrom: 5, hueTo: 50, satFrom: 0.15, satTo: 0.75, valueFrom: 0.2 };

export function pictureStats(rgba: ArrayLike<number>, width: number, height: number): PictureStats {
  const total = width * height;
  const histogram = new Uint32Array(256);
  let sumLuma = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumSat = 0;
  let skinCount = 0;
  let skinSat = 0;
  let skinSin = 0;
  let skinCos = 0;
  let hot = 0;
  let crushed = 0;
  for (let i = 0; i < total; i += 1) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    histogram[Math.min(255, Math.round(luma))] += 1;
    sumLuma += luma;
    sumR += r;
    sumG += g;
    sumB += b;
    const [h, s, v] = rgbToHsv(r, g, b);
    sumSat += s;
    if (h >= SKIN.hueFrom && h <= SKIN.hueTo && s >= SKIN.satFrom && s <= SKIN.satTo && v >= SKIN.valueFrom) {
      skinCount += 1;
      skinSat += s;
      skinSin += Math.sin((h * Math.PI) / 180);
      skinCos += Math.cos((h * Math.PI) / 180);
    }
    if (Math.max(r, g, b) >= 254) hot += 1;
    if (Math.max(r, g, b) <= 3) crushed += 1;
  }
  const percentile = (share: number) => {
    const target = share * total;
    let seen = 0;
    for (let level = 0; level < 256; level += 1) {
      seen += histogram[level];
      if (seen >= target) return level;
    }
    return 255;
  };
  const pct = (value: number) => round((value / 255) * 100, 1);
  const skinHue = skinCount ? (((Math.atan2(skinSin, skinCos) * 180) / Math.PI) + 360) % 360 : 0;
  return {
    pixels: total,
    meanLuma: pct(sumLuma / Math.max(1, total)),
    blackLevel: pct(percentile(0.01)),
    whiteLevel: pct(percentile(0.99)),
    meanRgb: { r: round(sumR / Math.max(1, total), 1), g: round(sumG / Math.max(1, total), 1), b: round(sumB / Math.max(1, total), 1) },
    saturation: round((sumSat / Math.max(1, total)) * 100, 1),
    skin: skinCount >= Math.max(20, total * 0.002) ? { share: round((skinCount / total) * 100, 1), hue: round(skinHue, 1), saturation: round((skinSat / skinCount) * 100, 1) } : null,
    clippedHighlights: round((hot / Math.max(1, total)) * 100, 2),
    crushedBlacks: round((crushed / Math.max(1, total)) * 100, 2),
  };
}

export function describePicture(stats: PictureStats): string {
  return [
    `Luma: mean ${stats.meanLuma}%, black level (1st percentile) ${stats.blackLevel}%, white level (99th percentile) ${stats.whiteLevel}%.`,
    `Mean RGB: ${stats.meanRgb.r}, ${stats.meanRgb.g}, ${stats.meanRgb.b} (of 255). Mean saturation ${stats.saturation}%.`,
    stats.skin
      ? `Skin tones (hue ${SKIN.hueFrom} to ${SKIN.hueTo} degrees): ${stats.skin.share}% of the picture, mean hue ${stats.skin.hue} degrees, mean saturation ${stats.skin.saturation}%.`
      : "Skin tones: none found in the region (too few pixels in the skin hue range).",
    `Clipped: ${stats.clippedHighlights}% of pixels have a channel at 254 or more; ${stats.crushedBlacks}% are crushed to 3 or less on every channel.`,
  ].join("\n");
}

// ---- beats --------------------------------------------------------------------------------------------------------

export interface Hit { time: number; strength: number }

/** Peak level of the samples within `half` seconds of each onset, scaled so the loudest hit is 1. */
export function onsetStrengths(samples: Float32Array, sampleRate: number, onsets: readonly number[], half = 0.04): Hit[] {
  const peaks = onsets.map((time) => {
    const from = Math.max(0, Math.floor((time - half) * sampleRate));
    const to = Math.min(samples.length, Math.ceil((time + half) * sampleRate));
    let peak = 0;
    for (let i = from; i < to; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  });
  const loudest = Math.max(1e-9, ...peaks);
  return onsets.map((time, i) => ({ time, strength: round(peaks[i] / loudest, 3) }));
}

/** The strongest hits: those at or above `share` of the loudest, at most `limit`, in time order. */
export function strongestHits(hits: readonly Hit[], share = 0.7, limit = 24): Hit[] {
  const loud = hits.filter((hit) => hit.strength >= share);
  const kept = loud.length > limit ? [...loud].sort((a, b) => b.strength - a.strength).slice(0, limit) : loud;
  return kept.sort((a, b) => a.time - b.time);
}

/** Beat times cut to a window of the file. */
export function within<T extends { time: number }>(items: readonly T[], start: number, end: number): T[] {
  return items.filter((item) => item.time >= start - 1e-9 && item.time <= end + 1e-9);
}

// ---- loudness -----------------------------------------------------------------------------------------------------

/** Gain in dB to move a measured loudness to the target, and what the +12 dB clip-volume ceiling allows. */
export function gainToTarget(measuredLufs: number, targetLufs: number, currentVolume: number, ceiling = 4): { requestedDb: number; volume: number; appliedDb: number; clamped: boolean } {
  const requestedDb = targetLufs - measuredLufs;
  const wanted = currentVolume * 10 ** (requestedDb / 20);
  const volume = Math.min(ceiling, wanted);
  return { requestedDb: round(requestedDb, 2), volume: round(volume, 4), appliedDb: round(20 * Math.log10(volume / Math.max(1e-9, currentVolume)), 2), clamped: wanted > ceiling };
}

// ---- export -------------------------------------------------------------------------------------------------------

export interface ExportRequest { width?: number; height?: number; fps?: number; videoBitrateMbps?: number; audioBitrateKbps?: number; loudnessLufs?: number; peakDb?: number }

/** Why an export request cannot be done, or nothing when it can. */
export function exportProblem(request: ExportRequest): string | undefined {
  const { width, height, fps, videoBitrateMbps, audioBitrateKbps, loudnessLufs, peakDb } = request;
  if ((width === undefined) !== (height === undefined)) return "Pass width and height together.";
  for (const [name, value] of [["width", width], ["height", height]] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 16 || value > 8192)) return `${name} must be a whole number from 16 to 8192.`;
  }
  if (fps !== undefined && !(fps >= 1 && fps <= 120)) return "fps must be from 1 to 120.";
  if (videoBitrateMbps !== undefined && !(videoBitrateMbps > 0 && videoBitrateMbps <= 500)) return "videoBitrateMbps must be above 0 and at most 500.";
  if (audioBitrateKbps !== undefined && !(audioBitrateKbps >= 32 && audioBitrateKbps <= 640)) return "audioBitrateKbps must be from 32 to 640.";
  if (loudnessLufs !== undefined && !(loudnessLufs >= -40 && loudnessLufs <= -5)) return "loudnessLufs must be from -40 to -5.";
  if (peakDb !== undefined && !(peakDb >= -20 && peakDb <= 0)) return "peakDb must be from -20 to 0.";
  if (peakDb !== undefined && loudnessLufs === undefined) return "peakDb limits peaks while normalising, so pass loudnessLufs with it.";
  return undefined;
}
