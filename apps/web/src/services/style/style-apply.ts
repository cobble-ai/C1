/** Turning a style's values into what the timeline needs: a caption look, and the pauses to cut. Pure, so it can be tested. */
import type { SubtitleStyle } from "@openreel/core";
import type { StyleValues, TimedWord } from "./style-profile";

const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

/** The size in pixels of a caption that is `percent` of the picture height. Never smaller than the smallest the editor allows. */
export function captionPixels(percent: number, frameHeight: number): number {
  return Math.max(12, Math.round((percent / 100) * frameHeight));
}

/**
 * The look of a caption from a style. Only the look changes: the font family and anything the style does not speak
 * about stay as they were on `base`.
 */
export function captionLook(values: StyleValues, frameHeight: number, base: SubtitleStyle): SubtitleStyle {
  const fontSize = captionPixels(values.captionSize, frameHeight);
  const {
    strokeColor: _strokeColor, strokeWidth: _strokeWidth, shadowColor: _shadowColor, shadowBlur: _shadowBlur,
    shadowOffsetX: _shadowOffsetX, shadowOffsetY: _shadowOffsetY, boxPaddingX: _boxPaddingX, boxPaddingY: _boxPaddingY, boxRadius: _boxRadius,
    ...kept
  } = base;
  const edge = values.captionEdge === "shadow"
    ? { backgroundColor: "transparent", shadowColor: "rgba(0, 0, 0, 0.6)", shadowBlur: Math.round(fontSize * 0.15), shadowOffsetX: 0, shadowOffsetY: Math.max(1, Math.round(fontSize * 0.04)) }
    : values.captionEdge === "outline"
      ? { backgroundColor: "transparent", strokeColor: "#000000", strokeWidth: Math.max(2, Math.round(fontSize * 0.08)) }
      : { backgroundColor: "rgba(0, 0, 0, 0.7)", boxPaddingX: Math.round(fontSize * 0.4), boxPaddingY: Math.round(fontSize * 0.15), boxRadius: Math.round(fontSize * 0.2) };
  return {
    ...kept,
    fontWeight: values.captionWeight === "bold" ? "bold" : "normal",
    fontSize,
    color: values.captionColor,
    position: values.captionPosition,
    ...edge,
  };
}

/**
 * The parts of the timeline to cut so no pause is longer than `pause`: each long gap between two words loses its
 * middle and keeps half the pause on either side, so a breath stays at both ends. Pauses already short enough are
 * left alone, and pauses are never made longer.
 */
export function pauseCuts(words: readonly TimedWord[], pause: number): Array<{ start: number; end: number }> {
  const sorted = [...words].filter((word) => word.end > word.start).sort((a, b) => a.start - b.start);
  const cuts: Array<{ start: number; end: number }> = [];
  let reach = sorted[0]?.end ?? 0;
  for (let index = 1; index < sorted.length; index += 1) {
    const gap = sorted[index].start - reach;
    if (gap > pause + 0.02) cuts.push({ start: round(reach + pause / 2), end: round(sorted[index].start - pause / 2) });
    reach = Math.max(reach, sorted[index].end);
  }
  return cuts;
}
