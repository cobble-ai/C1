import { describe, expect, it } from "vitest";
import { cuesFromPlacedWords, evenSizes, followSpeech, titleLines } from "./caption-cues";

describe("cues from words already on the timeline", () => {
  it("groups in time order and never puts more than the limit in one cue", () => {
    const cues = cuesFromPlacedWords(
      [
        { text: "road", start: 3, end: 3.4 },
        { text: " The ", start: 0, end: 0.2 },
        { text: "camera", start: 0.2, end: 0.5 },
        { text: "has", start: 0.5, end: 0.8 },
        { text: "", start: 1, end: 1.2 },
      ],
      3,
    );
    expect(cues.map((cue) => cue.text)).toEqual(["The camera", "has road"]);
    expect(cues[0].startTime).toBe(0);
    expect(cues[0].endTime).toBe(0.5);
    expect(cues.every((cue) => cue.words.length <= 3)).toBe(true);
  });

  it("stops a caption at a sentence end instead of borrowing the next sentence", () => {
    const cues = cuesFromPlacedWords(
      [
        { text: "The", start: 0, end: 0.2 },
        { text: "screen.", start: 0.2, end: 0.5 },
        { text: "The", start: 0.8, end: 1 },
        { text: "battery", start: 1, end: 1.3 },
        { text: "lasts.", start: 1.3, end: 1.6 },
      ],
      3,
    );
    expect(cues.map((cue) => cue.text)).toEqual(["The screen.", "The battery lasts."]);
  });

  it("splits a sentence evenly, so no caption is one stray word", () => {
    expect(evenSizes(4, 3)).toEqual([2, 2]);
    expect(evenSizes(7, 3)).toEqual([3, 2, 2]);
    expect(evenSizes(11, 3)).toEqual([3, 3, 3, 2]);
    expect(evenSizes(6, 3)).toEqual([3, 3]);
    expect(evenSizes(1, 3)).toEqual([1]);
    const words = "The battery lasts for about nine hours of normal recording.".split(" ")
      .map((text, index) => ({ text, start: index * 0.3, end: index * 0.3 + 0.25 }));
    const cues = cuesFromPlacedWords(words, 3);
    expect(cues.map((cue) => cue.words.length)).toEqual([3, 3, 2, 2]);
    expect(cues.map((cue) => cue.text).join(" ")).toBe(words.map((word) => word.text).join(" "));
  });

  it("moves caption words with their audio, and drops words whose audio is gone", () => {
    const cue = (text: string, start: number) => {
      const words = text.split(" ").map((word, index) => ({ text: word, startTime: start + index * 0.4, endTime: start + index * 0.4 + 0.3 }));
      return { id: text, text, startTime: words[0].startTime, endTime: words[words.length - 1].endTime, words };
    };
    const cues = [cue("I stop for", 5.1), cue("coffee every day.", 6.3)];
    const before = [{ id: "b", mediaId: "voice", start: 5, duration: 3, inPoint: 18, speed: 1 }];
    // The clip moves 0.7s later: every word moves 0.7s.
    const later = followSpeech(cues, before, [{ ...before[0], start: 5.7 }]);
    expect(later.map((item) => item.startTime.toFixed(2))).toEqual(["5.80", "7.00"]);
    expect(later.map((item) => item.text)).toEqual(["I stop for", "coffee every day."]);
    // The clip is trimmed to its first 1.2s: the words after that are gone.
    const trimmed = followSpeech(cues, before, [{ ...before[0], duration: 1.2 }]);
    expect(trimmed.map((item) => item.text)).toEqual(["I stop for"]);
    // Words over no speech clip stay where they are.
    expect(followSpeech([cue("A title", 0)], before, [{ ...before[0], start: 9 }])[0].startTime).toBe(0);
  });
});

describe("a faster cut", () => {
  it("shortens each caption with its speech, so one never runs into the next", () => {
    const cues = [{ text: "a b", startTime: 0, endTime: 1, words: [{ text: "a", startTime: 0, endTime: 0.5 }, { text: "b", startTime: 0.5, endTime: 1 }] }, { text: "c", startTime: 1, endTime: 2 }];
    const clip = { id: "x", mediaId: "m", start: 0, duration: 4, inPoint: 0, speed: 1 };
    const moved = followSpeech(cues, [clip], [{ ...clip, duration: 2, speed: 2 }]);
    expect(moved.map((cue) => [cue.startTime, cue.endTime])).toEqual([[0, 0.5], [0.5, 1]]);
  });
});

describe("a title's lines", () => {
  const within = (length: number) => (line: string) => line.length <= length;
  it("is one line when it fits", () => expect(titleLines(" Short one ", within(20))).toBe("Short one"));
  it("is the fewest even lines that fit", () => {
    expect(titleLines("Can you read your screen in the sun?", within(20))).toBe("Can you read your\nscreen in the sun?");
    expect(titleLines("Can you read your screen in the sun?", within(14)).split("\n").every(within(14))).toBe(true);
  });
  it("keeps every word, even one that is too long", () => expect(titleLines("an incomprehensibly long", within(8)).replace(/\n/g, " ")).toBe("an incomprehensibly long"));
});
