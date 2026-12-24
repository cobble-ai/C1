/** Prompt 25: the cut against a studied reel. Numbers never move with "How close?"; only which ones are findings. */
import { describe, expect, it } from "vitest";
import { captionStyleIn, CLOSENESS, compareCut, cutBeats, inspirationFindings, type CutInput, type ReelShapeInput } from "./compare-cut";

const reel: ReelShapeInput = {
  pacing: { id: "r", name: "A reel", seconds: 20, cutTimes: [2, 4, 6, 8, 10, 12, 14, 16, 18], pieces: [], payoff: "Lands at 0:16 with the result", hookLine: "one two three four five six" },
  wordsPerMinute: 180, speechStart: 0, broll: 0.4, captions: "Bold white with a shadow, at the bottom, 2 words at a time",
};
const words = Array.from({ length: 40 }, (_, i) => ({ text: "word", start: i * 0.5, end: i * 0.5 + 0.3 }));
const cut = (change: Partial<CutInput> = {}): CutInput => ({
  seconds: 20, cuts: [2, 4, 6, 8, 10, 12, 14, 16, 18], words: Array.from({ length: 60 }, (_, i) => ({ text: "word", start: i / 3, end: i / 3 + 0.2 })), hookEnd: 2, payoffAt: 16,
  broll: [{ start: 4, end: 8 }, { start: 12, end: 16 }], captions: [{ start: 0, words: 2, place: "bottom" }], ...change,
});
const kinds = (input: CutInput, closeness: (typeof CLOSENESS)[number]) => inspirationFindings(compareCut(reel, input), input, closeness).map((f) => f.kind);

describe("the cut against a studied reel", () => {
  it("measures both the same way", () => {
    const { theirs, yours } = compareCut(reel, cut());
    expect(theirs).toEqual({ seconds: 20, hook: 2, firstCut: 2, shot: 2, wordsPerSecond: 3, payoffAt: 16, broll: 0.4, captionWords: 2, captionPlace: "bottom" });
    expect(yours).toEqual(theirs);
  });
  it("a cut built like the reel has no findings, even beat for beat", () => {
    for (const step of CLOSENESS) expect(kinds(cut(), step)).toEqual([]);
  });
  it("shots twice as long are found at every step, on the longest shot, with the numbers", () => {
    const slow = cut({ cuts: [4, 8, 12, 16] });
    for (const step of CLOSENESS) expect(kinds(slow, step)).toContain("shots");
    const finding = inspirationFindings(compareCut(reel, slow), slow, "close").find((f) => f.kind === "shots")!;
    expect(finding).toMatchObject({ text: "Your shots last 4 s on average; theirs last 2 s.", number: { value: 4, unit: "s", target: 2 } });
    expect(finding.end! - finding.at).toBe(4);
  });
  it("each step is stricter than the last, and no number changes with it", () => {
    const off = cut({ seconds: 26, hookEnd: 3.2, cuts: [2.8, 5.6, 8.4, 11.2, 14, 16.8, 19.6, 22.4], payoffAt: 24, words, broll: [{ start: 4, end: 6 }] });
    const [loose, close, beat] = CLOSENESS.map((step) => kinds(off, step));
    expect(loose.length).toBeLessThan(close.length);
    expect(close.length).toBeLessThan(beat.length);
    for (const kind of loose) expect(close).toContain(kind);
    for (const kind of close) expect(beat).toContain(kind);
    const numbers = (step: (typeof CLOSENESS)[number]) => Object.fromEntries(inspirationFindings(compareCut(reel, off), off, step).map((f) => [f.kind, f.number]));
    for (const [kind, number] of Object.entries(numbers("close"))) expect(numbers("beat")[kind]).toEqual(number);
  });
  it("what could not be read is never compared", () => {
    const blank: ReelShapeInput = { pacing: { id: "r", name: "x", seconds: 20, cutTimes: [], pieces: [] }, wordsPerMinute: null, speechStart: null, broll: null, captions: "" };
    const input = cut();
    expect(inspirationFindings(compareCut(blank, input), input, "beat").map((f) => f.kind)).toEqual(["shots"]);
  });
  it("captions: read from the reading's words, and never told to remove them unless beat for beat", () => {
    expect(captionStyleIn("Bold white, in the middle, 3 words at a time")).toEqual({ words: 3, place: "middle" });
    const none = { ...reel, captions: "No captions" };
    const input = cut();
    expect(inspirationFindings(compareCut(none, input), input, "close")).toEqual([]);
    expect(inspirationFindings(compareCut(none, input), input, "beat").map((f) => f.kind)).toEqual(["captions"]);
    expect(kinds(cut({ captions: [] }), "loose")).toEqual(["captions"]);
  });
  it("findings are inside the video and never carry the reel's words", () => {
    const off = cut({ seconds: 9, cuts: [], hookEnd: 6, payoffAt: 8.9, words: [], broll: [], captions: [] });
    for (const f of inspirationFindings(compareCut(reel, off), off, "beat")) {
      expect(f.at).toBeGreaterThanOrEqual(0);
      expect(f.at).toBeLessThanOrEqual(9);
      expect(JSON.stringify(f)).not.toContain("three four five");
    }
  });
  it("draws the cut's shots with the hook and the payoff matched", () => {
    const { timelines } = compareCut(reel, cut({ payoffAt: 12.5 }));
    expect(cutBeats(cut({ payoffAt: 12.5 })).find((b) => b.kind === "payoff")!.start).toBe(12);
    expect(timelines.links.find((l) => l.kind === "payoff")).toEqual({ theirs: 16, yours: 12.5, kind: "payoff" });
    expect(timelines.links[0]).toEqual({ theirs: 0, yours: 0, kind: "hook" });
  });
});
