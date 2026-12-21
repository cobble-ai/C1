import { describe, expect, it } from "vitest";
import { guessScript, looksLikeScript, normalisePaste } from "./script-detect";

/** Prompt 20, part 2: when pasted text looks like a script. */
const RATE = { wordsPerSecond: 2.5, source: "default", clips: 0, words: 0 } as const;

describe("script detection", () => {
  it("3 or more lines is a script; one or two short lines are not", () => {
    expect(looksLikeScript("I launched my app.\nNobody came.\nThen one DM changed it.")).toBe(true);
    expect(looksLikeScript("a user DM'd me that export broke")).toBe(false);
    expect(looksLikeScript("two lines\nonly")).toBe(false);
  });

  it("more than 250 characters is a script", () => {
    const long = "I spent four days building an editor because every AI tool I tried kept cutting the wrong words out of my videos, ".repeat(3);
    expect(long.length).toBeGreaterThan(250);
    expect(looksLikeScript(long)).toBe(true);
    expect(looksLikeScript(long.slice(0, 200))).toBe(false);
  });

  it("section labels make it a script, even short", () => {
    expect(looksLikeScript("HOOK: nobody uses my app")).toBe(true);
    expect(looksLikeScript("Intro - why I quit")).toBe(true);
    expect(looksLikeScript("## Setup\nthe launch")).toBe(true);
    expect(looksLikeScript("**CTA**: follow for part 2")).toBe(true);
    expect(looksLikeScript("the hook of the song was great")).toBe(false);
  });

  it("links on their own are not a script", () => {
    expect(looksLikeScript("https://www.instagram.com/natgeo/\nhttps://www.instagram.com/reel/Dg9JAcch-b6/\nhttps://example.com/a")).toBe(false);
  });

  it("keeps line breaks pasted from Google Docs, Notion and Word", () => {
    expect(normalisePaste("Hook\u000bLine two\u2028Line three\u2029Line four\r\nLine five").split("\n")).toEqual(["Hook", "Line two", "Line three", "Line four", "Line five"]);
    expect(looksLikeScript("One\u000bTwo\u000bThree")).toBe(true);
  });

  it("guesses the lines and the length with the plan parser, words kept exactly", () => {
    const guess = guessScript("I launched my app and a few people came.\nThen one DM changed everything.\nHere's what it said.", RATE);
    expect(guess?.lines).toBe(3);
    expect(guess?.plan.lines.map((line) => line.text)).toEqual(["I launched my app and a few people came.", "Then one DM changed everything.", "Here's what it said."]);
    expect(guess?.seconds).toBeGreaterThan(5);
    expect(guessScript("just a thought", RATE)).toBeNull();
  });
});

describe("a pasted script with a label on its first line", () => {
  it("keeps one script line per written line", () => {
    const lines = ["HOOK: I launched my app and nobody came.", "Then one DM changed everything.", "Now that user is my biggest fan."];
    const guess = guessScript(lines.join("\n"), RATE);
    expect(guess?.lines).toBe(3);
    expect(guess?.plan.lines.map((line) => line.text)).toEqual(["I launched my app and nobody came.", "Then one DM changed everything.", "Now that user is my biggest fan."]);
    expect(guess?.plan.lines[0].role).toBe("hook");
    expect(new Set(guess?.plan.lines.map((line) => line.id)).size).toBe(3);
  });
});
