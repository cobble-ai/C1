/**
 * No plan: draft one from the clips. Deterministic.
 *
 * The Talking clips in import order are split into sentences (a sentence ends at . ? ! or at a pause of
 * DRAFT_SENTENCE_PAUSE seconds). Repeated attempts at the same sentence are grouped with the matcher: a sentence
 * joins a group when the shorter of the two says at least DRAFT_SAME_COVERAGE of its words, in order, inside the
 * longer, and is either a start of it (a false start) or most of its length (another full attempt). Each group
 * becomes one line in the words of its last full attempt, with the style's default layout. The first is the Hook,
 * the last the End. Source: "drafted-from-clips".
 */
import { bestCoverage } from "./plan-match-align";
import { expandWord, normaliseText, normaliseWords, type MatchToken, type TimedWord } from "./plan-match-normalise";
import { makePlanLine, newPlanId } from "./plan-state";
import type { LayoutId, PlanLine, VideoPlan } from "./plan-types";

export const DRAFT_SENTENCE_PAUSE = 0.7;
export const DRAFT_SAME_COVERAGE = 0.8;
/** A shorter sentence that is not a start of the longer must be at least this share of its length to be another attempt. */
export const DRAFT_SAME_LENGTH = 0.6;
/** Sentences with fewer compared words than this are left out ("Okay.", "Um, right."). */
export const DRAFT_MIN_WORDS = 2;
/** Full attempt: says at least this share of the distinct words the group's attempts say. */
const FULL_SHARE = 0.9;

export interface DraftClip {
  readonly mediaId: string;
  /** Import order. */
  readonly order: number;
  readonly words: readonly TimedWord[];
  /** Taken for B-roll by its words alone: used only when one or two things are said in it. A room full of talk is not the script. */
  readonly quiet?: boolean;
}

/** More different sentences than this in a clip with little talk is other people talking. */
const QUIET_CLIP_LINES = 2;

export interface DraftSentence {
  readonly mediaId: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly tokens: readonly MatchToken[];
}

/**
 * Two- and three-word scraps that are never a line of the video: what the listener makes of a quiet room ("Thank you.",
 * "you you"), and what people say to themselves before they start (prompt 29: a founder's plan opened on "Thank you.").
 */
const SCRAP = /^(?:(?:thank you|thanks|oh|ok|okay|yeah|yes|no|right|so|um+|uh+|you|bye|hmm+|and|alright|sorry|cut|action|go)\b[\s,.!?…]*)+$|^(?:(?:oh |ok |okay )?(?:thank you|thanks)(?: so much| very much)?(?: for watching)?|let'?s go|here we go|one more(?: time)?|try again|are we (?:rolling|recording|good)|is it recording)[\s.!?…]*$/i;
/** A goodbye, tried a few ways ("See you tomorrow.", "See you at the launch."): one video says one. */
const GOODBYE = /^(?:and |so |okay,? |all right,? )?(?:see you|see ya|bye|goodbye|catch you|until (?:next|tomorrow)|thanks for watching)\b/i;
const GOODBYE_WORDS = 7;
const isGoodbye = (sentence: DraftSentence) => GOODBYE.test(sentence.text) && sentence.tokens.length <= GOODBYE_WORDS;

/** Words that hang on to the line before: "And four months ago" is a start of "Four months ago, I left school". */
const JOINER = new Set(["and", "but", "so", "then", "because"]);

const FILLER_START = /^(?:(?:um+|uh+|uhm|erm|er|ah|so|like|okay|ok)[,.]?\s+)+/i;

/** Words to sentences, by punctuation and pauses. */
export function splitSentences(mediaId: string, words: readonly TimedWord[]): DraftSentence[] {
  const out: DraftSentence[] = [];
  let current: TimedWord[] = [];
  const flush = () => {
    if (!current.length) return;
    const text = current.map((w) => w.text.trim()).filter(Boolean).join(" ").replace(/\s+([,.!?;:])/g, "$1").replace(/(\w)\s+-(\w)/g, "$1-$2");
    const tokens = normaliseWords(current);
    if (tokens.length >= DRAFT_MIN_WORDS && !SCRAP.test(text) && !/^\W*\*.*\*\W*$/.test(text)) out.push({ mediaId, text, start: current[0].start, end: current[current.length - 1].end, tokens });
    current = [];
  };
  words.forEach((word, i) => {
    if (!String(word.text ?? "").trim()) return;
    const prev = current[current.length - 1];
    if (prev && word.start - prev.end >= DRAFT_SENTENCE_PAUSE) flush();
    current.push(word);
    if (/[.!?…]["')\]]*$/.test(word.text.trim()) && i < words.length) flush();
  });
  flush();
  return out;
}

/** Distinct words of `a` found in `b`, over the distinct words of `a`. */
function distinctCoverage(a: readonly MatchToken[], b: readonly MatchToken[]): number {
  const want = new Set(a.map((t) => t.norm));
  const have = new Set(b.map((t) => t.norm));
  let n = 0;
  for (const w of want) if (have.has(w)) n++;
  return want.size ? n / want.size : 0;
}

/**
 * Whether two sentences are attempts at the same line: the shorter says most of its words, in order, inside the
 * longer (or all its distinct words with a stumble in between, "I film the screen, not my, I film the screen"), and
 * it is either a start of the longer (a false start; the longer may itself open with one) or most of its length.
 */
export function sameLine(a: readonly MatchToken[], b: readonly MatchToken[]): boolean {
  const bare = (tokens: readonly MatchToken[]) => (tokens.length > DRAFT_MIN_WORDS && JOINER.has(tokens[0].norm) ? tokens.slice(1) : tokens);
  const [short, long] = a.length <= b.length ? [bare(a), bare(b)] : [bare(b), bare(a)];
  if (short.length < DRAFT_MIN_WORDS) return false;
  const found = bestCoverage(
    short.map((t) => t.norm),
    long,
  );
  if (!found) return false;
  const similar = found.coverage >= DRAFT_SAME_COVERAGE || (found.coverage >= 0.5 && distinctCoverage(short, long) >= 0.9);
  if (!similar) return false;
  const isStart = found.firstToken <= Math.max(1, Math.floor(long.length / 3));
  return isStart || short.length >= long.length * DRAFT_SAME_LENGTH;
}

const SPOKEN_FILLER = /^(?:um+|uh+|uhm|erm|er|ah|hmm)[,.]?$/i;

/**
 * Takes restarts out of a sentence's words: fillers, then any run of up to five words said twice in a row keeps only
 * its second saying. "I built a, I built a habit tracker" → "I built a habit tracker"; "for, uh, for two" → "for two".
 */
export function dropRestarts(text: string): string {
  let words = text.split(/\s+/).filter((w) => w && !SPOKEN_FILLER.test(w));
  const key = (w: string) => expandWord(w).join(" ");
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < words.length; i++) {
      for (let n = Math.min(5, Math.floor((words.length - i) / 2)); n >= 1; n--) {
        const first = words.slice(i, i + n).map(key).join(" ");
        const second = words.slice(i + n, i + 2 * n).map(key).join(" ");
        if (first && first === second) {
          words = [...words.slice(0, i), ...words.slice(i + n)];
          changed = true;
          break outer;
        }
      }
    }
  }
  return words.join(" ");
}

/** Extra words: tokens said more than once beyond the line's own repeats (a rough count of restarts). */
const restarts = (tokens: readonly MatchToken[]) => tokens.length - normaliseText(dropRestarts(tokens.map((t) => t.norm).join(" "))).length;

/** The words a line shows: fillers off the front, a capital first letter, end punctuation kept. */
export function cleanLineText(text: string): string {
  let t = text.trim().replace(/^["“”']+(?=[^"“”]*$)/, "").replace(FILLER_START, "").replace(/^[,;:\s]+/, "").trim();
  if (!t) return "";
  t = t[0].toUpperCase() + t.slice(1);
  return t;
}

