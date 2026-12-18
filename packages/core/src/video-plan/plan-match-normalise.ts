/**
 * Words as the plan matcher compares them: lowercase, no punctuation, numbers and number words the same
 * ("16" = "sixteen", "1,000" = "a thousand" = "one thousand"), common contractions the same ("that's" = "that is"),
 * fillers left out ("um", "uh", and "like" when it opens an utterance).
 *
 * The plan's text and a transcript go through the same steps, so whatever a rule does, it does to both sides.
 */
import { UTTERANCE_BREAK_SECONDS } from "./plan-match-constants";

/** A word with its time in the source media, as transcripts give them. */
export interface TimedWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** One compared word, with the time of the transcript word(s) it came from. */
export interface MatchToken {
  readonly norm: string;
  readonly start: number;
  readonly end: number;
  /** Index of the first and last source word it came from. */
  readonly from: number;
  readonly to: number;
}

const FILLERS = new Set(["um", "umm", "uh", "uhh", "uhm", "erm", "er", "ah", "hmm", "mm", "mhm", "eh"]);

const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES: Record<string, number> = { thousand: 1_000, million: 1_000_000, billion: 1_000_000_000 };

/** Words whose 's is "is" (or "us" for let's); on any other word 's is a possessive and only the apostrophe goes. */
const S_IS = new Set([
  "it", "that", "this", "there", "here", "what", "who", "where", "when", "how", "he", "she", "everything",
  "nothing", "something", "everyone", "someone", "that", "why",
]);

const WHOLE: Record<string, string> = {
  "can't": "can not", cannot: "can not", "won't": "will not", "shan't": "shall not", "ain't": "is not",
  "let's": "let us", gonna: "going to", wanna: "want to", gotta: "got to", "y'all": "you all", okay: "ok",
  "o'clock": "oclock", alright: "all right",
};

