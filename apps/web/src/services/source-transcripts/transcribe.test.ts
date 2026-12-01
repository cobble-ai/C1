import { afterEach, describe, expect, it, vi } from "vitest";
import { buildTranscript, type MediaItem } from "@openreel/core";
import { transcribeMediaItem, wordChunksToCues } from "./transcribe";

/** Six seconds with speech-level sound from 1 s to 2 s, or silence throughout. */
const audio = vi.hoisted(() => ({ silent: false }));

vi.mock("../../utils/load-audio-buffer", () => ({
  loadAudioBuffer: async () => ({
    duration: 6,
    length: 96_000,
    sampleRate: 16_000,
    numberOfChannels: 1,
    getChannelData: () =>
      Float32Array.from({ length: 96_000 }, (_, i) => (!audio.silent && i >= 16_000 && i < 32_000 ? Math.sin(i) * 0.3 : 0)),
  }),
}));

const chunk = (text: string, start: number | null, end: number | null) => ({
  text,
  timestamp: [start, end] as [number | null, number | null],
});

describe("wordChunksToCues", () => {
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

describe("transcribeMediaItem", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A stand-in for the Whisper worker: records the request and answers it. */
  function stubWorker(reply: Record<string, unknown>) {
    const requests: Array<Record<string, unknown>> = [];
    const terminate = vi.fn();
    class FakeWorker {
      private listener?: (event: { data: Record<string, unknown> }) => void;
      addEventListener(_type: string, listener: (event: { data: Record<string, unknown> }) => void) {
        this.listener = listener;
      }
      postMessage(message: Record<string, unknown>) {
        requests.push(message);
        queueMicrotask(() => this.listener?.({ data: { requestId: message.requestId, ...reply } }));
      }
      terminate = terminate;
    }
    vi.stubGlobal("Worker", FakeWorker);
    globalThis.AudioContext = class { close = async () => undefined; } as unknown as typeof AudioContext;
    return { requests, terminate };
  }

  const media = { id: "media-1234", name: "a.wav", blob: new Blob(["x"]), metadata: { duration: 6 } } as unknown as MediaItem;

  it("asks the on-device worker for word times and returns them", async () => {
    const worker = stubWorker({ type: "result", timestamps: "word", chunks: [chunk(" Hi", 1, 1.4), chunk(" all.", 1.4, 2)] });
    const cues = await transcribeMediaItem(media);
    expect(worker.requests[0]).toMatchObject({ type: "transcribe", wordTimestamps: true });
    expect(worker.requests[0].audio).toBeInstanceOf(Float32Array);
    expect(worker.requests[0].spans).toEqual([{ start: 1, end: 2 }]);
    expect(cues).toHaveLength(1);
    expect(cues[0].words).toEqual([
      { text: "Hi", startTime: 1, endTime: 1.4 },
      { text: "all.", startTime: 1.4, endTime: 2 },
    ]);
    expect(worker.terminate).toHaveBeenCalled();
  });

  it("keeps phrase cues, without claiming word times, when the model cannot give them", async () => {
    stubWorker({ type: "result", timestamps: "phrase", chunks: [chunk(" Hi all.", 1, 2)] });
    const cues = await transcribeMediaItem(media);
    expect(cues[0]).toMatchObject({ text: "Hi all.", startTime: 1, endTime: 2 });
    expect(cues[0].words).toBeUndefined();
  });

  it("does not load the model for a silent recording", async () => {
    const worker = stubWorker({ type: "error", message: "unused" });
    audio.silent = true;
    await expect(transcribeMediaItem(media)).resolves.toEqual([]);
    audio.silent = false;
    expect(worker.requests).toEqual([]);
  });

  it("reports a worker failure", async () => {
    stubWorker({ type: "error", message: "no model" });
    await expect(transcribeMediaItem(media)).rejects.toThrow("no model");
  });
});
