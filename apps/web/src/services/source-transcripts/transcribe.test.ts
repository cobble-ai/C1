import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTranscript, type MediaItem } from "@openreel/core";
import { dropNoiseCues, transcribeMediaItem, wordChunksToCues } from "./transcribe";
import { closeWhisperWorker, IDLE_CLOSE_MS, setWhisperWorkerFactory, whisperWorkerOpen } from "./browser-whisper";
import type { CompanionDeps, SpeechStatus } from "./speech-companion";
import { NO_SOUND } from "./progress-words";

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];

/** Six seconds with speech-level sound from 1 s to 2 s, or silence throughout, or no sound track at all. */
const audio = vi.hoisted(() => ({ silent: false, none: false, loads: 0 }));

vi.mock("./speech-audio", async (importOriginal) => {
  const real = await importOriginal<typeof import("./speech-audio")>();
  return {
    ...real,
    loadSpeechAudio: async () => {
      audio.loads += 1;
      if (audio.none) throw new (await import("@openreel/core/media/ffmpeg-fallback")).NoAudioTrackError();
      return {
        duration: 6,
        samples: Float32Array.from({ length: 96_000 }, (_, i) => (!audio.silent && i >= 16_000 && i < 32_000 ? Math.sin(i) * 0.3 : 0)),
      };
    },
  };
});

const chunk = (text: string, start: number | null, end: number | null) => ({
  text,
  timestamp: [start, end] as [number | null, number | null],
});

describe("what nobody said", () => {
  const cue = (text: string, startTime: number, endTime: number) => ({ id: text, text, startTime, endTime });
  const left = (cues: ReturnType<typeof cue>[]) => dropNoiseCues(cues).map((item) => item.text);

  it("takes the invented thank-yous out of a clip where nobody talks", () => {
    expect(left([cue("Thank you.", 0.4, 1.5), cue("you", 5.2, 5.25), cue("*sigh *", 22, 22.9), cue("Okay.", 24, 24.6), cue("Thank you.", 30, 30.2)])).toEqual([]);
  });

  it("keeps a thank you that was said, and drops one too short to say", () => {
    expect(left([cue("Thank you.", 0.8, 0.95), cue("I left school to build an app.", 2, 4), cue("Thank you.", 5, 5.6)])).toEqual(["I left school to build an app.", "Thank you."]);
    expect(left([cue("Okay.", 3, 3.5)])).toEqual(["Okay."]);
  });
});

describe("wordChunksToCues", () => {
  it("joins a word the listener split at its hyphen", () => {
    const [cue] = wordChunksToCues([chunk(" my", 0, 0.2), chunk(" co", 0.2, 0.4), chunk("-founder", 0.4, 0.9), chunk(" and", 0.9, 1)], 5, "t");
    expect(cue.words!.map((word) => word.text)).toEqual(["my", "co-founder", "and"]);
    expect(cue.words![1]).toMatchObject({ startTime: 0.2, endTime: 0.9 });
    // Not with the pause between its halves.
    const [slow] = wordChunksToCues([chunk(" co", 0.2, 0.4), chunk("-founder", 1.5, 2)], 5, "t");
    expect(slow.words![0]).toMatchObject({ text: "co-founder", startTime: 1.3, endTime: 2 });
  });

  it("keeps each word's own time and splits cues at sentences and silences", () => {
    const cues = wordChunksToCues(
      [chunk(" Hello", 0.5, 0.8), chunk(" there.", 0.8, 1.2), chunk(" Next", 1.3, 1.6), chunk(" bit", 3, 3.4)],
      10,
      "t",
    );
    expect(cues.map((cue) => [cue.text, cue.startTime, cue.endTime])).toEqual([
      ["Hello there.", 0.5, 1.2],
      ["Next", 1.3, 1.6],
      ["bit", 3, 3.4],
    ]);
    const words = buildTranscript(cues).words;
    expect(words.map((word) => [word.start, word.end, word.estimated])).toEqual([
      [0.5, 0.8, false],
      [0.8, 1.2, false],
      [1.3, 1.6, false],
      [3, 3.4, false],
    ]);
  });

  it("repairs missing and out-of-range times and drops empty words", () => {
    const [cue] = wordChunksToCues([chunk(" a", null, null), chunk("  ", 0.2, 0.3), chunk(" b", 0.4, 99)], 2, "t");
    expect(cue.words).toEqual([
      { text: "a", startTime: 0, endTime: 0.2 },
      { text: "b", startTime: 0.4, endTime: 2 },
    ]);
    expect(wordChunksToCues([], 2, "t")).toEqual([]);
  });

  it("limits the length of a cue that never pauses", () => {
    const chunks = Array.from({ length: 90 }, (_, i) => chunk(` w${i}`, i * 0.1, i * 0.1 + 0.1));
    expect(wordChunksToCues(chunks, 60, "t").map((cue) => cue.words!.length)).toEqual([40, 40, 10]);
  });
});

