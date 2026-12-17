import { describe, expect, it } from "vitest";
import { dropSilentWords, frameLevels, snapEnds, snapStarts, speechSpans } from "./word-onsets";

const RATE = 16_000;
/** Quiet noise with tone bursts where words are. */
function audio(seconds: number, bursts: [number, number][]): Int16Array {
  const x = new Int16Array(seconds * RATE);
  let seed = 1;
  for (let i = 0; i < x.length; i += 1) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    x[i] = ((seed / 0x7fffffff) * 2 - 1) * 30;
  }
  for (const [from, to] of bursts)
    for (let i = Math.floor(from * RATE); i < to * RATE; i += 1) x[i] = Math.round(Math.sin((i / RATE) * 2 * Math.PI * 220) * 9000);
  return x;
}

describe("snapStarts", () => {
  it("moves a late start after a pause back to where the sound begins", () => {
    const levels = frameLevels(audio(4, [[1.0, 1.6], [2.5, 3.2]]));
    const out = snapStarts([{ text: "one", start: 1.2, end: 1.6 }, { text: "two", start: 2.75, end: 3.2 }], levels);
    expect(out[0].start).toBeCloseTo(1.0, 1);
    expect(out[1].start).toBeCloseTo(2.5, 1);
  });

  it("inside running speech, moves back by the bias but never before the previous word", () => {
    const levels = frameLevels(audio(3, [[0.5, 2.5]]));
    const out = snapStarts([{ text: "a", start: 0.6, end: 1.0 }, { text: "b", start: 1.05, end: 1.5 }], levels, { bias: 0.1 });
    expect(out[0].start).toBeCloseTo(0.5, 1);
    expect(out[1].start).toBeCloseTo(0.95, 2);
    expect(out[0].end).toBeLessThanOrEqual(out[1].start);
  });

  it("never moves further than maxBack", () => {
    const levels = frameLevels(audio(3, [[0.2, 2.0]]));
    const [word] = snapStarts([{ text: "far", start: 1.5, end: 1.9 }], levels, { maxBack: 0.4, bias: 0.1 });
    expect(word.start).toBeGreaterThanOrEqual(1.1 - 1e-9);
  });

  it("moves a start sitting in quiet forward to the sound", () => {
    const levels = frameLevels(audio(2, [[1.05, 1.5]]));
    const [word] = snapStarts([{ text: "x", start: 1.0, end: 1.5 }], levels);
    expect(word.start).toBeCloseTo(1.05, 1);
  });

  it("keeps words in order and ends after starts", () => {
    const levels = frameLevels(audio(3, [[0.3, 2.8]]));
    const words = Array.from({ length: 10 }, (_, i) => ({ text: `w${i}`, start: 0.35 + i * 0.2, end: 0.5 + i * 0.2 }));
    const out = snapStarts(words, levels);
    for (let i = 1; i < out.length; i += 1) expect(out[i].start).toBeGreaterThan(out[i - 1].start);
    for (const word of out) expect(word.end).toBeGreaterThan(word.start);
  });
});

describe("dropSilentWords", () => {
  it("drops words invented over silence and keeps spoken ones", () => {
    const levels = frameLevels(audio(6, [[4.0, 5.0]]));
    const kept = dropSilentWords([{ text: "Thank", start: 0.4, end: 0.45 }, { text: "you.", start: 0.45, end: 0.6 }, { text: "Hello", start: 4.1, end: 4.6 }], levels);
    expect(kept.map((word) => word.text)).toEqual(["Hello"]);
  });
});

describe("dropSilentWords under music", () => {
  it("keeps every word when music fills the pauses", () => {
    const x = audio(4, [[1.0, 1.6], [2.5, 3.2]]);
    // A music bed about 15 dB under the voice, everywhere.
    for (let i = 0; i < x.length; i += 1) x[i] = Math.max(-32768, Math.min(32767, x[i] + Math.round(Math.sin((i / RATE) * 2 * Math.PI * 330) * 1500)));
    const words = [{ text: "one", start: 1.1, end: 1.5 }, { text: "two", start: 2.6, end: 3.1 }, { text: "between", start: 1.9, end: 2.2 }];
    expect(dropSilentWords(words, frameLevels(x)).map((word) => word.text)).toEqual(["one", "two", "between"]);
  });
});

describe("snapEnds", () => {
  it("pulls a late end back over trailing silence to where the sound stops, plus a short tail", () => {
    const levels = frameLevels(audio(4, [[1.0, 1.6], [2.5, 3.2]]));
    const [a, b] = snapEnds([{ text: "one", start: 1.0, end: 2.1 }, { text: "two", start: 2.5, end: 3.6 }], levels);
    expect(a.end).toBeGreaterThanOrEqual(1.6);
    expect(a.end).toBeLessThanOrEqual(1.7);
    expect(b.end).toBeGreaterThanOrEqual(3.2);
    expect(b.end).toBeLessThanOrEqual(3.3);
  });

  it("leaves an end inside running speech where it is", () => {
    const levels = frameLevels(audio(3, [[0.5, 2.5]]));
    const words = [{ text: "a", start: 0.5, end: 1.2 }, { text: "b", start: 1.2, end: 2.0 }];
    expect(snapEnds(words, levels)).toEqual(words);
  });

  it("never moves an end before its start, and never later", () => {
    const levels = frameLevels(audio(3, [[0.2, 0.4]]));
    const [word] = snapEnds([{ text: "late", start: 1.0, end: 2.0 }], levels);
    expect(word.end).toBeGreaterThan(word.start);
    expect(word.end).toBeLessThanOrEqual(2.0);
  });
});

describe("speechSpans", () => {
  it("splits at pauses, keeps a little of each pause, and never overlaps", () => {
    const levels = frameLevels(audio(8, [[0.5, 2.0], [3.0, 4.5], [4.7, 6.0]]));
    const spans = speechSpans(levels);
    expect(spans).toHaveLength(2);
    expect(spans[0].start).toBeCloseTo(0.35, 1);
    expect(spans[0].end).toBeCloseTo(2.15, 1);
    expect(spans[1].start).toBeCloseTo(2.85, 1);
    expect(spans[1].end).toBeCloseTo(6.15, 1);
    expect(spans[0].end).toBeLessThanOrEqual(spans[1].start);
  });

  it("is the whole clip when there is no sound at all", () => {
    expect(speechSpans(frameLevels(new Int16Array(16000 * 2)))).toEqual([{ start: 0, end: 2 }]);
  });
});
