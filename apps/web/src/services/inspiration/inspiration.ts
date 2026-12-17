/**
 * Inspiration cards: what one reference reel does in its opening, read on this device from its words and frames,
 * in plain words the person can correct. Pure: the reading comes from style-analysis's readVideo.
 */
import { firstSentence, type CaptionPosition, type HookPattern as StyleHook, type StyleValues, type TimedWord } from "../style/style-profile";
import type { CaptionReading } from "../style/style-pixels";
import { suggestNext, VARIABLE_LABEL, type PastTest, type TrialPreference, type TrialVariable } from "../trial-reels/trial";

export type InspirationHook = "question" | "bold-claim" | "story" | "list" | "none";

export const INSPIRATION_HOOK_LABEL: Record<InspirationHook, string> = {
  question: "Question",
  "bold-claim": "Bold claim",
  story: "Story",
  list: "List",
  none: "No words",
};

export interface InspirationCard {
  hook: InspirationHook;
  /** The first sentence, as said. */
  hookLine: string;
  /** Seconds until the first word; null when nothing is said. */
  speechStart: number | null;
  cutsInFirst3: number;
  textInFirst3: boolean;
  /** "Speaks at 0.2 s with a question, text on screen from the first frame, 2 cuts." */
  firstSeconds: string;
  cutsPerMinute: number;
  wordsPerMinute: number | null;
  /** "Bold white with a shadow, at the bottom, 2 words at a time", or "No captions". */
  captions: string;
  /** Share of the video that is not the speaker, 0..1; null when it could not be read. */
  broll: number | null;
  /** "Text that is not spoken shows in 12% of the frames read", or "None seen". */
  onScreenText: string;
  lengthSeconds: number;
}

export type CardKey = keyof InspirationCard;

/** The parts of a reading this needs: see VideoReading. */
export interface ReadingForCard {
  seconds: number;
  analysed: number;
  words: TimedWord[] | null;
  captions: CaptionReading;
  cuts: number;
  broll: number | null;
  cutTimes?: number[];
  textAt?: Array<{ time: number; text: boolean }>;
}

const QUESTION_START = /^(what|why|how|who|when|where|which|do|does|did|is|are|was|were|can|could|would|should|have|has|will|ever|ready|want)\b/i;
const LIST = /\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(ways|things|tips|steps|reasons|mistakes|tools|rules|lessons|ideas|habits|secrets|signs|apps|questions)\b|\b(here are|here's how|step one|first,|number one)\b/i;
const STORY = /^(so\s+)?(i|we|my|our|last|yesterday|when i|this morning|a year ago|years ago|in \d{4}|once)\b.*\b(was|were|had|did|went|got|started|quit|lost|made|built|found|decided|tried|spent|thought)\b/i;

/** The kind of hook, from its first sentence. A question first; then a list; then a story; else a bold claim. */
export function classifyInspirationHook(sentence: string): InspirationHook {
  const text = sentence.trim();
  if (!text) return "none";
  if (text.endsWith("?") || QUESTION_START.test(text)) return "question";
  if (LIST.test(text)) return "list";
  if (STORY.test(text)) return "story";
  return "bold-claim";
}

const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const POSITION_WORDS: Record<CaptionPosition, string> = { top: "at the top", center: "in the middle", bottom: "at the bottom" };

function captionWords(captions: CaptionReading): string {
  if (!captions.frames || captions.seen / captions.frames < 0.15) return "No captions";
  const parts: string[] = [];
  const look = [captions.weight === "bold" ? "Bold" : captions.weight === "regular" ? "Regular" : "", captions.color ? colourWord(captions.color) : ""].filter(Boolean).join(" ");
  parts.push(look || "Captions");
  if (captions.edge) parts[0] += captions.edge === "box" ? " on a box" : captions.edge === "outline" ? " with an outline" : " with a shadow";
  if (captions.position) parts.push(POSITION_WORDS[captions.position]);
  if (captions.wordsPerCaption) parts.push(`${plural(Math.round(captions.wordsPerCaption), "word")} at a time`);
  return parts.join(", ");
}

function colourWord(hex: string): string {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
  if ([r, g, b].some((n) => Number.isNaN(n))) return "";
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 30) return max > 200 ? "white" : max < 60 ? "black" : "grey";
  if (r >= g && r >= b) return g > 150 ? "yellow" : "red";
  if (g >= r && g >= b) return "green";
  return "blue";
}