/** A stand-in for the Whisper worker: records each request and answers it. */
function stubWorker(reply: Record<string, unknown> | ((message: Record<string, unknown>) => Array<Record<string, unknown>>)) {
  const requests: Array<Record<string, unknown>> = [];
  const terminate = vi.fn();
  let created = 0;
  class FakeWorker {
    private listeners: Array<(event: { data: Record<string, unknown> }) => void> = [];
    constructor() {
      created += 1;
    }
    addEventListener(type: string, listener: (event: { data: Record<string, unknown> }) => void) {
      if (type === "message") this.listeners.push(listener);
    }
    postMessage(message: Record<string, unknown>) {
      requests.push(message);
      const replies = typeof reply === "function" ? reply(message) : [reply];
      queueMicrotask(() => {
        for (const data of replies) for (const listener of this.listeners) listener({ data: { requestId: message.requestId, ...data } });
      });
    }
    terminate = terminate;
  }
  setWhisperWorkerFactory(() => new FakeWorker() as unknown as Worker);
  return { requests, terminate, created: () => created };
}

const media = (id = "media-1234", name = "interview.mov") =>
  ({ id, name, blob: new Blob(["x"]), metadata: { duration: 6 } }) as unknown as MediaItem;

const ready: SpeechStatus = {
  ready: true,
  engine: "whisper.cpp 1.9.6",
  model: { name: "large-v3-turbo", bytes: 547_000_000, present: true, downloading: false, received: 547_000_000, total: 547_000_000, etaSeconds: null },
};

const ndjson = (...lines: Array<Record<string, unknown>>) =>
  new Response(new ReadableStream({
    start(controller) {
      const text = lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
      // Split mid-line, the way a real stream arrives.
      const bytes = new TextEncoder().encode(text);
      const middle = Math.floor(bytes.length / 2);
      controller.enqueue(bytes.slice(0, middle));
      controller.enqueue(bytes.slice(middle));
      controller.close();
    },
  }));

/** A fake companion: answers `/speech` with each status in turn and `/speech/transcribe` with the given lines. */
function fakeCompanion(options: { statuses?: Array<SpeechStatus | "down">; transcribe?: () => Response } = {}) {
  const calls: Array<{ path: string; method: string; body?: unknown }> = [];
  const statuses = [...(options.statuses ?? [ready])];
  const fetchFn = vi.fn(async (input: FetchInput, init?: FetchInit) => {
    const url = new URL(String(input));
    calls.push({ path: url.pathname + url.search, method: init?.method ?? "GET", body: init?.body });
    if (url.pathname === "/speech" || url.pathname === "/speech/prepare") {
      const next = statuses.length > 1 ? statuses.shift()! : statuses[0];
      if (next === "down") throw new TypeError("Failed to fetch");
      return Response.json(next);
    }
    if (url.pathname === "/speech/transcribe") {
      return options.transcribe?.() ??
        ndjson(
          { type: "progress", fraction: 0.5 },
          { type: "result", words: [{ text: " Hi", start: 1, end: 1.4 }, { text: " all.", start: 1.4, end: 2 }], seconds: 0.4, engine: "whisper.cpp 1.9.6" },
        );
    }
    return new Response("", { status: 404 });
  });
  const deps: CompanionDeps = { fetch: fetchFn as unknown as typeof fetch, base: async () => "http://127.0.0.1:5999", sleep: async () => undefined };
  return { deps, calls, fetchFn };
}

const browserReply = { type: "result", timestamps: "word", chunks: [chunk(" Hi", 1, 1.4), chunk(" all.", 1.4, 2)] };

