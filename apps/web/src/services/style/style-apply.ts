/** Turning a style's values into what the timeline needs: a caption look, and the pauses to cut. Pure, so it can be tested. */
import { PHONE_SAFE, SUBTITLE_STYLE_PRESETS, TASTE_FACE, type SubtitleStyle } from "@openreel/core";
import type { StyleValues } from "./style-profile";


/** The captions Cobble makes from nothing: its own quiet face, and the look a style gives them. */
export const CAPTION_BASE: SubtitleStyle = { ...SUBTITLE_STYLE_PRESETS.default, fontFamily: TASTE_FACE };

/** The size in pixels of a caption that is `percent` of the picture height. Never smaller than the smallest the editor allows. */
export function captionPixels(percent: number, frameHeight: number): number {
  return Math.max(12, Math.round((percent / 100) * frameHeight));
}

/**
 * The look of a caption from a style. Only the look changes: the font family and anything the style does not speak
 * about stay as they were on `base`.
 */
export function captionLook(values: StyleValues, frameHeight: number, base: SubtitleStyle, tall = false): SubtitleStyle {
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
    // A phone puts its own buttons and words over the bottom of a tall video.
    ...(tall && values.captionPosition === "bottom" ? { safeMargin: Math.max(kept.safeMargin ?? 0, 1 - PHONE_SAFE.tall.bottom + 0.02) } : {}),
    ...edge,
  };
}

/** The pauses to cut: the same rule as the cut builder's, kept in core (video-plan/plan-build-speech.ts). */
export { pauseCuts } from "@openreel/core";