/** Text frames with no word said within half a second: titles and labels, not captions. */
function unspokenText(textAt: ReadonlyArray<{ time: number; text: boolean }>, words: readonly TimedWord[]): number {
  if (!textAt.length) return 0;
  const near = (time: number) => words.some((word) => word.start - 0.5 <= time && time <= word.end + 0.5);
  return textAt.filter((frame) => frame.text && !near(frame.time)).length / textAt.length;
}

export function describeFirstSeconds(card: Pick<InspirationCard, "hook" | "speechStart" | "cutsInFirst3" | "textInFirst3">): string {
  const parts: string[] = [];
  parts.push(card.speechStart === null ? "No words in the first 3 s" : `Speaks at ${round(card.speechStart)} s${card.hook === "none" ? "" : ` with ${card.hook === "bold-claim" ? "a bold claim" : `a ${INSPIRATION_HOOK_LABEL[card.hook].toLowerCase()}`}`}`);
  parts.push(card.textInFirst3 ? "text on screen" : "no text on screen");
  parts.push(card.cutsInFirst3 ? plural(card.cutsInFirst3, "cut") : "no cut");
  return `${parts.join(", ")}.`;
}

export function cardFromReading(reading: ReadingForCard): InspirationCard {
  const words = reading.words ?? [];
  const hookLine = words.length ? firstSentence(words) : "";
  const hook = classifyInspirationHook(hookLine);
  const speechStart = words.length && words[0].start < 3 ? Math.max(0, words[0].start) : null;
  const cutTimes = reading.cutTimes ?? [];
  const textAt = reading.textAt ?? [];
  const minutes = Math.max(reading.analysed, 0.001) / 60;
  const unspoken = unspokenText(textAt, words);
  const card = {
    hook,
    hookLine,
    speechStart,
    cutsInFirst3: cutTimes.filter((time) => time < 3).length,
    textInFirst3: textAt.some((frame) => frame.time < 3 && frame.text),
  };
  return {
    ...card,
    firstSeconds: describeFirstSeconds(card),
    cutsPerMinute: round(reading.cuts / minutes),
    wordsPerMinute: words.length ? Math.round(words.length / minutes) : null,
    captions: captionWords(reading.captions),
    broll: reading.broll === null ? null : round(reading.broll, 2),
    onScreenText: unspoken >= 0.05 ? `Text that is not spoken shows in ${Math.round(unspoken * 100)}% of the frames read` : "None seen",
    lengthSeconds: round(reading.seconds),
  };
}

/** Check one hand edit. */
export function checkCardEdit(key: string, value: unknown): { value: InspirationCard[CardKey] } | { error: string } {
  const text = (max: number) => (typeof value === "string" && value.trim().length <= max ? { value: value.trim() } : { error: `${key} is text, up to ${max} characters.` });
  const number = (min: number, max: number) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? { value } : { error: `${key} is a number from ${min} to ${max}.` };
  switch (key) {
    case "hook":
      return typeof value === "string" && value in INSPIRATION_HOOK_LABEL ? { value: value as InspirationHook } : { error: "hook is question, bold-claim, story, list or none." };
    case "hookLine":
      return text(200);
    case "firstSeconds":
    case "captions":
    case "onScreenText":
      return text(200);
    case "speechStart":
      return value === null ? { value: null } : number(0, 3);
    case "cutsInFirst3":
      return number(0, 30);
    case "textInFirst3":
      return typeof value === "boolean" ? { value } : { error: "textInFirst3 is true or false." };
    case "cutsPerMinute":
      return number(0, 300);
    case "wordsPerMinute":
      return value === null ? { value: null } : number(0, 400);
    case "broll":
      return value === null ? { value: null } : number(0, 1);
    case "lengthSeconds":
      return number(0, 60 * 60);
    default:
      return { error: `There is no card field called ${key}.` };
  }
}

/** One line for a card in a list. */
export function cardLine(name: string, card: InspirationCard): string {
  return `${name}: ${INSPIRATION_HOOK_LABEL[card.hook].toLowerCase()} hook${card.hookLine ? ` (“${card.hookLine}”)` : ""}. ${card.firstSeconds} ${card.cutsPerMinute} cuts a minute${card.wordsPerMinute ? `, ${card.wordsPerMinute} words a minute` : ""}. Captions: ${card.captions}. Not the speaker: ${card.broll === null ? "not read" : `${Math.round(card.broll * 100)}%`}. On-screen text: ${card.onScreenText}. ${round(card.lengthSeconds)} s long.`;
}

