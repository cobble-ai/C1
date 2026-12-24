import { describe, expect, it } from "vitest";
import { checkScript } from "./plan-script-rules";
import { makePlanLine } from "./plan-state";
import { BREATH_SECONDS, captionAt, cardAt, movedOrder, placeholderTimeline, radioText, stillToFilmLengths, type RadioLine } from "./plan-preview";
import type { SpeakingRate } from "./plan-script-length";

const RATE: SpeakingRate = { wordsPerSecond: 2.5, source: "default", clips: 0, words: 0 };
const LINES = [
  makePlanLine({ id: "h", role: "hook", text: "Cheesy Carl told me to fix my app.", layout: "face-close" }),
  makePlanLine({ id: "a", text: "So I opened the code [what broke?] and got to work.", layout: "face-top-screen-bottom", shotNote: "the editor" }),
  makePlanLine({ id: "b", text: "Twenty minutes later it was fixed.", layout: "screen-only" }),
  makePlanLine({ id: "e", role: "end", text: "Thanks Carl.", layout: "face-full" }),
];
const radio = (line: (typeof LINES)[number], seconds: number, extra: Partial<RadioLine> = {}): RadioLine => ({ seconds, by: "person", forText: radioText(line), at: 1, ...extra });

describe("the placeholder timeline", () => {
  it("has one card per line, in plan order, on the A-roll or B-roll, with estimated lengths and captions", () => {
    const tl = placeholderTimeline({ lines: LINES }, RATE);
    expect(tl.cards.map((c) => [c.lineId, c.label, c.roll, c.timing])).toEqual([["h", "Hook", "a", "estimate"], ["a", "1", "b", "estimate"], ["b", "2", "b", "estimate"], ["e", "End", "a", "estimate"]]);
    // Bracketed words are never said: "So I opened the code and got to work." is 9 words.
    expect(tl.cards[1].text).toBe("So I opened the code and got to work.");
    expect(tl.cards[1].seconds).toBeCloseTo(9 / 2.5, 2);
    expect(tl.cards[3].seconds).toBe(1);
    expect(tl.cards[1].start).toBeCloseTo(tl.cards[0].seconds, 3);
    expect(tl.seconds).toBeCloseTo(tl.cards.reduce((s, c) => s + c.seconds, 0), 2);
    // Captions: at most six words on screen, in order, inside their card.
    expect(tl.captions.filter((c) => c.lineId === "a").map((c) => c.text)).toEqual(["So I opened the code and", "got to work."]);
    for (const c of tl.captions) {
      const card = tl.cards.find((k) => k.lineId === c.lineId)!;
      expect(c.start).toBeGreaterThanOrEqual(card.start - 1e-6);
      expect(c.end).toBeLessThanOrEqual(card.start + card.seconds + 1e-6);
    }
    expect(cardAt(tl, tl.cards[2].start + 0.1)?.lineId).toBe("b");
    expect(captionAt(tl, 0.1)?.lineId).toBe("h");
  });

  it("takes the radio edit's lengths, plus a breath, over the estimate; a line changed since it was read falls back", () => {
    const tl = placeholderTimeline({ lines: LINES }, RATE, { h: radio(LINES[0], 2.1), a: radio(LINES[1], 3.4), b: { ...radio(LINES[2], 9), forText: "Old words." } });
    expect(tl.cards[0].timing).toBe("spoken");
    expect(tl.cards[0].seconds).toBeCloseTo(2.1 + BREATH_SECONDS, 6);
    expect(tl.cards[1].timing).toBe("spoken");
    expect(tl.cards[1].seconds).toBeCloseTo(3.4 + BREATH_SECONDS, 6);
    expect(tl.cards[2]).toMatchObject({ timing: "estimate", stale: true });
    expect(tl.spoken).toBe(2);
    expect(tl.speakable).toBe(4);
  });

  it("moving a card is a new plan order", () => {
    expect(movedOrder(["h", "a", "b", "e"], 2, 1)).toEqual(["h", "b", "a", "e"]);
    expect(movedOrder(["h", "a", "b", "e"], 0, 9)).toEqual(["a", "b", "e", "h"]);
  });

  it("gives the cut builder each card's length for lines still to film", () => {
    const tl = placeholderTimeline({ lines: [...LINES, makePlanLine({ id: "x", text: "", layout: "face-close" })] }, RATE);
    expect(Object.keys(stillToFilmLengths(tl))).toEqual(["h", "a", "b", "e"]);
  });

  it("a line that takes long to say gets the on-line check, from its spoken seconds", () => {
    const lines = [makePlanLine({ id: "h", role: "hook", text: "Cheesy Carl told me to fix my app.", layout: "face-close" })];
    expect(checkScript({ lines })).toEqual([]);
    const warnings = checkScript({ lines, spokenSeconds: { h: 5.2 } });
    expect(warnings).toEqual([expect.objectContaining({ rule: "hookWords", lineId: "h", message: "The hook takes 5.2 s to say. Keep it under 4.4 s." })]);
  });
});

describe("the radio edit's check and the voice-over exception", () => {
  it("measures how much of the script was heard, in order", async () => {
    const { heardShare, SAME_ENOUGH } = await import("./plan-preview");
    expect(heardShare("I lost my job on a Tuesday.", "I lost my job on a Tuesday")).toBe(1);
    expect(heardShare("I lost my job on a Tuesday.", "i lost my job on tuesday")).toBeGreaterThan(SAME_ENOUGH);
    expect(heardShare("I lost my job on a Tuesday.", "the weather is nice today")).toBeLessThan(SAME_ENOUGH);
    expect(heardShare("Hello there", "")).toBe(0);
    // Whisper's own writing of numbers and contractions is the same words (prompt 25: it heard "16 days shipped.").
    expect(heardShare("Sixteen days.", "16 days.")).toBe(1);
    expect(heardShare("Sixteen days, shipped.", "16 days shipped.")).toBe(1);
    expect(heardShare("That's a thousand people.", "That is 1,000 people")).toBe(1);
    // Other scripts are compared as written.
    expect(heardShare("Привет мир", "привет мир")).toBe(1);
    expect(heardShare("Привет мир", "другие слова")).toBe(0);
    expect(heardShare("Привет 5 мир", "другие 5 слова")).toBeLessThan(0.6);
    expect(heardShare("Привет мир", "")).toBe(0);
  });

  it("is never the video's sound unless chosen, and only when every line has its audio", async () => {
    const { radioIsVoiceOver, radioText } = await import("./plan-preview");
    const lines = [
      { id: "a", text: "One two three." },
      { id: "b", text: "Four five." },
    ] as never;
    const plan = { lines } as never;
    const entry = (text: string) => ({ seconds: 1, by: "voice" as const, forText: radioText({ text }), at: 1 });
    const radio = { a: entry("One two three."), b: entry("Four five.") };
    expect(radioIsVoiceOver({ radio }, plan)).toBe(false);
    expect(radioIsVoiceOver({ radio, voiceOver: true }, plan)).toBe(true);
    expect(radioIsVoiceOver({ radio: { a: radio.a }, voiceOver: true }, plan)).toBe(false);
    expect(radioIsVoiceOver({ radio: { ...radio, b: entry("Something else.") }, voiceOver: true }, plan)).toBe(false);
  });
});