/** Broken off ("Tomorrow, I found out...", "My last startup,"), with a go at the same words that got to the end. */
function leftHanging(sentence: DraftSentence, all: readonly DraftSentence[]): boolean {
  if (/[^.][.!?]["')\]”’]*$/.test(sentence.text) || !/(?:\.\.\.|…|[,-])["'”’]*$/.test(sentence.text)) return false;
  const start = sentence.tokens.filter((token) => !JOINER.has(token.norm)).slice(0, 2).map((token) => token.norm).join(" ");
  return all.some((other) => other !== sentence && other.tokens.length > sentence.tokens.length && other.tokens.filter((token) => !JOINER.has(token.norm)).map((token) => token.norm).join(" ").startsWith(start) && /[.!?]["'”’]*$/.test(other.text) && !/\.\.\.$/.test(other.text));
}

export interface DraftOptions {
  /** The style's default layout; face-close when the style has none. */
  readonly defaultLayout?: LayoutId;
  readonly now?: number;
}

export function draftPlanFromClips(clips: readonly DraftClip[], options: DraftOptions = {}): VideoPlan {
  const layout = options.defaultLayout ?? "face-close";
  const said = [...clips].sort((a, b) => a.order - b.order).flatMap((c) => {
    const lines = splitSentences(c.mediaId, c.words);
    if (!c.quiet) return lines;
    const different = lines.filter((line, i) => !lines.slice(0, i).some((earlier) => sameLine(earlier.tokens, line.tokens)));
    return different.length <= QUIET_CLIP_LINES ? lines.filter((line) => line.text.split(" ").length > DRAFT_MIN_WORDS) : [];
  });
  const sentences = said.filter((sentence) => !leftHanging(sentence, said));
  const groups: DraftSentence[][] = [];
  for (const sentence of sentences) {
    const group = groups.find((g) => g.some((member) => sameLine(member.tokens, sentence.tokens) || (isGoodbye(member) && isGoodbye(sentence))));
    if (group) group.push(sentence);
    else groups.push([sentence]);
  }
  // It is said last, whichever clip it was filmed in.
  const goodbye = groups.findIndex((group) => group.every(isGoodbye));
  if (goodbye >= 0) {
    const [last] = groups.splice(goodbye, 1);
    groups.push(last.slice(-1));
  }
  const lines: PlanLine[] = groups
    .map((group) => {
      // A full attempt says nearly every distinct word the group says; of those, the one with fewest restarts, then the last.
      const all = group.flatMap((s) => s.tokens);
      const full = group.filter((s) => distinctCoverage(all, s.tokens) >= FULL_SHARE);
      const pool = full.length ? full : group;
      const fewest = Math.min(...pool.map((s) => restarts(s.tokens)));
      const best = pool.filter((s) => restarts(s.tokens) === fewest);
      return cleanLineText(dropRestarts(best[best.length - 1].text));
    })
    .filter(Boolean)
    .map((text, i, all) =>
      makePlanLine({
        text,
        role: i === 0 ? "hook" : i === all.length - 1 && all.length > 1 ? "end" : "line",
        layout,
        layoutSuggested: true,
        editedByPerson: false,
      }),
    );
  return { id: newPlanId("plan"), version: 1, source: "drafted-from-clips", lines, updatedAt: options.now ?? Date.now() };
}
