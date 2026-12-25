import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanLineText, draftPlanFromClips, dropRestarts, sameLine, splitSentences } from "./plan-draft";
import { detectClipKind, speechSeconds } from "./plan-kinds";
import { matchPlan } from "./plan-match";
import { normaliseText, normaliseWords } from "./plan-match-normalise";

interface Piece { kind: string; text?: string; start: number; end: number }
/** Each spoken piece's words spread over the piece by their length (as eval/plan-score.ts does). */
function wordsFromPieces(pieces: readonly Piece[]) {
  return pieces.filter((p) => p.kind === "speech" && p.text).flatMap((p) => {
    const tokens = p.text!.split(/\s+/).filter(Boolean);
    const weights = tokens.map((t) => t.length + 1);
    const total = weights.reduce((a, b) => a + b, 0);
    let at = p.start + 0.05;
    return tokens.map((text, i) => {
      const start = at;
      at += ((p.end - p.start - 0.1) * weights[i]) / total;
      return { text, start, end: at - 0.02 };
    });
  });
}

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

  it("groups a stumbled attempt with its clean one, and a false start fused onto a full attempt", () => {
    expect(sameLine(tokens("I film the screen, not my, I film the screen."), tokens("I film the screen, not my face, for this line."))).toBe(true);
    expect(sameLine(tokens("I built a habit tracker in"), tokens("I built a I built a habit tracker in 16 days without writing a back end"))).toBe(true);
  });

  it("takes restarts and fillers out of a drafted line", () => {
    expect(dropRestarts("I built a, I built a habit tracker")).toBe("I built a habit tracker");
    expect(dropRestarts("The desk is too small for, uh, for two monitors.")).toBe("The desk is too small for two monitors.");
    expect(dropRestarts("Most habit apps ask for far too much")).toBe("Most habit apps ask for far too much");
  });

  it("cleans the words a line shows", () => {
    expect(cleanLineText("um, so this is it.")).toBe("This is it.");
  });

  it("drafts the retakes shoot as its three lines, Hook first, End last, and they match back", () => {
    const manifest = JSON.parse(readFileSync(new URL("../../../../eval/plan-shoot/first-cut/retakes.manifest.json", import.meta.url), "utf8")) as { pieces: Piece[]; duration: number };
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

  describe("what a founder really leaves in a clip (prompt 29)", () => {
    const say = (...sentences: string[]) => sentences.flatMap((text, i) => words(text, i * 20));
    const lines = (...clips: Array<{ said: string[]; quiet?: boolean }>) => draftPlanFromClips(clips.map((clip, order) => ({ mediaId: `c${order}`, order, words: say(...clip.said), quiet: clip.quiet })), { now: 1 }).lines.map((line) => line.text);
    it("leaves out thanks, noises and what people say before they start", () => {
      expect(lines({ said: ["Thank you.", "Okay.", "*sigh *", "you you", "You Thank you.", "Let's go.", "I left school to build an app."] })).toEqual(["I left school to build an app."]);
    });
    it("leaves out a line broken off, when it was said to the end another time", () => {
      expect(lines({ said: ["And four months ago,", "Four months ago, I left school.", "Tomorrow, I found out...", "Tomorrow, I'll find out if it was worth it."] }))
        .toEqual(["Four months ago, I left school.", "Tomorrow, I'll find out if it was worth it."]);
    });
    it("keeps one goodbye, the last one said, and puts it last", () => {
      expect(lines({ said: ["See you tomorrow.", "See you tomorrow.", "See you at the launch."] }, { said: ["I left school to build an app."] })).toEqual(["I left school to build an app.", "See you at the launch."]);
      expect(lines({ said: ["See you can do this with one hand and nobody will ever notice."] }, { said: ["That is the trick."] })).toHaveLength(2);
    });
    it("keeps a word split at its hyphen whole, and no stray quote", () => {
      expect(lines({ said: ['"Me and my co -founder built this.'] })).toEqual(["Me and my co-founder built this."]);
    });
    it("uses the one thing said in a clip taken for B-roll, and not a room full of talk", () => {
      expect(lines({ said: ["My last startup got 23 users."] }, { said: ["a thousand users."], quiet: true })).toEqual(["My last startup got 23 users.", "A thousand users."]);
      expect(lines({ said: ["My last startup got 23 users."] }, { said: ["two flat whites please", "where did they park", "it closes at nine tonight"], quiet: true })).toEqual(["My last startup got 23 users."]);
    });
  });
});
