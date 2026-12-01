import { describe, expect, it } from "vitest";
import { scoreCut, type AnswerKey, type CutResult } from "../../../../eval/score";

const key: AnswerKey = {
  id: "retakes",
  scripted: true,
  order: ["screen", "battery", "mic"],
  lines: [
    { id: "screen", keeper: "screen-2", pauseBefore: true },
    { id: "battery", keeper: "battery-2", pauseBefore: true },
    { id: "mic", keeper: "mic-2", pauseBefore: true },
  ],
  captions: { minWords: 2, maxWords: 3 },
  versionChange: "opening",
};

const good: CutResult = {
  order: ["screen", "battery", "mic"],
  chosen: { screen: "screen-2", battery: "battery-2", mic: "mic-2" },
  pausesCut: ["screen", "battery", "mic"],
  captionWords: [2, 3, 2],
  versionChanges: { v2: "opening", v3: "opening" },
};

describe("first-cut score", () => {
  it("gives a full mark when the keeper, order, pauses, captions, and versions match", () => {
    expect(scoreCut(key, good).total).toBe(1);
  });

  it("marks a swapped order and a mixed version change as misses", () => {
    const score = scoreCut(key, {
      ...good,
      order: ["battery", "screen", "mic"],
      versionChanges: { v2: "opening", v3: "opening-and-pace" },
    });
    expect(score.order).toBe(0);
    expect(score.versions).toBe(0.5);
  });
});
