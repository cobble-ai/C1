export type WhisperModelKey = "accurate" | "fast";

interface WhisperModelDefinition {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly downloadSize: string;
  readonly description: string;
}

export const WHISPER_MODELS: Record<WhisperModelKey, WhisperModelDefinition> = {
  accurate: {
    id: "onnx-community/whisper-large-v3-turbo_timestamped",
    label: "Accurate · Large V3 Turbo",
    shortLabel: "Large V3 Turbo",
    downloadSize: "About 1.6 GB (760 MB without 16-bit WebGPU)",
    description: "Best local accuracy; WebGPU recommended",
  },
  fast: {
    id: "onnx-community/whisper-tiny",
    label: "Fast · Whisper Tiny",
    shortLabel: "Whisper Tiny",
    downloadSize: "About 100 MB",
    description: "Fastest option for drafts and lower-memory devices",
  },
};

/**
 * Weight formats on WebGPU. The 4-bit encoder takes several times longer per 30 s window than the 16-bit one, so a GPU
 * with 16-bit shaders gets the larger encoder.
 */
export function webgpuWhisperDtype(shaderF16: boolean): "q4" | { encoder_model: "fp16"; decoder_model_merged: "q4" } {
  return shaderF16 ? { encoder_model: "fp16", decoder_model_merged: "q4" } : "q4";
}

export const DEFAULT_WHISPER_MODEL: WhisperModelKey = "accurate";

export function isWhisperModelKey(value: unknown): value is WhisperModelKey {
  return value === "accurate" || value === "fast";
}
