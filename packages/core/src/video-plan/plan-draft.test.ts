import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { wordsFromPieces, type ShootManifest } from "../../../../eval/plan-score";
import { cleanLineText, draftPlanFromClips, sameLine, splitSentences } from "./plan-draft";
import { detectClipKind, speechSeconds } from "./plan-kinds";
import { matchPlan } from "./plan-match";
import { normaliseText, normaliseWords } from "./plan-match-normalise";

const words = (text: string, start = 0) =>
  text.split(/\s+/).filter(Boolean).map((w, i) => ({ text: w, start: start + i * 0.4, end: start + i * 0.4 + 0.35 }));
const tokens = (text: string) => normaliseWords(words(text));

describe("detectClipKind", () => {
  it("speech over 30% of the length is Talking", () => {
    expect(detectClipKind({ name: "IMG_1.mov", duration: 10, hasSound: true, words: words("one two three four five six seven eight nine ten") })).toMatchObject({ kind: "talking", reason: "speech covers 35%" });
  });
  it("a screen recording by its name", () => {
    expect(detectClipKind({ name: "Screen Recording 2026-12-18 at 10.02.mov", duration: 30, hasSound: false })?.kind).toBe("screen");
    expect(detectClipKind({ name: "ScreenRecording_01.mp4", duration: 30, hasSound: true, words: [] })?.kind).toBe("screen");
  });
  it("otherwise B-roll; undecided while a clip with sound has no transcript yet", () => {
    expect(detectClipKind({ name: "street.mp4", duration: 30, hasSound: false })?.kind).toBe("broll");
    expect(detectClipKind({ name: "street.mp4", duration: 30, hasSound: true, words: words("hello there") })?.kind).toBe("broll");
    expect(detectClipKind({ name: "street.mp4", duration: 30, hasSound: true })).toBeNull();
  });
  it("counts overlapping words once", () => {
    expect(speechSeconds([{ text: "a", start: 0, end: 2 }, { text: "b", start: 1, end: 3 }, { text: "c", start: 5, end: 6 }])).toBe(4);
  });
});

describe("drafting a plan from clips", () => {
  it("splits sentences at punctuation and pauses, and drops filler-only bits", () => {
    const s = splitSentences("m", [...words("Um, okay. This street is where I walk."), ...words("It takes twenty minutes", 10)]);
    expect(s.map((x) => x.text)).toEqual(["This street is where I walk.", "It takes twenty minutes"]);
  });

  it("groups a false start and two full attempts as one line", () => {
    expect(sameLine(tokens("the camera has a"), tokens("the camera has a very bright screen that you can read outside"))).toBe(true);
    expect(sameLine(tokens("the camera has a very bright screen you can read outside"), tokens("the camera has a very bright screen that you can read outside"))).toBe(true);
    expect(sameLine(tokens("thank you"), tokens("I want to say thank you to everyone who came"))).toBe(false);
  });

  it("cleans the words a line shows", () => {
    expect(cleanLineText("um, so this is it.")).toBe("This is it.");
  });

  it("drafts the retakes shoot as its three lines, Hook first, End last, and they match back", () => {
    const manifest = JSON.parse(readFileSync(new URL("../../../../eval/plan-shoot/first-cut/retakes.manifest.json", import.meta.url), "utf8")) as { pieces: ShootManifest["clips"][string]["pieces"]; duration: number };
    const w = wordsFromPieces(manifest.pieces);
    const plan = draftPlanFromClips([{ mediaId: "talk", order: 0, words: w }], { now: 1 });
    expect(plan.source).toBe("drafted-from-clips");
    expect(plan.lines.map((l) => normaliseText(l.text).join(" "))).toEqual([
      "the camera has a very bright screen that you can read outside",
      "the battery lasts for about 9 hours of normal recording",
      "the microphone picks up my voice clearly even next to a busy road",
    ]);
    expect(plan.lines.map((l) => l.role)).toEqual(["hook", "line", "end"]);
    expect(plan.lines.every((l) => l.layout === "face-close" && l.layoutSuggested)).toBe(true);
    const { matches } = matchPlan({ lines: plan.lines, clips: [{ mediaId: "talk", name: "talk", kind: "talking", duration: manifest.duration, order: 0, words: w }] });
    expect(matches.map((m) => m.status)).toEqual(["matched", "matched", "matched"]);
  });

  it("uses the style's default layout when given", () => {
    const plan = draftPlanFromClips([{ mediaId: "a", order: 0, words: words("This is one line.") }], { defaultLayout: "face-full", now: 1 });
    expect(plan.lines[0].layout).toBe("face-full");
    expect(plan.lines[0].role).toBe("hook");
  });
});
