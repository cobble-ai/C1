import { describe, expect, it } from "vitest";
import { cuesFromPlacedWords, evenSizes } from "./caption-cues";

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
});
