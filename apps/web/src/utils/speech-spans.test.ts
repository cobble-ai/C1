import { describe, expect, it } from "vitest";
import { findSpeechSpans } from "./speech-spans";

const RATE = 16_000;

/** A recording made of [seconds, loudness] pieces over an optional noise floor. */
function recording(pieces: Array<[number, number]>, noise = 0): Float32Array {
  const out: number[] = [];
  for (const [seconds, level] of pieces) {
    for (let i = 0; i < Math.round(seconds * RATE); i++) {
      out.push(Math.sin(i * 0.2) * level + (i % 2 ? noise : -noise));
    }
  }
  return Float32Array.from(out);
}

const rounded = (samples: Float32Array) =>
  findSpeechSpans(samples, RATE).map((span) => [Number(span.start.toFixed(1)), Number(span.end.toFixed(1))]);

describe("findSpeechSpans", () => {
  it("separates speech at silences and keeps short breaths inside a span", () => {
    expect(rounded(recording([[1, 0], [2, 0.3], [0.3, 0], [1, 0.3], [1.2, 0], [1.5, 0.3], [1, 0]]))).toEqual([
      [1, 4.3],
      [5.5, 7],
    ]);
  });

  it("still finds the pauses over room noise", () => {
    expect(rounded(recording([[1, 0], [2, 0.3], [1, 0], [2, 0.3]], 0.01))).toEqual([
      [1, 3],
      [4, 6],
    ]);
  });

  it("ignores clicks", () => {
    expect(rounded(recording([[1, 0], [0.06, 0.5], [1.04, 0], [2, 0.3], [1, 0]]))).toEqual([[2.1, 4.1]]);
  });

  it("splits an unbroken stretch at its quietest moment so each part fits one window", () => {
    const spans = findSpeechSpans(recording([[20, 0.3], [0.2, 0.01], [25, 0.3]]), RATE);
    expect(spans).toHaveLength(2);
    expect(spans[0].end).toBeCloseTo(20, 0);
    expect(spans[1]).toMatchObject({ start: spans[0].end });
    for (const span of findSpeechSpans(recording([[90, 0.3]]), RATE)) expect(span.end - span.start).toBeLessThanOrEqual(28);
  });

  it("finds nothing in silence or an empty file", () => {
    expect(findSpeechSpans(new Float32Array(RATE), RATE)).toEqual([]);
    expect(findSpeechSpans(new Float32Array(), RATE)).toEqual([]);
  });
});
