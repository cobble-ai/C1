/**
 * Local alignment of one plan line against one clip's transcript (Smith-Waterman over words), repeated so every
 * attempt at the line in the clip comes out as its own span. A span runs from the first matched word's start to
 * the last matched word's end.
 *
 * Score of an attempt = coverage × order × closeness:
 *   coverage   the line's words it says, in order (a near spelling counts FUZZY_WORTH), over the line's words;
 *   order      the line's words it says in order, over the line's words found anywhere in the span (a clause said
 *              in another order lowers it);
 *   closeness  the span's words that belong to the line, over all its words, lowered by long silences inside.
 */
import {
  ALIGN_DELETE,
  ALIGN_INSERT,
  ALIGN_MATCH,
  ALIGN_MISMATCH,
  ALIGN_PAUSE_COST_PER_SECOND,
  ALIGN_PAUSE_FREE_SECONDS,
  ALIGN_PAUSE_MAX_COST,
  CANDIDATE_MIN_COVERAGE,
  CANDIDATE_MIN_WORDS,
  CLOSENESS_PAUSE_FREE_SECONDS,
  CLOSENESS_PAUSE_SCALE_SECONDS,
  COMPLETE_COVERAGE,
  FUZZY_MIN_LENGTH,
  FUZZY_MIN_SIMILARITY,
  FUZZY_WORTH,
  IN_PLACE_MAX_GAP_SECONDS,
  IN_PLACE_MAX_WORDS,
  IN_PLACE_MIN_SIMILARITY,
  MAX_ATTEMPTS_PER_CLIP,
} from "./plan-match-constants";
import { editDistance, wordSimilarity, type MatchToken } from "./plan-match-normalise";

export interface Attempt {
  /** Token indexes (inclusive) of the first and last matched word. */
  readonly firstToken: number;
  readonly lastToken: number;
  /** Seconds in the source media. */
  readonly sourceIn: number;
  readonly sourceOut: number;
  /** Line words said in order (a near spelling counts less). */
  readonly matched: number;
  readonly lineWords: number;
  readonly coverage: number;
  readonly order: number;
  readonly closeness: number;
  readonly score: number;
  /** Repeats inside the span: runs of extra words that say the line's own words again ("for, uh, for"). */
  readonly falseStarts: number;
  /** Words inside the span that are not the line's. */
  readonly extraWords: number;
  readonly complete: boolean;
}

const sim = (a: string, b: string) => wordSimilarity(a, b, FUZZY_MIN_LENGTH, FUZZY_MIN_SIMILARITY, FUZZY_WORTH);

/** Cost of the silence before token j (between j-1 and j). */
function pauseCost(tokens: readonly MatchToken[], j: number): number {
  if (j <= 0) return 0;
  const gap = tokens[j].start - tokens[j - 1].end;
  return Math.min(ALIGN_PAUSE_MAX_COST, Math.max(0, gap - ALIGN_PAUSE_FREE_SECONDS) * ALIGN_PAUSE_COST_PER_SECOND);
}

const enum Move {
  None = 0,
  Diag = 1,
  Insert = 2,
  Delete = 3,
  /** One line word = two transcript words ("backend" / "back end"). */
  JoinT = 4,
  /** Two line words = one transcript word. */
  JoinL = 5,
}

interface Best {
  score: number;
  i: number;
  j: number;
  /** Absolute token offset of the segment. */
  offset: number;
  moves: Uint8Array;
  width: number;
}

/** The best local alignment of `line` inside tokens[from, to). */
function alignSegment(line: readonly string[], tokens: readonly MatchToken[], from: number, to: number): Best | null {
  const n = line.length;
  const m = to - from;
  if (n === 0 || m <= 0) return null;
  const width = m + 1;
  const H = new Float64Array((n + 1) * width);
  const moves = new Uint8Array((n + 1) * width);
  let best: Best | null = null;
  for (let i = 1; i <= n; i++) {
    const lw = line[i - 1];
    for (let j = 1; j <= m; j++) {
      const t = from + j - 1;
      const tw = tokens[t].norm;
      const pc = j > 1 ? pauseCost(tokens, t) : 0;
      let score = 0;
      let move = Move.None;
      const s = sim(lw, tw);
      const prevDiag = H[(i - 1) * width + j - 1];
      const diag = prevDiag + (s > 0 ? ALIGN_MATCH * s : ALIGN_MISMATCH) - (prevDiag > 0 ? pc : 0);
      if (diag > score) {
        score = diag;
        move = Move.Diag;
      }
      const prevIns = H[i * width + j - 1];
      if (prevIns > 0) {
        const ins = prevIns + ALIGN_INSERT - pc;
        if (ins > score) {
          score = ins;
          move = Move.Insert;
        }
      }
      const prevDel = H[(i - 1) * width + j];
      if (prevDel > 0) {
        const del = prevDel + ALIGN_DELETE;
        if (del > score) {
          score = del;
          move = Move.Delete;
        }
      }
      if (j >= 2 && lw === tokens[t - 1].norm + tw) {
        const prev = H[(i - 1) * width + j - 2];
        const join = prev + ALIGN_MATCH - (prev > 0 ? (j > 2 ? pauseCost(tokens, t - 1) : 0) : 0) - pc;
        if (join > score) {
          score = join;
          move = Move.JoinT;
        }
      }
      if (i >= 2 && line[i - 2] + lw === tw) {
        const prev = H[(i - 2) * width + j - 1];
        const join = prev + 2 * ALIGN_MATCH - (prev > 0 ? pc : 0);
        if (join > score) {
          score = join;
          move = Move.JoinL;
        }
      }
      // An alignment starts and ends on a word that matches: never on a substitution.
      if (move === Move.Diag && s === 0 && prevDiag <= 0) {
        score = 0;
        move = Move.None;
      }
      H[i * width + j] = score;
      moves[i * width + j] = move;
      if (score > 0 && (!best || score > best.score + 1e-9) && (move === Move.Diag ? s > 0 : move === Move.JoinT || move === Move.JoinL)) {
        best = { score, i, j, offset: from, moves, width };
      }
    }
  }
  return best;
}

