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
import { normaliseWords, type MatchToken, type TimedWord } from "./plan-match-normalise";
import { makePlanLine, newPlanId } from "./plan-state";
import type { LayoutId, PlanLine, VideoPlan } from "./plan-types";

export const DRAFT_SENTENCE_PAUSE = 0.7;
export const DRAFT_SAME_COVERAGE = 0.8;
/** A shorter sentence that is not a start of the longer must be at least this share of its length to be another attempt. */
export const DRAFT_SAME_LENGTH = 0.6;
/** Sentences with fewer compared words than this are left out ("Okay.", "Um, right."). */
export const DRAFT_MIN_WORDS = 2;
/** Full attempt: at least this share of the group's longest attempt. */
const FULL_SHARE = 0.9;

export interface DraftClip {
  readonly mediaId: string;
  /** Import order. */
  readonly order: number;
  readonly words: readonly TimedWord[];
}

export interface DraftSentence {
  readonly mediaId: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly tokens: readonly MatchToken[];
}

const FILLER_START = /^(?:(?:um+|uh+|uhm|erm|er|ah|so|like|okay|ok)[,.]?\s+)+/i;

/** Words to sentences, by punctuation and pauses. */
export function splitSentences(mediaId: string, words: readonly TimedWord[]): DraftSentence[] {
  const out: DraftSentence[] = [];
  let current: TimedWord[] = [];
  const flush = () => {
    if (!current.length) return;
    const text = current.map((w) => w.text.trim()).filter(Boolean).join(" ").replace(/\s+([,.!?;:])/g, "$1");
    const tokens = normaliseWords(current);
    if (tokens.length >= DRAFT_MIN_WORDS) out.push({ mediaId, text, start: current[0].start, end: current[current.length - 1].end, tokens });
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

/** Whether two sentences are attempts at the same line. */
export function sameLine(a: readonly MatchToken[], b: readonly MatchToken[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < DRAFT_MIN_WORDS) return false;
  const found = bestCoverage(
    short.map((t) => t.norm),
    long,
  );
  if (!found || found.coverage < DRAFT_SAME_COVERAGE) return false;
  const isStart = found.firstToken <= 1;
  return isStart || short.length >= long.length * DRAFT_SAME_LENGTH;
}

/** The words a line shows: fillers off the front, a capital first letter, end punctuation kept. */
export function cleanLineText(text: string): string {
  let t = text.trim().replace(FILLER_START, "").replace(/^[,;:\s]+/, "").trim();
  if (!t) return "";
  t = t[0].toUpperCase() + t.slice(1);
  return t;
}

export interface DraftOptions {
  /** The style's default layout; face-close when the style has none. */
  readonly defaultLayout?: LayoutId;
  readonly now?: number;
}

export function draftPlanFromClips(clips: readonly DraftClip[], options: DraftOptions = {}): VideoPlan {
  const layout = options.defaultLayout ?? "face-close";
  const sentences = [...clips].sort((a, b) => a.order - b.order).flatMap((c) => splitSentences(c.mediaId, c.words));
  const groups: DraftSentence[][] = [];
  for (const sentence of sentences) {
    const group = groups.find((g) => g.some((member) => sameLine(member.tokens, sentence.tokens)));
    if (group) group.push(sentence);
    else groups.push([sentence]);
  }
  const lines: PlanLine[] = groups
    .map((group) => {
      const longest = Math.max(...group.map((s) => s.tokens.length));
      const full = group.filter((s) => s.tokens.length >= longest * FULL_SHARE);
      return cleanLineText(full[full.length - 1].text);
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
