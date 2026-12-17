/**
 * The companion's speech engine (whisper.cpp on this computer), reached over HTTP on the bridge's port:
 *   GET  /speech             status
 *   POST /speech/prepare     start getting the model; returns the status
 *   POST /speech/transcribe  16 kHz mono s16le PCM in, NDJSON lines out (progress, then result or error)
 */

export type EngineSetting = "auto" | "browser" | "companion";
export const ENGINE_SETTING_KEY = "cobble-transcribe-engine";

export function engineSetting(): EngineSetting {
  try {
    const value = globalThis.localStorage?.getItem(ENGINE_SETTING_KEY);
    return value === "browser" || value === "companion" ? value : "auto";
  } catch {
    return "auto";
  }
}

export interface SpeechModelStatus {
  name: string;
  bytes: number;
  present: boolean;
  downloading: boolean;
  received: number;
  total: number;
  etaSeconds: number | null;
}

export interface SpeechStatus {
  ready: boolean;
  engine: string | null;
  model: SpeechModelStatus;
  problem?: string;
}

export interface SpeechWord {
  text: string;
  start: number;
  end: number;
}

export interface CompanionResult {
  words: SpeechWord[];
  seconds: number;
  engine: string;
}

export interface CompanionDeps {
  fetch: typeof fetch;
  /** "http://127.0.0.1:<port>" */
  base: () => Promise<string>;
  /** The pairing token: the companion's speech routes need it like every other route. */
  token?: () => Promise<string>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

/** The companion on the bridge's port. The bridge module loads lazily, so this file stays small. */
export const defaultCompanionDeps = (): CompanionDeps => ({
  fetch: (input, init) => fetch(input, init),
  base: async () => {
    const { companionBase } = await import("../../agent-bridge/client");
    return companionBase();
  },
  token: async () => {
    const { getBridgeSnapshot } = await import("../../agent-bridge/client");
    return getBridgeSnapshot().token;
  },
});

async function authHeader(deps: CompanionDeps): Promise<Record<string, string>> {
  const token = deps.token ? await deps.token() : "";
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** The companion was reached but its engine failed; the browser can try instead. */
export class CompanionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompanionError";
  }
}

const abortError = () => new DOMException("Aborted", "AbortError");

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const num = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/** A status from the wire, or null when it is not one. */
export function parseSpeechStatus(raw: unknown): SpeechStatus | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.ready !== "boolean") return null;
  const model = (value.model && typeof value.model === "object" ? value.model : {}) as Record<string, unknown>;
  return {
    ready: value.ready,
    engine: typeof value.engine === "string" ? value.engine : null,
    model: {
      name: typeof model.name === "string" ? model.name : "",
      bytes: num(model.bytes),
      present: model.present === true,
      downloading: model.downloading === true,
      received: num(model.received),
      total: num(model.total, num(model.bytes)),
      etaSeconds: typeof model.etaSeconds === "number" && Number.isFinite(model.etaSeconds) ? model.etaSeconds : null,
    },
    ...(typeof value.problem === "string" && value.problem ? { problem: value.problem } : {}),
  };
}

async function askStatus(deps: CompanionDeps, method: "GET" | "POST", path: string, signal?: AbortSignal): Promise<SpeechStatus | null> {
  const timeout = AbortSignal.timeout(3_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await deps.fetch(`${await deps.base()}${path}`, { method, signal: combined, cache: "no-store", headers: await authHeader(deps) });
    if (!response.ok) return null;
    return parseSpeechStatus(await response.json());
  } catch (error) {
    if (signal?.aborted) throw abortError();
    void error;
    return null;
  }
}

/** The companion's speech status, or null when no companion answers. */
export const readSpeechStatus = (deps: CompanionDeps, signal?: AbortSignal) => askStatus(deps, "GET", "/speech", signal);

