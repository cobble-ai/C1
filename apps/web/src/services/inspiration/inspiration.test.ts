import { describe, expect, it } from "vitest";
import {
  cardFromReading,
  cardLine,
  checkCardEdit,
  classifyInspirationHook,
  describeNext,
  hookStructure,
  suggestFromBoard,
  type InspirationCard,
  type ReadingForCard,
} from "./inspiration";
import type { CaptionReading } from "../style/style-pixels";

const noCaptions: CaptionReading = { seen: 0, frames: 120, position: null, sizePercent: null, color: null, edge: null, weight: null, wordsPerCaption: null, captions: 0 };
const words = (text: string, start = 0.2, gap = 0.3) => text.split(" ").map((word, i) => ({ text: word, start: start + i * gap, end: start + i * gap + 0.25 }));

describe("hook pattern", () => {
  it.each([
    ["Why does nobody talk about this?", "question"],
    ["Do you still edit by hand", "question"],
    ["Three mistakes every founder makes on camera.", "list"],
    ["Here are the tools I use.", "list"],
    ["Last year I quit my job to build this.", "story"],
    ["So I was editing at 2am when it broke.", "story"],
    ["Editing is the slowest part of making video.", "bold-claim"],
    ["", "none"],
  ])("%s → %s", (sentence, hook) => {
    expect(classifyInspirationHook(sentence)).toBe(hook);
  });
});

describe("card", () => {
  const reading: ReadingForCard = {
    seconds: 32.4,
    analysed: 30,
    words: words("Why does nobody talk about this? Editing takes forever and nobody says it out loud at all"),
    captions: { seen: 90, frames: 120, position: "bottom", sizePercent: 5, color: "#ffffff", edge: "shadow", weight: "bold", wordsPerCaption: 2.2, captions: 30 },
    cuts: 12,
    broll: 0.35,
    cutTimes: [1.2, 2.5, 6, 9, 12, 14, 17, 20, 22, 25, 27, 29],
    textAt: Array.from({ length: 120 }, (_, i) => ({ time: i * 0.25, text: i < 4 || (i * 0.25 > 10 && i * 0.25 < 13) })),
  };

  it("reads a question hook, the first 3 seconds, pace, captions, B-roll, on-screen text and length", () => {
    const card = cardFromReading(reading);
    expect(card.hook).toBe("question");
    expect(card.hookLine).toBe("Why does nobody talk about this?");
    expect(card.speechStart).toBe(0.2);
    expect(card.cutsInFirst3).toBe(2);
    expect(card.textInFirst3).toBe(true);
    expect(card.firstSeconds).toBe("Speaks at 0.2 s with a question, text on screen, 2 cuts.");
    expect(card.cutsPerMinute).toBe(24);
    expect(card.wordsPerMinute).toBe(34);
    expect(card.captions).toBe("Bold white with a shadow, at the bottom, 2 words at a time");
    expect(card.broll).toBe(0.35);
    // The words end at about 5 s; text from 10 to 13 s is not spoken.
    expect(card.onScreenText).toBe("Text that is not spoken shows in 9% of the frames read");
    expect(card.lengthSeconds).toBe(32.4);
    expect(hookStructure(card)).toBe("Open with a question, said straight away, with the line on screen as text, 2 cuts in the first 3 s.");
    expect(cardLine("ref.mp4", card)).toMatch(/^ref\.mp4: question hook \(“Why does nobody talk about this\?”\)\. Speaks at 0\.2 s/);
  });

  it("says plainly when there are no words or captions", () => {
    const card = cardFromReading({ ...reading, words: null, captions: noCaptions, textAt: [], cutTimes: [], cuts: 0, broll: null });
    expect(card.hook).toBe("none");
    expect(card.firstSeconds).toBe("No words in the first 3 s, no text on screen, no cut.");
    expect(card.captions).toBe("No captions");
    expect(card.onScreenText).toBe("None seen");
    expect(card.wordsPerMinute).toBeNull();
  });

  it("checks hand edits", () => {
    expect(checkCardEdit("hook", "story")).toEqual({ value: "story" });
    expect(checkCardEdit("hook", "rant")).toHaveProperty("error");
    expect(checkCardEdit("broll", 1.5)).toHaveProperty("error");
    expect(checkCardEdit("captions", "Yellow, top")).toEqual({ value: "Yellow, top" });
    expect(checkCardEdit("colour", "x")).toHaveProperty("error");
  });
});

describe("what to test next", () => {
  const card = (patch: Partial<InspirationCard>): InspirationCard => ({
    hook: "question", hookLine: "", speechStart: 0.2, cutsInFirst3: 1, textInFirst3: false, firstSeconds: "", cutsPerMinute: 20, wordsPerMinute: 160,
    captions: "", broll: 0.2, onScreenText: "", lengthSeconds: 30, ...patch,
  });

  it("suggests the hook most references use when the style does not", () => {
    const next = suggestFromBoard([card({}), card({}), card({ hook: "story" })], { hook: "straight-in", cutsPerMinute: 10 }, [], []);
    expect(describeNext(next)).toBe("Test hook next (Question against Straight in). 2 of your 3 references open with a question; your style opens straight in. Test Question against Straight in.");
  });

  it("moves on once past tests have settled that hook", () => {
    const prefs = [{ variable: "hook" as const, better: "Question", worse: "Straight in", wins: 2, tests: 2, updatedAt: 0 }];
    const next = suggestFromBoard([card({}), card({})], { hook: "straight-in", cutsPerMinute: 10 }, [], prefs);
    expect(next.variable).toBe("firstFrame");
  });

  it("falls back to past results when the board says nothing", () => {
    expect(suggestFromBoard([], null, [], []).variable).toBe("hook");
  });
});