/** What a version should do to open like this reference, without copying its words. */
export function hookStructure(card: InspirationCard): string {
  const kind = card.hook === "none" ? "no spoken line; the picture opens it" : card.hook === "bold-claim" ? "a bold claim" : `a ${INSPIRATION_HOOK_LABEL[card.hook].toLowerCase()}`;
  const start = card.speechStart === null ? "" : card.speechStart <= 0.5 ? ", said straight away" : `, said at about ${round(card.speechStart)} s`;
  const text = card.textInFirst3 ? ", with the line on screen as text" : "";
  const cuts = card.cutsInFirst3 ? `, ${plural(card.cutsInFirst3, "cut")} in the first 3 s` : "";
  return `Open with ${kind}${start}${text}${cuts}.`;
}

/* ------------------------------------------------------------------------------------- what to test next */

const STYLE_TO_BOARD: Record<StyleHook, InspirationHook | null> = { question: "question", "bold-claim": "bold-claim", number: "list", "straight-in": null };

export interface NextFromBoard {
  variable: TrialVariable;
  options: string[];
  reason: string;
}

/**
 * What to test next, from the board and past results. A pattern most references share, which the person's
 * style does not use and has not already settled in a test, comes first; otherwise the trial-reels suggestion.
 */
export function suggestFromBoard(
  cards: readonly InspirationCard[],
  style: Pick<StyleValues, "hook" | "cutsPerMinute"> | null,
  past: readonly PastTest[],
  preferences: readonly TrialPreference[],
): NextFromBoard {
  const settled = (variable: TrialVariable, option: string) =>
    preferences.some((p) => p.variable === variable && p.tests >= 2 && [p.better, p.worse].some((label) => label.toLowerCase() === option.toLowerCase()));
  const counts = new Map<InspirationHook, number>();
  for (const card of cards) if (card.hook !== "none") counts.set(card.hook, (counts.get(card.hook) ?? 0) + 1);
  const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const mine = style ? STYLE_TO_BOARD[style.hook] : null;
  if (top && top[1] * 2 >= cards.length && top[0] !== mine) {
    const theirs = INSPIRATION_HOOK_LABEL[top[0]];
    const yours = mine ? INSPIRATION_HOOK_LABEL[mine] : "Straight in";
    if (!settled("hook", theirs)) {
      return {
        variable: "hook",
        options: [theirs, yours],
        reason: `${top[1]} of your ${cards.length} references open with ${theirs.toLowerCase() === "bold claim" ? "a bold claim" : `a ${theirs.toLowerCase()}`}; your style opens ${yours === "Straight in" ? "straight in" : `with ${yours.toLowerCase()}`}. Test ${theirs} against ${yours}.`,
      };
    }
  }
  const late = cards.filter((card) => card.speechStart !== null && card.speechStart > 0.8).length;
  const early = cards.filter((card) => card.speechStart !== null && card.speechStart <= 0.3).length;
  if (cards.length >= 2 && early * 2 > cards.length && !settled("firstFrame", "Speaking")) {
    return { variable: "firstFrame", options: ["Speaking", "A beat first"], reason: `${early} of your ${cards.length} references start talking within 0.3 s. Test starting on a frame where you are already speaking.` };
  }
  if (cards.length >= 2 && late * 2 > cards.length && !settled("firstFrame", "Picture first")) {
    return { variable: "firstFrame", options: ["Picture first", "Speaking"], reason: `${late} of your ${cards.length} references let the picture run before anyone speaks. Test opening on a shot before the first word.` };
  }
  const withText = cards.filter((card) => card.textInFirst3).length;
  if (cards.length >= 2 && withText * 2 > cards.length && !settled("overlay", "Text on")) {
    return { variable: "overlay", options: ["Text on", "No text"], reason: `${withText} of your ${cards.length} references put text on screen in the first 3 s. Test the opening line shown as text against none.` };
  }
  const next = suggestNext(past, preferences);
  return { variable: next.variable, options: [], reason: cards.length ? `Your references do not point one way. ${next.reason}` : next.reason };
}

export function describeNext(next: NextFromBoard): string {
  return `Test ${VARIABLE_LABEL[next.variable].toLowerCase()} next${next.options.length ? ` (${next.options.join(" against ")})` : ""}. ${next.reason}`;
}
