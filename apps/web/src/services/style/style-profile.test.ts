import { describe, expect, it } from "vitest";
import {
  brollShare,
  changesBetween,
  checkValue,
  classifyHook,
  colourName,
  cutsPerMinute,
  describeStyle,
  DEFAULT_STYLE,
  findCuts,
  firstSentence,
  measureCut,
  pauseStats,
  refinedValues,
  shotsFrom,
  type CutInput,
  type Histogram,
  type TimedWord,
} from "./style-profile";
import { captionLook, captionPixels, pauseCuts } from "./style-apply";

const word = (text: string, start: number, end: number): TimedWord => ({ text, start, end });

describe("pauses", () => {
  it("measures the gaps between words that are long enough to be a pause", () => {
    const words = [word("a", 0, 0.4), word("b", 0.45, 0.8), word("c", 1.3, 1.6), word("d", 2.6, 3)];
    const stats = pauseStats(words);
    expect(stats.pauses.map((gap) => Math.round(gap * 100) / 100)).toEqual([0.5, 1]);
    expect(stats.average).toBe(0.75);
    expect(stats.longest).toBe(1);
    expect(stats.words).toBe(4);
  });
  it("is null with no pause, and ignores words given out of order", () => {
    expect(pauseStats([word("a", 0, 0.3), word("b", 0.35, 0.7)]).average).toBeNull();
    expect(pauseStats([word("c", 2, 2.5), word("a", 0, 0.5)]).pauses).toEqual([1.5]);
    expect(pauseStats([]).average).toBeNull();
  });
});

describe("cuts a minute", () => {
  it("is cuts over minutes", () => {
    expect(cutsPerMinute(10, 60)).toBe(10);
    expect(cutsPerMinute(5, 30)).toBe(10);
    expect(cutsPerMinute(7, 90)).toBe(4.7);
    expect(cutsPerMinute(3, 0)).toBe(0);
  });
});

describe("how a video opens", () => {
  it.each([
    ["Have you ever wondered why your videos feel flat?", "question"],
    ["What if I told you this took ten minutes", "question"],
    ["Why do captions matter so much.", "question"],
    ["Three mistakes are killing your videos.", "number"],
    ["I made 40 videos in a week.", "number"],
    ["Stop doing this to your edits.", "bold-claim"],
    ["Nobody tells you the truth about editing.", "bold-claim"],
    ["This is the best camera I have owned!", "bold-claim"],
    ["The kettle takes about four minutes to boil.", "straight-in"],
    ["Today I want to show you how I film my desk.", "straight-in"],
    ["", "straight-in"],
  ])("%s is %s", (sentence, hook) => {
    expect(classifyHook(sentence)).toBe(hook);
  });
  it("skips a spoken um or so, and reads only the first sentence", () => {
    expect(firstSentence("Um, so the desk is too small. And the second thing is bad.")).toBe("the desk is too small.");
    expect(classifyHook("Um, so why is the desk too small? Because.")).toBe("question");
    expect(firstSentence([{ text: "Hello" }, { text: "there." }, { text: "More" }])).toBe("Hello there.");
  });
});

describe("shots and other footage", () => {
  const pure = (bin: number): Histogram => Array.from({ length: 64 }, (_, index) => (index === bin ? 1 : 0));
  it("finds a cut where the colours change, not where they only drift", () => {
    const times = [0, 0.2, 0.4, 0.6, 0.8, 1.0];
    const hists = [pure(1), pure(1), pure(30), pure(30), pure(30), pure(1)];
    expect(findCuts(times, hists)).toEqual([0.4, 1.0]);
    expect(findCuts([0, 0.2, 0.4], [pure(1), pure(1), pure(1)])).toEqual([]);
  });
  it("does not cut again inside the shortest shot", () => {
    expect(findCuts([0, 0.1, 0.2, 0.3], [pure(1), pure(2), pure(3), pure(4)], { minShot: 0.3 })).toEqual([0.3]);
  });
  it("counts what does not look like the main shot as other footage", () => {
    const times = Array.from({ length: 20 }, (_, index) => index);
    const hists = times.map((time) => (time >= 6 && time < 10 ? pure(40) : pure(5)));
    const cuts = findCuts(times, hists);
    expect(cuts).toEqual([6, 10]);
    const reading = brollShare(shotsFrom(times, hists, cuts, 20));
    expect(reading).toMatchObject({ share: 0.2, speakerShots: 2, shots: 3 });
  });
  it("says nothing when no look comes back", () => {
    const times = [0, 1, 2, 3];
    const hists = [pure(1), pure(10), pure(20), pure(30)];
    expect(brollShare(shotsFrom(times, hists, [1, 2, 3], 4)).share).toBeNull();
  });
  it("is zero for one shot", () => {
    expect(brollShare(shotsFrom([0, 1], [pure(1), pure(1)], [], 2)).share).toBe(0);
  });
});

