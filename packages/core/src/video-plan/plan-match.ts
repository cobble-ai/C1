/**
 * Matches a video plan to the clips: for each line, every span in every Talking clip that says it, the one the line
 * uses, and its status (matched, choose, missing); then the picture its layout needs. Pure and deterministic.
 *
 *   - A clip can serve several lines; one span is never used for two lines. When two lines want overlapping spans,
 *     the line that says more of its words there keeps it, and the other looks again without it.
 *   - Anything the person chose (`chosenBy: "person"`, `pictureChosenBy: "person"`) is never moved, and its span is
 *     taken before anything else.
 *   - `onlyLineIds` re-matches just those lines (editing a line's text); every other line keeps its match.
 *   - Every clip no line uses is listed in `unused`. A Missing line stays in the plan.
 */
import { spokenLine } from "./plan-gaps";
import { findAttempts } from "./plan-match-align";
import { MAX_CANDIDATES } from "./plan-match-constants";
import { normaliseText, normaliseWords, type MatchToken, type TimedWord } from "./plan-match-normalise";
import { judgeLine, pickAttempt, type Candidate } from "./plan-match-pick";
import { matchPictures, needsPicture, type PictureClip, type PictureRequest } from "./plan-picture";
import type { ClipKind, ClipSpan, LineMatch, PictureStatus, PlanLine } from "./plan-types";

export interface MatchClip {
  readonly mediaId: string;
  readonly name: string;
  readonly kind: ClipKind;
  /** Seconds. */
  readonly duration: number;
  /** Import order: "the last attempt" means the latest clip, then the latest time in it. */
  readonly order: number;
  /** Talking clips: the transcript's words (source seconds). */
  readonly words?: readonly TimedWord[];
  /** Screen and B-roll clips: a one-line description, when an agent wrote one. */
  readonly description?: string;
  /** B-roll: where something happens in it (seconds), when that is known. */
  readonly startsAt?: number;
}

export interface MatchPlanInput {
  readonly lines: readonly PlanLine[];
  readonly clips: readonly MatchClip[];
  readonly previous?: readonly LineMatch[];
  /** Re-match only these lines; the others keep their previous match. */
  readonly onlyLineIds?: readonly string[];
}

export interface MatchPlanResult {
  /** One per line, in plan order. */
  readonly matches: LineMatch[];
  /** Media ids no line uses, in import order. */
  readonly unused: string[];
}

const tokenCache = new WeakMap<readonly TimedWord[], MatchToken[]>();
function tokensOf(words: readonly TimedWord[]): MatchToken[] {
  let tokens = tokenCache.get(words);
  if (!tokens) {
    tokens = normaliseWords(words);
    tokenCache.set(words, tokens);
  }
  return tokens;
}

interface Claim {
  readonly lineId: string;
  readonly span: ClipSpan;
}

const OVERLAP_SECONDS = 0.05;
export function spansOverlap(a: ClipSpan, b: ClipSpan): boolean {
  return a.mediaId === b.mediaId && Math.min(a.sourceOut, b.sourceOut) - Math.max(a.sourceIn, b.sourceIn) > OVERLAP_SECONDS;
}

const spanOf = (c: Candidate): ClipSpan => ({ mediaId: c.mediaId, sourceIn: round(c.sourceIn), sourceOut: round(c.sourceOut), score: round(c.score) });
const round = (n: number) => Math.round(n * 1000) / 1000;

/** Every attempt at a line in every clip with words (a long clip with one line in it is B-roll by kind, and still says the line). */
export function lineCandidates(text: string, clips: readonly MatchClip[]): Candidate[] {
  const line = normaliseText(text);
  if (!line.length) return [];
  const out: Candidate[] = [];
  for (const clip of clips) {
    if (!clip.words?.length) continue;
    for (const attempt of findAttempts(line, tokensOf(clip.words))) out.push({ ...attempt, mediaId: clip.mediaId, clipOrder: clip.order });
  }
  return out;
}

