/// <reference lib="webworker" />

import { env, pipeline } from "@huggingface/transformers";
import {
  DEFAULT_WHISPER_MODEL,
  WHISPER_MODELS,
  isWhisperModelKey,
  webgpuWhisperDtype,
  type WhisperModelKey,
} from "./whisper-models";
import { ortWasmPathsFor, pickOnnxThreads } from "./whisper-threads";
import { transcribeSpans, type WhisperOutput } from "./whisper-spans";
import { MODEL_BASE, MODELS_NOT_SET_UP } from "./model-base";
import type { SpeechSpan } from "../utils/speech-spans";

env.allowLocalModels = false;
env.allowRemoteModels = MODEL_BASE !== "";
env.remoteHost = MODEL_BASE;
env.remotePathTemplate = "{model}/resolve/{revision}/";
env.useBrowserCache = true;
// transformers.js defaults to fetching the onnxruntime WASM from a CDN; use the one set the app ships instead (works offline).
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = ortWasmPathsFor(self.location.href, import.meta.env.DEV);

let threadsConfigured = false;
/**
 * Desktop-only multi-threaded ONNX wasm; the main thread tells us via `desktop`. The web count must be set too: left
 * alone, onnxruntime picks several threads on a cross-origin isolated page and creating the session never finishes.
 */
function configureThreads(desktop: boolean): void {
  if (threadsConfigured) return;
  threadsConfigured = true;
  const onnxWasm = env.backends.onnx.wasm;
  if (!onnxWasm) return;
  onnxWasm.numThreads = pickOnnxThreads(self.crossOriginIsolated, navigator.hardwareConcurrency, desktop);
  if (desktop && self.crossOriginIsolated) onnxWasm.proxy = false;
}

type WhisperPipeline = (
  audio: Float32Array,
  options: Record<string, unknown>,
) => Promise<WhisperOutput | WhisperOutput[]>;
const createPipeline = pipeline as unknown as (
  task: string,
  model: string,
  options: Record<string, unknown>,
) => Promise<WhisperPipeline>;
interface LoadedWhisperModel {
  readonly transcriber: WhisperPipeline;
  readonly backend: "webgpu" | "wasm";
}

const transcriberPromises = new Map<
  WhisperModelKey,
  Promise<LoadedWhisperModel>
>();

function post(requestId: string, payload: Record<string, unknown>): void {
  self.postMessage({ requestId, ...payload });
}

function progressCallback(requestId: string) {
  return (event: Record<string, unknown>) => {
    post(requestId, {
      type: "model-progress",
      status: event.status,
      file: event.file,
      progress: event.progress,
      loaded: event.loaded,
      total: event.total,
    });
  };
}

async function hasShaderF16(): Promise<boolean> {
  const gpu = (navigator as Navigator & {
    gpu?: { requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null> };
  }).gpu;
  try {
    return (await gpu?.requestAdapter())?.features.has("shader-f16") === true;
  } catch {
    return false;
  }
}

async function createWhisperModel(
  requestId: string,
  modelKey: WhisperModelKey,
): Promise<LoadedWhisperModel> {
  // No model host on this site: say so in plain words instead of failing on a fetch nobody can read.
  if (!MODEL_BASE) throw new Error(MODELS_NOT_SET_UP);
  const modelId = WHISPER_MODELS[modelKey].id;
  const canUseWebGPU = modelKey === "accurate" && "gpu" in navigator;

  if (canUseWebGPU) {
    try {
      const transcriber = await createPipeline(
        "automatic-speech-recognition",
        modelId,
        {
          device: "webgpu",
          dtype: webgpuWhisperDtype(await hasShaderF16()),
          progress_callback: progressCallback(requestId),
        },
      );
      return { transcriber, backend: "webgpu" };
    } catch (error) {
      console.warn("[Whisper] WebGPU unavailable; falling back to WASM", error);
    }
  }

  const transcriber = await createPipeline(
    "automatic-speech-recognition",
    modelId,
    {
      device: "wasm",
      dtype: "q4",
      progress_callback: progressCallback(requestId),
    },
  );
  return { transcriber, backend: "wasm" };
}

function loadModel(
  requestId: string,
  modelKey: WhisperModelKey,
): Promise<LoadedWhisperModel> {
  let modelPromise = transcriberPromises.get(modelKey);
  if (!modelPromise) {
    modelPromise = createWhisperModel(requestId, modelKey);
    transcriberPromises.set(modelKey, modelPromise);
    modelPromise.catch(() => {
      transcriberPromises.delete(modelKey);
    });
  }
  return modelPromise;
}

self.onmessage = async (
  event: MessageEvent<{
    requestId: string;
    type: "load" | "transcribe";
    audio?: Float32Array;
    language?: string;
    model?: WhisperModelKey;
    desktop?: boolean;
    /** Ask for a time per word. Only models exported with alignment data ("_timestamped") can give it. */
    wordTimestamps?: boolean;
    /** Transcribe only these stretches, each by itself; times come back in the whole recording's seconds. */
    spans?: SpeechSpan[];
  }>,
) => {
  const { requestId, type, audio, language } = event.data;
  configureThreads(event.data.desktop === true);
  const modelKey = isWhisperModelKey(event.data.model)
    ? event.data.model
    : DEFAULT_WHISPER_MODEL;
  try {
    const { transcriber, backend } = await loadModel(requestId, modelKey);
    if (type === "load") {
      post(requestId, { type: "ready", model: modelKey, backend });
      return;
    }
    if (!audio?.length) throw new Error("The selected clip has no decodable audio.");

    post(requestId, { type: "transcription-progress", progress: 0.05 });
    const words = event.data.wordTimestamps === true && WHISPER_MODELS[modelKey].id.endsWith("_timestamped");
    const result = await transcribeSpans(
      audio,
      event.data.spans,
      async (samples) => {
        const output = await transcriber(samples, {
          language,
          task: "transcribe",
          return_timestamps: words ? "word" : true,
          chunk_length_s: 30,
          stride_length_s: 5,
        });
        return Array.isArray(output) ? output[0] : output;
      },
      (progress) => post(requestId, { type: "transcription-progress", progress }),
    );
    post(requestId, {
      type: "result",
      text: result.text,
      chunks: result.chunks ?? [],
      timestamps: words ? "word" : "phrase",
      model: modelKey,
      backend,
    });
  } catch (error) {
    post(requestId, {
      type: "error",
      message: error instanceof Error ? error.message : "Local transcription failed.",
    });
  }
};

export {};