/** Ask the companion to get its model. Null when no companion answers. */
export const prepareSpeech = (deps: CompanionDeps, signal?: AbortSignal) => askStatus(deps, "POST", "/speech/prepare", signal);

/**
 * Wait for the companion's model to be ready, starting its download if nothing is under way. Null when it cannot
 * be (the companion went away, reports a problem, or stopped making progress for a minute).
 */
export async function waitForCompanionModel(
  deps: CompanionDeps,
  first: SpeechStatus,
  onStatus: (status: SpeechStatus) => void,
  signal?: AbortSignal,
): Promise<SpeechStatus | null> {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  let status: SpeechStatus | null = first;
  let asked = false;
  let lastReceived = -1;
  let lastMoved = now();
  for (;;) {
    if (!status || status.problem) return null;
    if (status.ready) return status;
    if (!status.model.downloading && !asked) {
      asked = true;
      status = await prepareSpeech(deps, signal);
      continue;
    }
    onStatus(status);
    if (status.model.received !== lastReceived) {
      lastReceived = status.model.received;
      lastMoved = now();
    } else if (now() - lastMoved > 60_000) return null;
    await sleep(1_000, signal);
    status = await readSpeechStatus(deps, signal);
  }
}

/** The JSON objects of an NDJSON stream, one a line. Lines that are not JSON are skipped. */
export async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  const parse = (line: string): Record<string, unknown> | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    try {
      const value = JSON.parse(trimmed) as unknown;
      return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let newline = pending.indexOf("\n");
      while (newline >= 0) {
        const parsed = parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        if (parsed) yield parsed;
        newline = pending.indexOf("\n");
      }
    }
    pending += decoder.decode();
    const last = parse(pending);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}

function wordsOf(raw: unknown): SpeechWord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const word = item as Record<string, unknown>;
    if (typeof word.text !== "string") return [];
    const start = num(word.start, NaN);
    const end = num(word.end, NaN);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
    return [{ text: word.text, start, end }];
  });
}

/** Send 16 kHz mono PCM to the companion and read its words. Aborting the signal cancels the job there too. */
export async function transcribeOnCompanion(
  deps: CompanionDeps,
  pcm: Int16Array,
  options: { language?: string; signal?: AbortSignal; onProgress?: (fraction: number) => void } = {},
): Promise<CompanionResult> {
  const query = options.language ? `?language=${encodeURIComponent(options.language)}` : "";
  let response: Response;
  try {
    response = await deps.fetch(`${await deps.base()}/speech/transcribe${query}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", ...(await authHeader(deps)) },
      body: new Uint8Array(pcm.buffer as ArrayBuffer, pcm.byteOffset, pcm.byteLength),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw abortError();
    throw new CompanionError(error instanceof Error ? error.message : "The companion could not be reached.");
  }
  if (!response.ok || !response.body) throw new CompanionError(`The companion answered ${response.status}.`);
  try {
    for await (const line of readNdjson(response.body)) {
      if (line.type === "progress") options.onProgress?.(Math.min(1, Math.max(0, num(line.fraction))));
      else if (line.type === "result") {
        return { words: wordsOf(line.words), seconds: num(line.seconds), engine: typeof line.engine === "string" ? line.engine : "whisper.cpp" };
      } else if (line.type === "error") throw new CompanionError(typeof line.message === "string" ? line.message : "The companion's speech engine failed.");
    }
  } catch (error) {
    if (options.signal?.aborted) throw abortError();
    if (error instanceof CompanionError) throw error;
    throw new CompanionError(error instanceof Error ? error.message : "The companion stopped answering.");
  }
  if (options.signal?.aborted) throw abortError();
  throw new CompanionError("The companion stopped before it sent the words.");
}

/** The engine name a transcript record keeps: "whisper.cpp 1.9.6" is stored as "whisper.cpp". */
export const recordEngineOf = (engine: string): string => engine.trim().split(/\s+/)[0] || "whisper.cpp";