export function matchPlan(input: MatchPlanInput): MatchPlanResult {
  const { clips } = input;
  // Bracketed words (gaps, stage directions) are never said: match the spoken words only.
  const lines = input.lines.map(spokenLine);
  const previous = new Map((input.previous ?? []).map((m) => [m.lineId, m]));
  const only = input.onlyLineIds ? new Set(input.onlyLineIds) : null;
  const lineIds = new Set(lines.map((l) => l.id));

  /** Lines whose speech match is kept as it is: the person's choice, or not being re-matched. */
  const keptSpeech = new Map<string, LineMatch>();
  for (const line of lines) {
    const prev = previous.get(line.id);
    if (!prev) continue;
    if (prev.chosenBy === "person" || (only && !only.has(line.id))) keptSpeech.set(line.id, prev);
  }
  const claims: Claim[] = [];
  for (const [lineId, m] of keptSpeech) if (m.speech) claims.push({ lineId, span: m.speech });

  // Candidates for every line being matched.
  const pending = lines.filter((l) => !keptSpeech.has(l.id) && normaliseText(l.text).length > 0);
  const candidates = new Map<string, Candidate[]>(pending.map((l) => [l.id, lineCandidates(l.text, clips)]));
  const freeFor = (lineId: string, list: readonly Candidate[]) =>
    list.filter((c) => !claims.some((claim) => claim.lineId !== lineId && spansOverlap(claim.span, spanOf(c))));

  // Greedy: the line whose pick is strongest claims it first (complete beats partial, then words said × score).
  const open = new Set(pending.map((l) => l.id));
  while (open.size) {
    let bestLine: string | null = null;
    let bestPick: Candidate | undefined;
    let bestPriority = -Infinity;
    for (const id of open) {
      const pick = pickAttempt(freeFor(id, candidates.get(id) ?? []));
      const priority = pick ? (pick.complete ? 1e6 : 0) + pick.matched * pick.score : -1;
      if (priority > bestPriority) {
        bestPriority = priority;
        bestLine = id;
        bestPick = pick;
      }
    }
    if (bestLine === null) break;
    open.delete(bestLine);
    if (bestPick) claims.push({ lineId: bestLine, span: spanOf(bestPick) });
  }

  // Speech per line.
  interface Speech {
    status: LineMatch["status"];
    speech?: ClipSpan;
    candidates: ClipSpan[];
    confidence: number;
  }
  const speech = new Map<string, Speech>();
  for (const line of pending) {
    // Spans other lines claimed are gone; this line's own pick is still there and is still its best.
    const verdict = judgeLine(freeFor(line.id, candidates.get(line.id) ?? []));
    const pick = verdict.status === "missing" ? undefined : verdict.pick;
    speech.set(line.id, {
      status: verdict.status,
      speech: pick ? spanOf(pick) : undefined,
      candidates: verdict.ranked.slice(0, MAX_CANDIDATES).map(spanOf),
      confidence: round(verdict.confidence),
    });
  }

  // Pictures, in plan order.
  const pictureClips: PictureClip[] = clips
    .filter((c) => c.kind !== "talking")
    .map((c) => ({ mediaId: c.mediaId, name: c.name, kind: c.kind, duration: c.duration, description: c.description, startsAt: c.kind === "broll" ? c.startsAt : undefined }));
  const fixedPictures = new Map<string, { picture?: ClipSpan; status: PictureStatus; chosenBy: "cobble" | "person" }>();
  for (const line of lines) {
    const prev = previous.get(line.id);
    if (!prev || !needsPicture(line.layout)) continue;
    const keep = prev.pictureChosenBy === "person" || (only && !only.has(line.id));
    if (keep && prev.pictureStatus) fixedPictures.set(line.id, { picture: prev.picture, status: prev.pictureStatus, chosenBy: prev.pictureChosenBy ?? "cobble" });
  }
  const requests: PictureRequest[] = lines
    .filter((l) => needsPicture(l.layout))
    .map((l) => {
      const s = speech.get(l.id)?.speech ?? keptSpeech.get(l.id)?.speech;
      return { lineId: l.id, layout: l.layout, text: l.text, shotNote: l.shotNote, seconds: s ? s.sourceOut - s.sourceIn : undefined };
    });
  const pictures = matchPictures(requests, pictureClips, fixedPictures);

  const matches: LineMatch[] = lines.map((line) => {
    const kept = keptSpeech.get(line.id);
    const pic = pictures.get(line.id);
    const picturePart = needsPicture(line.layout)
      ? {
          ...(pic?.picture ? { picture: pic.picture } : {}),
          pictureStatus: pic?.status ?? ("needs-pick" as PictureStatus),
          ...(pic?.chosenBy === "person" ? { pictureChosenBy: "person" as const } : {}),
        }
      : {};
    if (kept) {
      const { picture: _p, pictureStatus: _s, pictureChosenBy: _c, ...rest } = kept;
      return { ...rest, ...picturePart };
    }
    const s = speech.get(line.id);
    if (!s) {
      // No words to say (a silent shot): it stands on its picture.
      const hasPicture = Boolean(pic?.picture);
      return { lineId: line.id, status: hasPicture ? "matched" : "missing", candidates: [], confidence: hasPicture ? 1 : 0, chosenBy: "cobble", ...picturePart };
    }
    return {
      lineId: line.id,
      status: s.status,
      ...(s.speech ? { speech: s.speech } : {}),
      candidates: s.candidates,
      confidence: s.confidence,
      chosenBy: "cobble",
      ...picturePart,
    };
  });

  return { matches: matches.filter((m) => lineIds.has(m.lineId)), unused: unusedMedia(matches, clips.map((c) => c.mediaId)) };
}

/** Media ids no line uses: not as its speech, its picture, or an attempt it is still choosing between. */
export function unusedMedia(matches: readonly LineMatch[], mediaIds: readonly string[]): string[] {
  const used = new Set<string>();
  for (const m of matches) {
    if (m.speech) used.add(m.speech.mediaId);
    if (m.picture) used.add(m.picture.mediaId);
    if (m.status === "choose") m.candidates.slice(0, 2).forEach((c) => used.add(c.mediaId));
  }
  return mediaIds.filter((id) => !used.has(id));
}

/** "4 matched · 1 needs you · 1 missing": the counts behind it. Lines needing a picture pick count as needing you. */
export function matchCounts(matches: readonly LineMatch[]): { matched: number; needsYou: number; missing: number } {
  let matched = 0;
  let needsYou = 0;
  let missing = 0;
  for (const m of matches) {
    if (m.status === "missing") missing++;
    else if (m.status === "choose" || m.pictureStatus === "needs-pick") needsYou++;
    else matched++;
  }
  return { matched, needsYou, missing };
}