const input = (over: Partial<CutInput> = {}): CutInput => ({
  clipStarts: [0, 3, 6, 9],
  seconds: 12,
  words: [word("Why", 0, 0.3), word("is", 0.3, 0.5), word("this", 0.5, 0.8), word("so", 1.6, 1.8), word("slow?", 1.8, 2.1)],
  captions: [
    { text: "Why is", wordCount: 2, style: { fontSize: 54, color: "#ffffff", position: "bottom", fontWeight: "bold", shadowBlur: 8 } },
    { text: "this so", wordCount: 2 },
    { text: "slow?", wordCount: 1 },
  ],
  frameHeight: 1080,
  ...over,
});

describe("measuring a cut", () => {
  it("reads the style off the timeline", () => {
    const measure = measureCut(input());
    expect(measure).toMatchObject({
      wordsPerCaption: 2, captionWeight: "bold", captionColor: "#ffffff", captionEdge: "shadow", captionSize: 5, captionPosition: "bottom",
      pauseSeconds: 0.8, cutsPerMinute: 15, hook: "question", seconds: 12,
    });
  });
  it("prefers the opening title for the hook, and knows an outline and a box", () => {
    expect(measureCut(input({ openingTitle: "Stop wasting your time" })).hook).toBe("bold-claim");
    expect(measureCut(input({ captions: [{ text: "a", wordCount: 1, style: { strokeWidth: 3, fontWeight: "normal" } }] })).captionEdge).toBe("outline");
    expect(measureCut(input({ captions: [{ text: "a", wordCount: 1, style: { backgroundColor: "rgba(0, 0, 0, 0.7)" } }] })).captionEdge).toBe("box");
    expect(measureCut(input({ captions: [{ text: "a", wordCount: 1, style: { backgroundColor: "transparent", fontWeight: "normal" } }] }))).toMatchObject({ captionEdge: "shadow", captionWeight: "regular" });
  });
  it("has no caption values when there are no captions", () => {
    expect(measureCut(input({ captions: [] }))).toMatchObject({ wordsPerCaption: null, captionColor: null, captionSize: null });
  });
});

describe("refining from what the person changed", () => {
  const before = measureCut(input());
  it("is nothing when nothing changed, and ignores small drift", () => {
    expect(changesBetween(before, before)).toEqual([]);
    expect(changesBetween(before, { ...before, pauseSeconds: 0.85, cutsPerMinute: 16, captionSize: 5.3 })).toEqual([]);
  });
  it("lists each value the person changed, from and to", () => {
    const after = { ...before, wordsPerCaption: 3, captionColor: "#ffe600", pauseSeconds: 0.3, hook: "number" as const, cutsPerMinute: 22 };
    expect(changesBetween(before, after)).toEqual([
      { key: "wordsPerCaption", from: 2, to: 3 },
      { key: "captionColor", from: "#ffffff", to: "#ffe600" },
      { key: "pauseSeconds", from: 0.8, to: 0.3 },
      { key: "cutsPerMinute", from: 15, to: 22 },
      { key: "hook", from: "question", to: "number" },
    ]);
  });
  it("does not count a value that is not in the cut now", () => {
    expect(changesBetween(before, { ...before, wordsPerCaption: null, pauseSeconds: null })).toEqual([]);
  });
  it("holds a value taken from a cut to what a style can say", () => {
    const next = refinedValues(DEFAULT_STYLE, [{ key: "captionSize", from: 5, to: 40 }, { key: "pauseSeconds", from: 0.5, to: 0.05 }]);
    expect(next).toMatchObject({ captionSize: 20, pauseSeconds: 0.15 });
  });
  it("takes only the changed values into the style", () => {
    const values = { ...DEFAULT_STYLE, wordsPerCaption: 2, pauseSeconds: 0.8 };
    const next = refinedValues(values, [{ key: "pauseSeconds", from: 0.8, to: 0.3 }]);
    expect(next).toEqual({ ...values, pauseSeconds: 0.3 });
  });
});