interface Pair {
  /** Line word indexes covered (one, or two for JoinL). */
  readonly line: readonly number[];
  /** Token indexes covered (one, or two for JoinT). */
  readonly tokens: readonly number[];
  readonly sim: number;
}

/** How alike a line's word and the word heard where it should be are, 0..1. Numbers are never guessed. */
export function inPlaceSimilarity(planned: string, heard: string): number {
  if (/\d/.test(planned) || /\d/.test(heard)) return planned === heard ? 1 : 0;
  return 1 - editDistance(planned, heard) / Math.max(planned.length, heard.length, 1);
}

/**
 * The line's first or last word said unclearly ("it got 23 usups" for "it got 23 users"): the recogniser wrote
 * something near it, right where it belongs. Without this the attempt stopped one word short and the cut ended in the
 * middle of the sentence. Only words next to the ones that matched, without a breath between, and only when they look
 * alike; the first one that does not stops it.
 */
function heardInPlace(line: readonly string[], tokens: readonly MatchToken[], pairs: Pair[]): void {
  if (pairs.length < 2) return;
  const near = (i: number, t: number, gap: number) => {
    if (i < 0 || i >= line.length || t < 0 || t >= tokens.length || gap > IN_PLACE_MAX_GAP_SECONDS) return false;
    return inPlaceSimilarity(line[i], tokens[t].norm) >= IN_PLACE_MIN_SIMILARITY;
  };
  const tail = pairs[pairs.length - 1];
  let i = tail.line[tail.line.length - 1] + 1;
  let t = tail.tokens[tail.tokens.length - 1] + 1;
  if (line.length - i <= IN_PLACE_MAX_WORDS) {
    while (near(i, t, t < tokens.length ? tokens[t].start - tokens[t - 1].end : Infinity)) {
      pairs.push({ line: [i], tokens: [t], sim: FUZZY_WORTH });
      i += 1;
      t += 1;
    }
  }
  i = pairs[0].line[0] - 1;
  t = pairs[0].tokens[0] - 1;
  if (i + 1 <= IN_PLACE_MAX_WORDS) {
    while (near(i, t, t >= 0 ? tokens[t + 1].start - tokens[t].end : Infinity)) {
      pairs.unshift({ line: [i], tokens: [t], sim: FUZZY_WORTH });
      i -= 1;
      t -= 1;
    }
  }
}

/** Walks back from the best cell; returns matched pairs in order and the unmatched tokens inside the span. */
function traceback(line: readonly string[], tokens: readonly MatchToken[], best: Best): { pairs: Pair[]; first: number; last: number } {
  const pairs: Pair[] = [];
  let i = best.i;
  let j = best.j;
  const { moves, width, offset } = best;
  while (i > 0 && j > 0) {
    const move = moves[i * width + j] as Move;
    if (move === Move.None) break;
    const t = offset + j - 1;
    if (move === Move.Diag) {
      const s = sim(line[i - 1], tokens[t].norm);
      if (s > 0) pairs.push({ line: [i - 1], tokens: [t], sim: s });
      i--;
      j--;
    } else if (move === Move.Insert) j--;
    else if (move === Move.Delete) i--;
    else if (move === Move.JoinT) {
      pairs.push({ line: [i - 1], tokens: [t - 1, t], sim: 1 });
      i--;
      j -= 2;
    } else {
      pairs.push({ line: [i - 2, i - 1], tokens: [t], sim: 1 });
      i -= 2;
      j--;
    }
  }
  pairs.reverse();
  heardInPlace(line, tokens, pairs);
  const first = pairs.length ? pairs[0].tokens[0] : offset + best.j - 1;
  const lastPair = pairs[pairs.length - 1];
  const last = lastPair ? lastPair.tokens[lastPair.tokens.length - 1] : first;
  return { pairs, first, last };
}

