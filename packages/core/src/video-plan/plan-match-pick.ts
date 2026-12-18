/**
 * Which attempt a line uses, and the line's status.
 *
 * Pick:
 *   - a complete attempt (≥ 90% of the line's words in order) beats a partial one;
 *   - among complete ones, fewer false starts beats more, then the higher score;
 *   - scores within SCORE_TIE are equal, and then the last attempt wins (the playbook rule);
 *   - attempts are whole spans; two are never stitched.
 * Status:
 *   - matched: the pick is complete and no other complete attempt is a close call;
 *   - choose:  another complete attempt is within CHOOSE_MARGIN and comes later (the cleaner attempt is not the
 *              last one, so the rules disagree), or only a partial attempt of at least PARTIAL_OFFER_COVERAGE exists;
 *   - missing: nothing reaches the thresholds.
 */
import type { Attempt } from "./plan-match-align";
import {
  CHOOSE_CONFIDENCE_FACTOR,
  CHOOSE_MARGIN,
  PARTIAL_OFFER_COVERAGE,
  SCORE_TIE,
} from "./plan-match-constants";
import type { MatchStatus } from "./plan-types";

/** An attempt in a particular clip. `clipOrder` is the clip's import order, so "last" works across clips. */
export interface Candidate extends Attempt {
  readonly mediaId: string;
  readonly clipOrder: number;
}

/** Later in the shoot: later clip, then later in the clip. */
export function isLater(a: Candidate, b: Candidate): boolean {
  return a.clipOrder !== b.clipOrder ? a.clipOrder > b.clipOrder : a.sourceIn > b.sourceIn;
}

/** Ordering for the list (not the pick): complete first, fewer false starts, higher score, later. */
function listOrder(a: Candidate, b: Candidate): number {
  if (a.complete !== b.complete) return a.complete ? -1 : 1;
  if (a.complete && a.falseStarts !== b.falseStarts) return a.falseStarts - b.falseStarts;
  if (Math.abs(a.score - b.score) > 1e-9) return b.score - a.score;
  return isLater(a, b) ? -1 : isLater(b, a) ? 1 : 0;
}

/** The attempt a line uses, or undefined when there is none. */
export function pickAttempt(candidates: readonly Candidate[]): Candidate | undefined {
  if (candidates.length === 0) return undefined;
  const complete = candidates.filter((c) => c.complete);
  if (complete.length) {
    const fewest = Math.min(...complete.map((c) => c.falseStarts));
    const pool = complete.filter((c) => c.falseStarts === fewest);
    const top = Math.max(...pool.map((c) => c.score));
    const tied = pool.filter((c) => c.score >= top - SCORE_TIE - 1e-9);
    return tied.reduce((a, b) => (isLater(b, a) ? b : a));
  }
  return [...candidates].sort((a, b) => {
    if (Math.abs(a.coverage - b.coverage) > SCORE_TIE) return b.coverage - a.coverage;
    if (Math.abs(a.score - b.score) > SCORE_TIE) return b.score - a.score;
    return isLater(a, b) ? -1 : 1;
  })[0];
}

/** Candidates with the pick first, then the rest in list order. */
export function rankCandidates(candidates: readonly Candidate[]): Candidate[] {
  const pick = pickAttempt(candidates);
  if (!pick) return [];
  return [pick, ...candidates.filter((c) => c !== pick).sort(listOrder)];
}

export interface LineVerdict {
  readonly status: MatchStatus;
  /** Ranked; the first is the pick (absent when missing and nothing was offered). */
  readonly ranked: readonly Candidate[];
  readonly pick?: Candidate;
  readonly confidence: number;
}

/** The status of a line from its candidates (already free of spans other lines use). */
export function judgeLine(candidates: readonly Candidate[]): LineVerdict {
  const ranked = rankCandidates(candidates);
  const pick = ranked[0];
  if (!pick) return { status: "missing", ranked, confidence: 0 };
  if (!pick.complete) {
    if (pick.coverage >= PARTIAL_OFFER_COVERAGE - 1e-9) {
      return { status: "choose", ranked, pick, confidence: pick.score * CHOOSE_CONFIDENCE_FACTOR };
    }
    return { status: "missing", ranked, confidence: 0 };
  }
  const close = ranked.slice(1).some((c) => c.complete && isLater(c, pick) && Math.abs(pick.score - c.score) <= CHOOSE_MARGIN + 1e-9 && Math.abs(pick.score - c.score) > SCORE_TIE);
  // A later complete attempt with more false starts is close when its score is within the margin, even if tied.
  const closeStumble = ranked.slice(1).some((c) => c.complete && isLater(c, pick) && c.falseStarts > pick.falseStarts && pick.score - c.score <= CHOOSE_MARGIN + 1e-9);
  if (close || closeStumble) return { status: "choose", ranked, pick, confidence: pick.score * CHOOSE_CONFIDENCE_FACTOR };
  return { status: "matched", ranked, pick, confidence: pick.score };
}
