import { describe, expect, it } from "vitest";
import { cuesFromPlacedWords } from "./caption-cues";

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
    expect(cues.map((cue) => cue.text)).toEqual(["The camera has", "road"]);
    expect(cues[0].startTime).toBe(0);
    expect(cues[0].endTime).toBe(0.8);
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
});