function measure(line: readonly string[], tokens: readonly MatchToken[], pairs: readonly Pair[], first: number, last: number): Attempt {
  const n = line.length;
  const matched = pairs.reduce((sum, p) => sum + p.sim * p.line.length, 0);
  const matchedCount = pairs.reduce((sum, p) => sum + p.line.length, 0);
  const used = new Set(pairs.flatMap((p) => p.tokens));
  const spanTokens = last - first + 1;
  // Bag: the line's words found anywhere in the span (multiset), for order.
  const pool = new Map<string, number>();
  for (let t = first; t <= last; t++) pool.set(tokens[t].norm, (pool.get(tokens[t].norm) ?? 0) + 1);
  let bag = 0;
  for (const w of line) {
    const c = pool.get(w) ?? 0;
    if (c > 0) {
      bag++;
      pool.set(w, c - 1);
    }
  }
  const order = matchedCount === 0 ? 0 : Math.min(1, matchedCount / Math.max(matchedCount, bag));
  // Silence inside the span beyond a breath.
  let excess = 0;
  for (let t = first + 1; t <= last; t++) excess += Math.max(0, tokens[t].start - tokens[t - 1].end - CLOSENESS_PAUSE_FREE_SECONDS);
  const pauseFactor = 1 / (1 + excess / CLOSENESS_PAUSE_SCALE_SECONDS);
  const closeness = (used.size / spanTokens) * pauseFactor;
  // Runs of extra words; a run that repeats one of the line's words is a false start.
  const lineSet = new Set(line);
  let falseStarts = 0;
  let extraWords = 0;
  let run: string[] = [];
  const endRun = () => {
    if (run.some((w) => lineSet.has(w))) falseStarts++;
    run = [];
  };
  for (let t = first; t <= last; t++) {
    if (used.has(t)) endRun();
    else {
      extraWords++;
      run.push(tokens[t].norm);
    }
  }
  endRun();
  const coverage = n === 0 ? 0 : matched / n;
  return {
    firstToken: first,
    lastToken: last,
    sourceIn: tokens[first].start,
    sourceOut: tokens[last].end,
    matched,
    lineWords: n,
    coverage,
    order,
    closeness,
    score: coverage * order * closeness,
    falseStarts,
    extraWords,
    complete: coverage >= COMPLETE_COVERAGE - 1e-9,
  };
}

/** Whether an attempt says enough of the line to be offered at all. */
export function isCandidate(attempt: Attempt): boolean {
  const need = Math.min(attempt.lineWords, CANDIDATE_MIN_WORDS);
  return attempt.coverage >= CANDIDATE_MIN_COVERAGE - 1e-9 && attempt.matched >= need - 1e-9;
}

/**
 * Every attempt at `line` in `tokens`, in time order. Each found span is taken out of the transcript before the next
 * search, so attempts never overlap and one clip can hold several lines and several attempts at one line.
 */
export function findAttempts(line: readonly string[], tokens: readonly MatchToken[], maxAttempts = MAX_ATTEMPTS_PER_CLIP): Attempt[] {
  if (line.length === 0 || tokens.length === 0) return [];
  type Seg = { from: number; to: number; best: Best | null };
  const segs: Seg[] = [{ from: 0, to: tokens.length, best: alignSegment(line, tokens, 0, tokens.length) }];
  const out: Attempt[] = [];
  // A single matched word is noise; stop once nothing better than that is left.
  const floor = ALIGN_MATCH * Math.min(line.length, 2) - 1e-9;
  let guard = maxAttempts * 3;
  while (out.length < maxAttempts && guard-- > 0) {
    let at = -1;
    for (let k = 0; k < segs.length; k++) {
      const b = segs[k].best;
      if (b && b.score >= floor && (at < 0 || b.score > segs[at].best!.score)) at = k;
    }
    if (at < 0) break;
    const seg = segs[at];
    const { pairs, first, last } = traceback(line, tokens, seg.best!);
    if (pairs.length === 0) {
      seg.best = null;
      continue;
    }
    const attempt = measure(line, tokens, pairs, first, last);
    if (isCandidate(attempt)) out.push(attempt);
    const left: Seg = { from: seg.from, to: first, best: null };
    const right: Seg = { from: last + 1, to: seg.to, best: null };
    left.best = alignSegment(line, tokens, left.from, left.to);
    right.best = alignSegment(line, tokens, right.from, right.to);
    segs.splice(at, 1, left, right);
  }
  return out.sort((a, b) => a.sourceIn - b.sourceIn);
}

/** How much of `line` the tokens say at best (0..1), for grouping sentences in a draft. */
export function bestCoverage(line: readonly string[], tokens: readonly MatchToken[]): { coverage: number; firstToken: number; lastToken: number } | null {
  const best = alignSegment(line, tokens, 0, tokens.length);
  if (!best) return null;
  const { pairs, first, last } = traceback(line, tokens, best);
  if (!pairs.length) return null;
  const a = measure(line, tokens, pairs, first, last);
  return { coverage: a.coverage, firstToken: first, lastToken: last };
}
