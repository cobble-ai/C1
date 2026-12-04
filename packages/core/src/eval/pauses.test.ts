import { describe, expect, it } from "vitest";
import { cutFacts, splitVoice } from "../../../../eval/snap";

/** The pause blind spot: a pause inside one voice piece, and an edit that trims it. */
const manifest = splitVoice({ id: "m", duration: 10, pieces: [
  { kind: "silence", start: 0, end: 1 },
  { kind: "speech", line: "a", attempt: "a-1", text: "one, two", start: 1, end: 4 },
  { kind: "silence", start: 4, end: 5 },
  { kind: "speech", line: "b", attempt: "b-1", text: "three", start: 5, end: 7 },
] }, [{ start: 2, end: 2.8 }, { start: 3.3, end: 3.5 }]);
const key = { id: "k", scripted: true, order: ["a", "b"], lines: [{ id: "a", keeper: "a-1", pauseBefore: false }, { id: "b", keeper: "b-1", pauseBefore: true }], captions: { minWords: 1, maxWords: 3 }, versionChange: "opening" };
const clip = (inPoint: number, duration: number, start: number) => ({ id: "c", track: "t", trackType: "audio", mediaId: "m", media: "talking-head.wav", start, duration, inPoint, speed: 1 });

describe("pauses inside a voice piece", () => {
  it("a long pause left inside a line is a missed pause; a short one is a breath", () => {
    const facts = cutFacts([clip(1, 6, 0)], manifest, key);
    expect(facts.inside.missed).toEqual(["a-1#0 0.80s"]);
    expect(facts.inside.breaths).toBe(1);
    expect(facts.chosen).toEqual({ a: "a-1", b: "b-1" });
  });

  it("a trimmed pause is seen, where the old measure saw no change", () => {
    const untouched = cutFacts([clip(1, 6, 0)], manifest, key);
    const trimmed = cutFacts([clip(1, 1.3, 0), clip(2.8, 4.2, 1.3)], manifest, key);
    expect(trimmed.inside.missed).toEqual([]);
    expect(trimmed.inside.trimmed).toEqual(["a-1#0 0.80→0.30s"]);
    expect(trimmed.silenceSeconds).toBe(untouched.silenceSeconds);
    expect(trimmed.allSilenceSeconds).toBeLessThan(untouched.allSilenceSeconds - 0.4);
    expect(trimmed.order).toEqual(["a", "b"]);
  });
});
