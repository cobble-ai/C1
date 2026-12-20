/**
 * Gaps (prompt 17): a fact the agent does not know about the person, left in a line instead of made up. The line's
 * words hold a token in square brackets, "I lost [how many?] users", and the line's `gaps` list says what to ask
 * (a few words, with 2 or 3 short answers). Answering fills the token with the person's words.
 *
 * Square brackets are never spoken: a stage direction like "[laughs]" is not a gap (no question, no "?"), but it is
 * not said either. So everything that compares the plan with what was said, or builds the cut from it, reads the line
 * through `spokenText`, and no bracketed text ever reaches the cut builder, the matcher or the plan check.
 */
import type { PlanLine, VideoPlan } from "./plan-types";

export interface PlanGap {
  readonly id: string;
  /** The words inside the brackets, as written in the line: "how many?". */
  readonly label: string;
  /** The tiny question, a few words: "How many people got lost there?". */
  readonly question?: string;
  /** 2 or 3 very short answers: "A few", "About half", "Most". */
  readonly options?: readonly string[];
}

export interface GapToken {
  readonly label: string;
  readonly start: number;
  readonly end: number;
}

/** One bracketed token: no brackets or line breaks inside, at most 60 characters. */
const TOKEN = /\[([^[\]\n]{1,60})\]/g;

export function bracketTokens(text: string): GapToken[] {
  const out: GapToken[] = [];
  for (const m of text.matchAll(TOKEN)) out.push({ label: m[1].trim(), start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  return out;
}

/** A token is a gap when the line lists it, or when it asks something (ends with "?"). */
export function isGapToken(label: string, gaps: readonly PlanGap[] = []): boolean {
  const l = label.trim();
  return l.endsWith("?") || gaps.some((g) => g.label.trim() === l);
}

export interface OpenGap extends GapToken {
  readonly id: string;
  readonly question: string;
  readonly options: readonly string[];
}

const slug = (label: string) => label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 24) || "gap";

/** The gaps still open in a line, in order, with their question (the label itself when none was given). */
export function openGaps(line: Pick<PlanLine, "id" | "text" | "gaps">): OpenGap[] {
  const listed = line.gaps ?? [];
  return bracketTokens(line.text ?? "")
    .filter((token) => isGapToken(token.label, listed))
    .map((token, index) => {
      const gap = listed.find((g) => g.label.trim() === token.label);
      const question = gap?.question?.trim() || token.label.charAt(0).toUpperCase() + token.label.slice(1);
      return { ...token, id: gap?.id ?? `${line.id}:${slug(token.label)}:${index}`, question, options: gap?.options ?? [] };
    });
}

export function openGapCount(lines: readonly Pick<PlanLine, "id" | "text" | "gaps">[]): number {
  return lines.reduce((sum, line) => sum + openGaps(line).length, 0);
}

/**
 * An answer chip reads "Talking to users"; in the middle of a sentence it reads "talking to users". Kept as typed: "I",
 * "I'm", words in capitals (AI, MRR), words with a capital inside (iPhone, TikTok), and one-word answers that are not
 * plain words people capitalise only at the start (so "Stripe" stays; "Two", "Nobody" and "Four" do not).
 */
const PLAIN_FIRST = /^(a|an|the|some|no|nobody|none|all|most|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|a few|few|many|hundreds|thousands|dozens|about|around|almost|over|under|just|only|never|always|yes|not)$/i;
function midSentenceLower(words: string): boolean {
  const first = words.split(/\s+/)[0];
  if (/^I('|$)/.test(first) || first === first.toUpperCase() || /.[A-Z]/.test(first)) return false;
  if (!/^[A-Z]/.test(first)) return false;
  return words.includes(" ") || PLAIN_FIRST.test(first);
}

/**
 * Put the person's answer where the gap was. A gap at the start of a sentence starts with a capital. The gap's entry
 * goes from the list. Returns the line unchanged when the gap is not in it.
 */
export function fillGap<L extends Pick<PlanLine, "id" | "text" | "gaps">>(line: L, gapIdOrLabel: string, answer: string): L {
  const gap = openGaps(line).find((g) => g.id === gapIdOrLabel || g.label === gapIdOrLabel);
  if (!gap) return line;
  const before = line.text.slice(0, gap.start);
  const after = line.text.slice(gap.end);
  let words = answer.trim().replace(/[.!?]+$/, "");
  const sentenceStart = /(^|[.!?])\s*$/.test(before);
  if (sentenceStart && words) words = words.charAt(0).toUpperCase() + words.slice(1);
  else if (words && midSentenceLower(words)) words = words.charAt(0).toLowerCase() + words.slice(1);
  const text = `${before}${words}${after}`.replace(/\s{2,}/g, " ").replace(/\s+([,.!?;:])/g, "$1").trim();
  const gaps = (line.gaps ?? []).filter((g) => g.label.trim() !== gap.label);
  const next = { ...line, text } as L & { gaps?: readonly PlanGap[] };
  if (gaps.length) next.gaps = gaps;
  else delete next.gaps;
  return next;
}

/** The words that are said: every bracketed token taken out, the spaces and punctuation around it tidied. */
export function spokenText(text: string): string {
  if (!text.includes("[")) return text;
  return text.replace(TOKEN, " ").replace(/\s{2,}/g, " ").replace(/\s+([,.!?;:])/g, "$1").trim();
}

/** The line as the matcher, the cut builder and the plan check read it: spoken words only, no gap list. */
export function spokenLine<L extends Pick<PlanLine, "text" | "gaps">>(line: L): L {
  if (!line.text.includes("[") && !line.gaps) return line;
  const { gaps: _gaps, ...rest } = line as L & { gaps?: unknown };
  return { ...(rest as L), text: spokenText(line.text) };
}

export function spokenPlan(plan: VideoPlan): VideoPlan {
  return plan.lines.some((l) => l.text.includes("[") || l.gaps) ? { ...plan, lines: plan.lines.map(spokenLine) } : plan;
}

/** Problems with a line's gap list, in plain words; null when it is fine. */
export function gapListProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return "gaps must be a list.";
  for (const gap of value) {
    if (!gap || typeof gap !== "object") return "Each gap must be an object.";
    const g = gap as Record<string, unknown>;
    if (typeof g.id !== "string" || !g.id) return "Each gap needs an id.";
    if (typeof g.label !== "string" || !g.label.trim()) return "Each gap needs its label, the words inside the brackets.";
    if (g.question !== undefined && typeof g.question !== "string") return "A gap's question must be text.";
    if (g.options !== undefined && (!Array.isArray(g.options) || g.options.some((o) => typeof o !== "string"))) return "A gap's options must be a list of short answers.";
  }
  return null;
}
