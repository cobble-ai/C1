// The speech-model files the web editor fetches, mirrored from Hugging Face into our own R2 bucket.
// Same set as infra/cloudflare/whisper-tiny-r2.md: tokenizer and config files, and the ONNX weights the app asks for
// (apps/web/src/workers/whisper-worker.ts): q4 on WASM and WebGPU, plus the 16-bit encoder that WebGPU uses when the
// GPU has 16-bit shaders. Both models are Apache-2.0.

export const MODEL_SOURCE = "https://huggingface.co/";
export const REVISION = "main";
/** Keys in the bucket: models/<model id>/resolve/main/<file>, so VITE_COBBLE_MODEL_BASE is <public address>/models/. */
export const PREFIX = "models/";

const CONFIG = ["config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json"];

export const MODELS = [
  {
    id: "onnx-community/whisper-tiny",
    files: [...CONFIG, "onnx/encoder_model_q4.onnx", "onnx/decoder_model_merged_q4.onnx"],
  },
  {
    id: "onnx-community/whisper-large-v3-turbo_timestamped",
    files: [...CONFIG, "onnx/encoder_model_q4.onnx", "onnx/decoder_model_merged_q4.onnx", "onnx/encoder_model_fp16.onnx"],
  },
];

export function modelFiles() {
  return MODELS.flatMap((model) => model.files.map((file) => ({ model: model.id, file, path: `${model.id}/resolve/${REVISION}/${file}` })));
}

export function contentType(file) {
  return file.endsWith(".json") ? "application/json" : "application/octet-stream";
}

/** Model files never change under one revision path, so browsers and Cloudflare may keep them for a year. */
export const CACHE_CONTROL = "public, max-age=31536000, immutable";
