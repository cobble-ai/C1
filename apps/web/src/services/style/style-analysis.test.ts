import { describe, expect, it } from "vitest";
import { styleFromReadings, type VideoReading } from "./style-analysis";

const caption = { seen: 70, frames: 80, position: "bottom" as const, sizePercent: 5.7, color: "#ffffff", edge: "shadow" as const, weight: "bold" as const, wordsPerCaption: 2.4, captions: 12 };
const reading = (over: Partial<VideoReading> = {}): VideoReading => ({
  name: "one.mp4", seconds: 60, analysed: 60, cuts: 10, broll: 0.2, notes: [], captions: caption,
  words: [{ text: "Why", start: 0, end: 0.3 }, { text: "so", start: 0.9, end: 1.1 }, { text: "slow?", start: 1.7, end: 2 }],
  ...over,
});

describe("a style from what was read", () => {
  it("says how each value was got", () => {
    const { values, basis } = styleFromReadings([reading()]);
    expect(values).toMatchObject({ captionPosition: "bottom", captionColor: "#ffffff", captionEdge: "shadow", captionWeight: "bold", captionSize: 5.7, wordsPerCaption: 2, pauseSeconds: 0.6, cutsPerMinute: 10, hook: "question", brollShare: 0.2, overlaysPerMinute: null });
    expect(basis).toMatchObject({ captionPosition: "measured", captionColor: "measured", pauseSeconds: "measured", cutsPerMinute: "measured", wordsPerCaption: "estimated", captionWeight: "estimated", hook: "estimated", brollShare: "estimated", overlaysPerMinute: "not-detected" });
  });
  it("assumes what could not be read, and says so", () => {
    const none = { ...caption, position: null, color: null, edge: null, weight: null, sizePercent: null, wordsPerCaption: null, seen: 0 };
    const { values, basis, notes } = styleFromReadings([reading({ captions: none, words: null, broll: null, notes: ["one.mp4: no speech was found."] })]);
    expect(basis).toMatchObject({ captionColor: "assumed", wordsPerCaption: "assumed", pauseSeconds: "assumed", hook: "assumed", brollShare: "not-detected" });
    expect(values.wordsPerCaption).toBe(3);
    expect(values.brollShare).toBeNull();
    expect(notes.join(" ")).toContain("No burned-in captions were found");
    expect(notes.join(" ")).toContain("No speech could be read");
    expect(notes).toContain("one.mp4: no speech was found.");
  });
  it("pools several videos: pauses together, cuts over all the time, the most common opening, the look where captions show most", () => {
    const quiet = reading({ name: "two.mp4", analysed: 120, cuts: 4, broll: 0.4, captions: { ...caption, seen: 10, color: "#ffe600", wordsPerCaption: 4 }, words: [{ text: "Three", start: 0, end: 0.3 }, { text: "tips", start: 1, end: 1.2 }] });
    const { values, sources } = styleFromReadings([reading(), quiet, reading({ name: "three.mp4", words: [{ text: "Why", start: 0, end: 0.3 }, { text: "now?", start: 1.5, end: 1.8 }] })]);
    expect(sources).toEqual(["one.mp4", "two.mp4", "three.mp4"]);
    expect(values.captionColor).toBe("#ffffff");
    expect(values.hook).toBe("question");
    expect(values.cutsPerMinute).toBeCloseTo((24 * 60) / 240, 1);
    expect(values.pauseSeconds).toBeCloseTo((0.6 + 0.6 + 0.7 + 1.2) / 4, 2);
    expect(values.wordsPerCaption).toBe(3);
  });
});