describe("values", () => {
  it("accepts what can be used and says plainly what cannot", () => {
    expect(checkValue("wordsPerCaption", 4)).toEqual({ value: 4 });
    expect(checkValue("wordsPerCaption", 2.5)).toMatchObject({ error: expect.stringContaining("whole number") });
    expect(checkValue("pauseSeconds", 0.05)).toMatchObject({ error: expect.stringContaining("0.15") });
    expect(checkValue("captionColor", "ffe600")).toEqual({ value: "#ffe600" });
    expect(checkValue("captionColor", "yellow")).toHaveProperty("error");
    expect(checkValue("hook", "boast")).toHaveProperty("error");
    expect(checkValue("overlaysPerMinute", null)).toEqual({ value: null });
    expect(checkValue("brollShare", 0.25)).toEqual({ value: 0.25 });
  });
  it("names colours and describes a style in words", () => {
    expect(colourName("#ffe600")).toBe("yellow");
    expect(colourName("#fafafa")).toBe("white");
    const text = describeStyle({ ...DEFAULT_STYLE, wordsPerCaption: 1, overlaysPerMinute: null }).join(" ");
    expect(text).toContain("1 word at a time");
    expect(text).toContain("not detected");
    expect(text).toContain("It opens straight into the point.");
    expect(describeStyle({ ...DEFAULT_STYLE, hook: "number" }).join(" ")).toContain("It opens with a number.");
  });
});

describe("what a style does to a cut", () => {
  it("cuts the middle of each long pause and leaves half the pause on each side", () => {
    const words = [word("a", 0, 1), word("b", 1.1, 2), word("c", 3.5, 4), word("d", 4.2, 5), word("e", 6, 7)];
    expect(pauseCuts(words, 0.3)).toEqual([{ start: 2.15, end: 3.35 }, { start: 5.15, end: 5.85 }]);
    expect(pauseCuts(words, 1)).toEqual([{ start: 2.5, end: 3}]);
    expect(pauseCuts(words, 2)).toEqual([]);
  });
  it("never makes a pause longer", () => {
    expect(pauseCuts([word("a", 0, 1), word("b", 1.2, 2)], 0.8)).toEqual([]);
  });
  it("gives a caption the look, and keeps what the style does not speak about", () => {
    const base = { fontFamily: "Inter", fontSize: 24, color: "#000000", backgroundColor: "rgba(0,0,0,0.5)", position: "top" as const, safeMargin: 0.1, strokeWidth: 4 };
    const look = captionLook({ ...DEFAULT_STYLE, captionWeight: "regular", captionColor: "#ffe600", captionSize: 5, captionEdge: "shadow", captionPosition: "bottom" }, 1080, base);
    expect(look).toMatchObject({ fontFamily: "Inter", fontWeight: "normal", fontSize: 54, color: "#ffe600", position: "bottom", backgroundColor: "transparent", safeMargin: 0.1 });
    expect(look.strokeWidth).toBeUndefined();
    expect(look.shadowBlur).toBeGreaterThan(0);
    expect(captionLook({ ...DEFAULT_STYLE, captionEdge: "outline" }, 1080, base)).toMatchObject({ strokeColor: "#000000", backgroundColor: "transparent" });
    expect(captionLook({ ...DEFAULT_STYLE, captionEdge: "box" }, 1080, base).backgroundColor).toContain("0.7");
    expect(captionPixels(0.5, 100)).toBe(12);
  });
});