describe("transcribeMediaItem", () => {
  beforeEach(() => {
    audio.silent = false;
    audio.none = false;
  });
  afterEach(() => {
    closeWhisperWorker();
    vi.useRealTimers();
  });

  it("in the browser, asks the worker for word times and returns them", async () => {
    const worker = stubWorker(browserReply);
    const outcome = await transcribeMediaItem(media(), { setting: "browser" });
    expect(worker.requests[0]).toMatchObject({ type: "transcribe", wordTimestamps: true });
    expect(worker.requests[0].audio).toBeInstanceOf(Float32Array);
    expect(worker.requests[0].spans).toEqual([{ start: 1, end: 2 }]);
    expect(outcome.engine).toBe("whisper-words");
    expect(outcome.engineLabel).toBe("Whisper in this browser");
    expect(outcome.cues).toHaveLength(1);
    expect(outcome.cues[0].words).toEqual([
      { text: "Hi", startTime: 1, endTime: 1.4 },
      { text: "all.", startTime: 1.4, endTime: 2 },
    ]);
  });

  it("keeps one browser worker across clips and closes it after a few idle minutes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const worker = stubWorker(browserReply);
    await transcribeMediaItem(media("a"), { setting: "browser" });
    await transcribeMediaItem(media("b"), { setting: "browser" });
    expect(worker.created()).toBe(1);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(IDLE_CLOSE_MS - 1_000);
    expect(whisperWorkerOpen()).toBe(true);
    vi.advanceTimersByTime(2_000);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(whisperWorkerOpen()).toBe(false);
  });

  it("keeps phrase cues, without claiming word times, when the model cannot give them", async () => {
    stubWorker({ type: "result", timestamps: "phrase", chunks: [chunk(" Hi all.", 1, 2)] });
    const { cues, engine } = await transcribeMediaItem(media(), { setting: "browser" });
    expect(cues[0]).toMatchObject({ text: "Hi all.", startTime: 1, endTime: 2 });
    expect(cues[0].words).toBeUndefined();
    expect(engine).toBe("whisper");
  });

  it("does not load any model for a silent recording", async () => {
    const worker = stubWorker({ type: "error", message: "unused" });
    const companion = fakeCompanion();
    audio.silent = true;
    await expect(transcribeMediaItem(media(), { companion: companion.deps })).resolves.toMatchObject({ cues: [] });
    expect(worker.requests).toEqual([]);
    expect(companion.calls).toEqual([]);
  });

  it("says plainly that a clip with no sound has nothing to transcribe", async () => {
    stubWorker(browserReply);
    audio.none = true;
    await expect(transcribeMediaItem(media(), { setting: "browser" })).rejects.toThrow(NO_SOUND);
  });

  it("puts a browser failure in plain words", async () => {
    stubWorker({ type: "error", message: "Failed to fetch https://huggingface.co/x: net::ERR_INTERNET_DISCONNECTED" });
    await expect(transcribeMediaItem(media(), { setting: "browser" })).rejects.toThrow(
      "The speech model could not be downloaded. Check your internet connection, then try again.",
    );
  });

  it("uses the companion when it is ready and sends it 16 kHz 16-bit PCM", async () => {
    const worker = stubWorker(browserReply);
    const companion = fakeCompanion();
    const messages: string[] = [];
    const outcome = await transcribeMediaItem(media(), { companion: companion.deps, language: "en", onProgress: (_f, m) => messages.push(m) });
    const post = companion.calls.find((call) => call.path.startsWith("/speech/transcribe"))!;
    expect(post.path).toBe("/speech/transcribe?language=en");
    expect(post.method).toBe("POST");
    expect((post.body as Uint8Array).byteLength).toBe(96_000 * 2);
    expect(outcome).toMatchObject({ engine: "whisper.cpp", engineLabel: "whisper.cpp 1.9.6 on this computer" });
    expect(outcome.note).toBeUndefined();
    expect(outcome.cues.map((cue) => cue.text)).toEqual(["Hi all."]);
    expect(outcome.cues[0].words).toEqual([
      { text: "Hi", startTime: 1, endTime: 1.4 },
      { text: "all.", startTime: 1.4, endTime: 2 },
    ]);
    expect(messages).toContain("Transcribing interview.mov: 50%");
    expect(worker.requests).toEqual([]);
  });

  it("falls back to the browser when no companion answers", async () => {
    const worker = stubWorker(browserReply);
    const companion = fakeCompanion({ statuses: ["down"] });
    const outcome = await transcribeMediaItem(media(), { companion: companion.deps });
    expect(outcome.engine).toBe("whisper-words");
    expect(outcome.note).toBeUndefined();
    expect(worker.requests).toHaveLength(1);
  });

  it("falls back to the browser once when the companion fails, and says so", async () => {
    const worker = stubWorker(browserReply);
    const companion = fakeCompanion({ transcribe: () => ndjson({ type: "progress", fraction: 0.1 }, { type: "error", message: "model file is corrupt" }) });
    const outcome = await transcribeMediaItem(media(), { companion: companion.deps });
    expect(outcome.engine).toBe("whisper-words");
    expect(outcome.note).toMatch(/transcribed in the browser instead/);
    expect(companion.calls.filter((call) => call.path.startsWith("/speech/transcribe"))).toHaveLength(1);
    expect(worker.requests).toHaveLength(1);
  });

  it("says the disk is full when the companion could not write, and does not try the browser", async () => {
    const worker = stubWorker(browserReply);
    const companion = fakeCompanion({ transcribe: () => ndjson({ type: "error", message: "ENOSPC: no space left on device, write" }) });
    await expect(transcribeMediaItem(media(), { companion: companion.deps })).rejects.toThrow("The disk is full, so this clip could not be transcribed. Free some space, then try again.");
    expect(worker.requests).toEqual([]);
  });

  it("says both when the companion fails and the browser cannot take over", async () => {
    stubWorker({ type: "error", message: "Failed to fetch" });
    const companion = fakeCompanion({ transcribe: () => ndjson({ type: "error", message: "whisper_full failed: -7" }) });
    await expect(transcribeMediaItem(media(), { companion: companion.deps })).rejects.toThrow(
      "Cobble's speech engine on this computer stopped, and the browser could not take over: the speech model could not be downloaded. Check your internet connection, then try again.",
    );
  });

  it("waits while the companion gets its model, showing how far it is, then uses it", async () => {
    stubWorker(browserReply);
    const downloading = (received: number): SpeechStatus => ({
      ready: false,
      engine: null,
      model: { ...ready.model, present: false, downloading: true, received, total: 547_000_000, etaSeconds: 20 },
    });
    const companion = fakeCompanion({ statuses: [downloading(100_000_000), downloading(210_000_000), ready] });
    const messages: string[] = [];
    const outcome = await transcribeMediaItem(media(), { companion: companion.deps, onProgress: (_f, m) => messages.push(m) });
    expect(messages).toContain("Getting the speech model ready: 210 of 547 MB, about 20 s");
    expect(outcome.engine).toBe("whisper.cpp");
  });

  it("asks the companion to get its model when nothing is downloading yet", async () => {
    stubWorker(browserReply);
    const missing: SpeechStatus = { ready: false, engine: null, model: { ...ready.model, present: false, downloading: false, received: 0, etaSeconds: null } };
    const companion = fakeCompanion({ statuses: [missing, ready] });
    await transcribeMediaItem(media(), { companion: companion.deps });
    expect(companion.calls.map((call) => `${call.method} ${call.path}`).slice(0, 2)).toEqual(["GET /speech", "POST /speech/prepare"]);
  });

  it("falls back to the browser when the companion reports a problem with its model", async () => {
    const worker = stubWorker(browserReply);
    const companion = fakeCompanion({ statuses: [{ ...ready, ready: false, problem: "disk full" }] });
    const outcome = await transcribeMediaItem(media(), { companion: companion.deps });
    expect(outcome.engine).toBe("whisper-words");
    expect(worker.requests).toHaveLength(1);
  });

  it("never asks the companion when the browser is chosen, and never falls back when the companion is", async () => {
    const worker = stubWorker(browserReply);
    const companion = fakeCompanion({ statuses: ["down"] });
    await transcribeMediaItem(media(), { companion: companion.deps, setting: "browser" });
    expect(companion.fetchFn).not.toHaveBeenCalled();
    await expect(transcribeMediaItem(media(), { companion: companion.deps, setting: "companion" })).rejects.toThrow(
      "Cobble's speech engine is not running. Start Cobble with pnpm cobble, then try again.",
    );
    expect(worker.requests).toHaveLength(1);
  });
});
