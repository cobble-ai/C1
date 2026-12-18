import { PRO_EFFECT_TYPES } from "@openreel/core";

/** The effects the editor offers a clip, by the name apply_effect takes: its basic ones, then its pro ones. */
const BASIC_EFFECTS = [
  "brightness", "contrast", "saturation", "hue", "grayscale", "sepia", "invert", "tonal", "temperature", "tint",
  "blur", "motion-blur", "radial-blur", "sharpen", "vignette", "grain", "shadow", "glow", "chromatic-aberration", "chromaKey",
];

export const EFFECT_NAMES: readonly string[] = [...BASIC_EFFECTS, ...(PRO_EFFECT_TYPES as readonly string[])];
