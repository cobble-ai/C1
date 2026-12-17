import { DEFAULT_WHISPER_MODEL, type WhisperModelKey } from "../../workers/whisper-models";
import { isDesktopRenderer } from "../../workers/whisper-threads";
import type { SpeechSpan } from "../../utils/speech-spans";

/**
 * One Whisper worker kept alive across clips, so the 1.6 GB browser model loads once, not once a clip. It closes after
 * a few idle minutes to give its memory back; the model files stay in the browser cache.
 */
export const IDLE_CLOSE_MS = 3 * 60_000;

export interface WorkerChunk {
  text: string;
  timestamp: [number | null, number | null];
}

type Message = Record<string, unknown>;
type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener">;

export interface BrowserModelState {
  /** Bytes read so far, over every model file. */
  loaded: number;
  /** Bytes of every model file started so far. */
  total: number;
  ready: boolean;
  error?: string;
}

let factory: () => WorkerLike = () =>
  new Worker(new URL("../../workers/whisper-worker.ts", import.meta.url), { type: "module" });
let worker: WorkerLike | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const pending = new Map<string, { onMessage: (data: Message) => void; fail: (error: Error) => void }>();
const files = new Map<string, { loaded: number; total: number }>();
let model: BrowserModelState = { loaded: 0, total: 0, ready: false };
const modelListeners = new Set<(state: BrowserModelState) => void>();

/** Tests swap the worker for a stand-in. */
export function setWhisperWorkerFactory(next: () => WorkerLike): void {
  closeWhisperWorker();
  factory = next;
}

export function closeWhisperWorker(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  worker?.terminate();
  worker = null;
  for (const job of pending.values()) job.fail(new DOMException("Aborted", "AbortError"));
  pending.clear();
  files.clear();
  setModel({ loaded: 0, total: 0, ready: false });
}

export const whisperWorkerOpen = (): boolean => worker !== null;

function setModel(next: BrowserModelState): void {
  model = next;
  for (const listener of modelListeners) listener(model);
}

export const browserModelState = (): BrowserModelState => model;

export function subscribeBrowserModel(listener: (state: BrowserModelState) => void): () => void {
  modelListeners.add(listener);
  return () => modelListeners.delete(listener);
}

function onModelProgress(data: Message): void {
  const file = typeof data.file === "string" ? data.file : "";
  const loaded = Number(data.loaded);
  const total = Number(data.total);
  if (file && Number.isFinite(total) && total > 0) {
    files.set(file, { loaded: Number.isFinite(loaded) ? Math.min(loaded, total) : 0, total });
  } else if (file && data.status === "done") {
    const known = files.get(file);
    if (known) known.loaded = known.total;
  }
  let sumLoaded = 0;
  let sumTotal = 0;
  for (const entry of files.values()) {
    sumLoaded += entry.loaded;
    sumTotal += entry.total;
  }
  setModel({ ...model, loaded: sumLoaded, total: sumTotal });
}

function ensureWorker(): WorkerLike {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (worker) return worker;
  const created = factory();
  worker = created;
  created.addEventListener("message", (event: MessageEvent<Message>) => {
    const data = event.data;
    if (data.type === "model-progress") onModelProgress(data);
    if (data.type === "ready" || data.type === "result") setModel({ ...model, ready: true, error: undefined });
    const job = pending.get(String(data.requestId));
    job?.onMessage(data);
  });
  created.addEventListener("error", () => {
    if (worker !== created) return;
    worker = null;
    for (const job of pending.values()) job.fail(new Error("The speech worker stopped."));
    pending.clear();
  });
  return created;
}

function release(requestId: string): void {
  pending.delete(requestId);
  if (pending.size > 0 || !worker) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(closeWhisperWorker, IDLE_CLOSE_MS);
}

function request<T>(
  message: Message,
  handle: (data: Message, resolve: (value: T) => void, reject: (error: Error) => void) => void,
  signal?: AbortSignal,
  transfer: ArrayBuffer[] = [],
): Promise<T> {
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  const requestId = crypto.randomUUID();
  const target = ensureWorker();
  return new Promise<T>((resolve, reject) => {
    const done = () => {
      signal?.removeEventListener("abort", abort);
      release(requestId);
    };
    const abort = () => {
      done();
      // The worker cannot stop a running model halfway; closing it does. The next clip opens a new one.
      if (worker === target) {
        worker = null;
        target.terminate();
        for (const job of pending.values()) job.fail(new Error("The speech worker was restarted."));
        pending.clear();
      }
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    pending.set(requestId, {
      onMessage: (data) =>
        handle(
          data,
          (value) => {
            done();
            resolve(value);
          },
          (error) => {
            done();
            reject(error);
          },
        ),
      fail: (error) => {
        signal?.removeEventListener("abort", abort);
        reject(error);
      },
    });
    target.postMessage({ requestId, ...message }, transfer);
  });
}

/** Start loading the browser model now (the first-run screen does this), so the first clip does not wait for it. */
export function preloadBrowserModel(modelKey: WhisperModelKey = DEFAULT_WHISPER_MODEL): Promise<void> {
  return request<void>({ type: "load", model: modelKey, desktop: isDesktopRenderer() }, (data, resolve, reject) => {
    if (data.type === "ready") resolve();
    else if (data.type === "error") {
      const message = String(data.message ?? "The speech model could not be loaded.");
      setModel({ ...model, error: message });
      reject(new Error(message));
    }
  });
}

export interface BrowserTranscription {
  chunks: WorkerChunk[];
  words: boolean;
}

/**
 * Transcribe 16 kHz samples in the shared worker. The samples are handed over to it, not copied: do not use them
 * after this call.
 */
export function transcribeInBrowser(
  samples: Float32Array,
  options: {
    spans: SpeechSpan[];
    language?: string;
    model?: WhisperModelKey;
    signal?: AbortSignal;
    onModelLoading?: () => void;
    onProgress?: (fraction: number) => void;
  },
): Promise<BrowserTranscription> {
  return request<BrowserTranscription>(
    {
      type: "transcribe",
      audio: samples,
      model: options.model ?? DEFAULT_WHISPER_MODEL,
      language: options.language,
      desktop: isDesktopRenderer(),
      wordTimestamps: true,
      spans: options.spans,
    },
    (data, resolve, reject) => {
      if (data.type === "model-progress") options.onModelLoading?.();
      else if (data.type === "transcription-progress") options.onProgress?.(Math.min(1, Math.max(0, Number(data.progress ?? 0))));
      else if (data.type === "result") resolve({ chunks: (data.chunks as WorkerChunk[] | undefined) ?? [], words: data.timestamps === "word" });
      else if (data.type === "error") reject(new Error(String(data.message ?? "Local transcription failed.")));
    },
    options.signal,
    [samples.buffer as ArrayBuffer],
  );
}