/** Splits one word into its expanded lowercase parts: "That's" → ["that", "is"], "don't" → ["do", "not"]. */
export function expandWord(raw: string): string[] {
  let word = raw.toLowerCase().replace(/[’‘`´]/g, "'");
  // Money and percent keep their meaning as words.
  const parts: string[] = [];
  const money = /^\$/.test(word.replace(/^[^\w$]+/, ""));
  const percent = /%/.test(word);
  word = word.replace(/[$%]/g, " ");
  // Hyphens and slashes join words: "habit-tracker" is "habit tracker", "twenty-one" is "twenty one".
  for (const piece of word.split(/[-–—/\s]+/)) {
    // Digits keep their decimal point and lose thousands commas: "1,000" → "1000", "2.5" → "2.5".
    let w = piece.replace(/^[^\w']+|[^\w']+$/g, "");
    if (/^\d[\d,]*(\.\d+)?$/.test(w)) {
      parts.push(w.replace(/,/g, ""));
      continue;
    }
    w = w.replace(/^'+|'+$/g, "");
    if (!w) continue;
    const whole = WHOLE[w];
    if (whole) {
      parts.push(...whole.split(" "));
      continue;
    }
    const m = /^([a-z]+)'([a-z]+)$/.exec(w);
    if (m) {
      const [, head, tail] = m;
      if (tail === "t" && head.endsWith("n")) parts.push(head.slice(0, -1), "not");
      else if (tail === "m") parts.push(head, "am");
      else if (tail === "re") parts.push(head, "are");
      else if (tail === "ve") parts.push(head, "have");
      else if (tail === "ll") parts.push(head, "will");
      else if (tail === "d") parts.push(head, "would");
      else if (tail === "s") parts.push(...(S_IS.has(head) ? [head, "is"] : [head + "s"]));
      else parts.push(head + tail);
      continue;
    }
    const plain = w.replace(/[^a-z0-9.]/g, "").replace(/\.+$/g, "").replace(/^\.+/, "");
    if (plain) parts.push(plain);
  }
  if (money && parts.length) parts.push("dollars");
  if (percent && parts.length) parts.push("percent");
  return parts;
}

interface Raw {
  norm: string;
  start: number;
  end: number;
  from: number;
  to: number;
  /** Starts an utterance: the first word, after a pause, or after a sentence end. */
  opens: boolean;
}

const isNumberWord = (w: string) => w in ONES || w in TENS || w === "hundred" || w in SCALES;
const isDigits = (w: string) => /^\d+(\.\d+)?$/.test(w);

/**
 * Joins runs of number words (and digits followed by a scale word) into one token of digits:
 * "one thousand" → "1000", "a thousand" → "1000", "twenty six" → "26", "1.5 million" → "1500000".
 * A run that cannot continue ("twenty twenty") becomes two numbers.
 */
function joinNumbers(tokens: Raw[]): Raw[] {
  const out: Raw[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    const next = tokens[i + 1];
    const startsNumber =
      isNumberWord(t.norm) ||
      (isDigits(t.norm) && next !== undefined && (next.norm === "hundred" || next.norm in SCALES)) ||
      ((t.norm === "a" || t.norm === "an") && next !== undefined && (next.norm === "hundred" || next.norm in SCALES));
    if (!startsNumber) {
      out.push(t);
      i++;
      continue;
    }
    let total = 0;
    let current = 0;
    let j = i;
    let any = false;
    while (j < tokens.length) {
      const w = tokens[j].norm;
      if (j === i && (w === "a" || w === "an")) {
        current = 1;
        j++;
        continue;
      }
      if (j === i && isDigits(w)) {
        current = Number(w);
        any = true;
        j++;
        continue;
      }
      if (w === "and" && any && j + 1 < tokens.length && isNumberWord(tokens[j + 1].norm) && current % 100 === 0 && current + total > 0) {
        j++;
        continue;
      }
      if (w in ONES) {
        const v = ONES[w];
        const low = current % 100;
        if (v < 10 ? low % 10 !== 0 || (low >= 10 && low < 20) : low !== 0) break;
        current += v;
      } else if (w in TENS) {
        if (current % 100 !== 0) break;
        current += TENS[w];
      } else if (w === "hundred") {
        if (current >= 10 && current % 100 !== 0) break;
        current = (current === 0 ? 1 : current) * 100;
      } else if (w in SCALES) {
        total += (current === 0 ? 1 : current) * SCALES[w];
        current = 0;
      } else break;
      any = true;
      j++;
    }
    if (!any || j === i) {
      out.push(t);
      i++;
      continue;
    }
    const last = tokens[j - 1];
    out.push({ norm: String(Math.round((total + current) * 1000) / 1000), start: t.start, end: last.end, from: t.from, to: last.to, opens: t.opens });
    i = j;
  }
  return out;
}

/**
 * Transcript words (or plain text, see `normaliseText`) to compared tokens, each carrying the time of the words
 * it came from. Fillers are dropped; numbers joined; contractions expanded.
 */
export function normaliseWords(words: readonly TimedWord[]): MatchToken[] {
  const raw: Raw[] = [];
  let previousEnd = -Infinity;
  let previousClosed = true;
  words.forEach((word, index) => {
    const text = String(word.text ?? "").trim();
    if (!text) return;
    const opens = previousClosed || word.start - previousEnd >= UTTERANCE_BREAK_SECONDS;
    const parts = expandWord(text);
    parts.forEach((norm, k) => raw.push({ norm, start: word.start, end: word.end, from: index, to: index, opens: opens && k === 0 }));
    if (parts.length) {
      previousEnd = word.end;
      previousClosed = /[.!?…]["')\]]*$/.test(text);
    }
  });
  const joined = joinNumbers(raw);
  const out: MatchToken[] = [];
  joined.forEach((t, k) => {
    if (FILLERS.has(t.norm)) return;
    // "like" opening an utterance ("Like, I built…") is a filler; inside a sentence it is a word.
    if (t.norm === "like" && (t.opens || (k > 0 && FILLERS.has(joined[k - 1].norm)))) return;
    out.push({ norm: t.norm, start: t.start, end: t.end, from: t.from, to: t.to });
  });
  return out;
}

/** A line's text as compared tokens (no times). */
export function normaliseText(text: string): string[] {
  const words = text
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => ({ text: w, start: i, end: i + 1 }));
  return normaliseWords(words).map((t) => t.norm);
}

/** Similarity of two compared words, 0..1: exact 1, a plural or near spelling less, otherwise 0. */
export function wordSimilarity(a: string, b: string, minLength: number, minSimilarity: number, fuzzyWorth: number): number {
  if (a === b) return 1;
  if (a.length < minLength || b.length < minLength) {
    return a + "s" === b || b + "s" === a ? fuzzyWorth : 0;
  }
  if (/^\d/.test(a) || /^\d/.test(b)) return 0;
  const d = editDistance(a, b);
  const sim = 1 - d / Math.max(a.length, b.length);
  return sim >= minSimilarity ? fuzzyWorth : 0;
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}
