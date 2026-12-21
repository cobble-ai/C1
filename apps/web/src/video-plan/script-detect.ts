/**
 * Is this pasted text a script? (prompt 20, part 2). Before anything is sent, the box shows "Looks like a script ·
 * 9 lines · about 40 s" when the text has 3 or more lines, or more than 250 characters, or section labels (HOOK,
 * INTRO, Setup…). The same rule applies to "Script from a file". Line breaks from Google Docs (vertical tabs) and
 * Notion or Word (line and paragraph separators) count as line breaks.
 */
import { cleanPastedText, estimateLength, parsePlanText, type SpeakingRate, type VideoPlan } from "@openreel/core";

export const SCRIPT_MIN_LINES = 3;
export const SCRIPT_MIN_CHARS = 250;

/** Labels a written script uses for its parts, at the start of a line: "HOOK:", "Intro –", "## Setup", "[CTA]". */
const LABEL = /^\s*(?:#{1,6}\s*|\*\*|__|\[)?\s*(?:hook|intro|introduction|opening|cold open|setup|set-up|set up|context|problem|story|body|middle|beat \d+|scene \d+|part \d+|twist|turn|payoff|pay-off|reveal|cta|call to action|outro|ending|end|close|sign[ -]?off)\s*(?:\*\*|__|\])?\s*(?:[:\-–—.)]|$)/im;

/** The text with every kind of pasted line break as "\n". */
export function normalisePaste(text: string): string {
  return cleanPastedText(text.replace(/[\u000b\u2028\u2029\u0085]/g, "\n"));
}

const isOnlyLinks = (text: string) => !text.replace(/https?:\/\/\S+|(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}\/\S*/gi, "").trim();

export function looksLikeScript(text: string): boolean {
  const clean = normalisePaste(text).trim();
  if (!clean || isOnlyLinks(clean)) return false;
  const lines = clean.split("\n").filter((line) => line.trim());
  return lines.length >= SCRIPT_MIN_LINES || clean.length > SCRIPT_MIN_CHARS || LABEL.test(clean);
}

export interface ScriptGuess {
  lines: number;
  seconds: number;
  plan: VideoPlan;
}

/** What "Use it as my script" would make: the plan parser's lines (the person's words, kept exactly) and the length. */
export function guessScript(text: string, rate: SpeakingRate): ScriptGuess | null {
  if (!looksLikeScript(text)) return null;
  const parsed = parsePlanText(normalisePaste(text));
  if (!parsed.plan.lines.length) return null;
  return { lines: parsed.plan.lines.length, seconds: estimateLength(parsed.plan.lines, rate).seconds, plan: parsed.plan };
}
