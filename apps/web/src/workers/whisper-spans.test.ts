import { describe, expect, it, vi } from "vitest";
import { transcribeSpans } from "./whisper-spans";
import { webgpuWhisperDtype } from "./whisper-models";

const RATE = 16_000;

describe("transcribeSpans", () => {
  it("runs each span by itself and returns times on the recording's clock, inside the span", async () => {
    const run = vi.fn(async (_samples: Float32Array) => ({
      text: " Same line.",
      chunks: [
        { text: " Same", timestamp: [0, 0.6] as [number, number] },
        { text: " line.", timestamp: [0.6, 29.9] as [number, number] },
      ],
    }));
    const progress = vi.fn();
    const result = await transcribeSpans(
      new Float32Array(10 * RATE),
      [{ start: 1, end: 2 }, { start: 5, end: 6.5 }],
      run,
      progress,
    );
    expect(run.mock.calls.map(([samples]) => samples.length / RATE)).toEqual([1.3, 1.8]);
    expect(result.text).toBe("Same line. Same line.");
    expect(result.chunks!.map((chunk) => chunk.timestamp.map((t) => Number(t!.toFixed(2))))).toEqual([
      [1, 1.45],
      [1.45, 2],
      [5, 5.45],
      [5.45, 6.5],
    ]);
    expect(progress.mock.calls).toEqual([[0.5], [1]]);
  });

  it("fills a missing end from the span", async () => {
    const result = await transcribeSpans(
      new Float32Array(4 * RATE),
      [{ start: 1, end: 3 }],
      async () => ({ text: "a", chunks: [{ text: "a", timestamp: [0.5, null] }] }),
      () => undefined,
    );
    expect(result.chunks![0].timestamp[1]).toBe(3);
    expect(result.chunks![0].timestamp[0]).toBeCloseTo(1.35);
  });

  it("gives words their time back when the model put them all at one moment", async () => {
    // Two sentences of sound, 1 to 4 s and 4.4 to 6 s, and a transcript with every word at the end.
    const audio = new Float32Array(8 * RATE);
    for (let i = RATE; i < 6 * RATE; i += 1) if (i < 4 * RATE || i > 4.4 * RATE) audio[i] = 0.3 * Math.sin(i / 5);
    const words = " For the past four months we built one app. Tomorrow it finally launches.".match(/ \S+/g)!;
    const result = await transcribeSpans(audio, [{ start: 1, end: 6 }], async () => ({
      text: words.join(""), chunks: words.map((text) => ({ text, timestamp: [29.98, 29.98] as [number, number] })),
    }), () => undefined);
    const times = result.chunks!.map((chunk) => chunk.timestamp as [number, number]);
    expect(times[0][0]).toBe(1);
    expect(times.at(-1)![1]).toBeCloseTo(6);
    for (const [from, to] of times) expect(to - from).toBeGreaterThan(0.05);
    // The second sentence starts in the pause.
    const second = times[words.indexOf(" Tomorrow")][0];
    expect(second).toBeGreaterThan(4.35);
    expect(second).toBeLessThan(4.45);
    // The pause is nobody's: the word before it ends where the sound does.
    expect(times[words.indexOf(" Tomorrow") - 1][1]).toBeCloseTo(4, 1);
  });

  it("does not give a word the pause before or after it", async () => {
    // Sound from 1 to 2 s and from 3 to 4 s; "But" is said at 3 s and comes back as 2 to 3.1 s.
    const audio = new Float32Array(5 * RATE);
    for (let i = RATE; i < 4 * RATE; i += 1) audio[i] = i < 2 * RATE || i >= 3 * RATE ? 0.3 * Math.sin(i / 5) : 0.0003 * Math.sin(i / 5);
    const chunks = [["failed.", 1.4, 2], ["But", 2, 3.1], ["my", 3.1, 3.3], ["last", 3.3, 5]].map(([text, from, to]) => ({ text, timestamp: [Number(from) - 0.85, Number(to) - 0.85] as [number, number] })) as { text: string; timestamp: [number, number] }[];
    const result = await transcribeSpans(audio, [{ start: 1, end: 5 }], async () => ({ text: "", chunks }), () => undefined);
    const times = result.chunks!.map((chunk) => chunk.timestamp.map((t) => Number(t!.toFixed(2))));
    expect(times).toEqual([[1.4, 2], [2.96, 3.1], [3.1, 3.3], [3.3, 4.04]]);
  });

  it("takes a pause out of the middle of a word", async () => {
    // "co-founder" from 1 to 3 s, said in the last 0.7 of it after a false start.
    const audio = new Float32Array(4 * RATE);
    for (let i = RATE; i < 3 * RATE; i += 1) audio[i] = (i < 1.3 * RATE || i >= 2.3 * RATE ? 0.3 : 0.0003) * Math.sin(i / 5);
    const chunks = [{ text: "co-founder", timestamp: [0.15, 2.15] as [number, number] }];
    const result = await transcribeSpans(audio, [{ start: 1, end: 3 }], async () => ({ text: "", chunks }), () => undefined);
    expect(result.chunks![0].timestamp[0]).toBeCloseTo(2.26, 1);
    expect(result.chunks![0].timestamp[1]).toBeCloseTo(3, 1);
  });

  it("never lays a word without a time across a pause", async () => {
    // Sound from 1 to 2.3 s and from 3.3 to 5 s, and every word at the end.
    const audio = new Float32Array(6 * RATE);
    for (let i = RATE; i < 5 * RATE; i += 1) if (i < 2.3 * RATE || i >= 3.3 * RATE) audio[i] = 0.3 * Math.sin(i / 5);
    const words = " For the past months me and my co-founder have been building an editor.".match(/ \S+/g)!;
    const result = await transcribeSpans(audio, [{ start: 1, end: 5 }], async () => ({ text: words.join(""), chunks: words.map((text) => ({ text, timestamp: [29.98, 29.98] as [number, number] })) }), () => undefined);
    for (const { timestamp: [from, to] } of result.chunks!) expect(Math.min(to!, 3.2) - Math.max(from!, 2.4)).toBeLessThan(0);
  });

  it("leaves a stretch alone when only a word or two has no time", async () => {
    const chunks = ["I", "left", "school", "early"].map((text, i) => ({ text, timestamp: [i / 4, i ? i / 4 + 0.2 : 0] as [number, number] }));
    const result = await transcribeSpans(new Float32Array(2 * RATE), [{ start: 0, end: 1.5 }], async () => ({ text: "", chunks }), () => undefined);
    expect(result.chunks!.map((chunk) => chunk.timestamp)).toEqual(chunks.map((chunk) => chunk.timestamp));
  });

  it("transcribes the whole recording when no spans are given", async () => {
    const audio = new Float32Array(RATE);
    const run = vi.fn(async () => ({ text: "all" }));
    expect(await transcribeSpans(audio, undefined, run, () => undefined)).toEqual({ text: "all" });
    expect(run).toHaveBeenCalledWith(audio);
  });
});

describe("webgpuWhisperDtype", () => {
  it("uses the 16-bit encoder only where the GPU can run it", () => {
    expect(webgpuWhisperDtype(true)).toEqual({ encoder_model: "fp16", decoder_model_merged: "q4" });
    expect(webgpuWhisperDtype(false)).toBe("q4");
  });
});
