/**
 * Scores the plan matcher (prompt 11, part 5) against an answer key.
 *
 *   line → span precision   of the lines given a speech span, how many spans are an attempt at that line
 *   line → span recall      of the lines that were said, how many got a span that is an attempt at that line
 *   attempt choice          of the lines that were said, how many use the key's keeper
 *   status accuracy         matched / choose / missing as the key says
 *   correct                 the bar: the line uses the keeper (and is not Missing), or it is correctly Missing
 *   pictures                picture lines whose clip and status are the key's
 *   unused                  the clips the key says no line uses are exactly the Unused list
 *
 * A span is an attempt when it covers at least half of that spoken piece and at least half of the span is that piece.
 * Transcripts come from the shoot's manifest (each spoken piece's words spread over the piece by their length, as
 * eval/make-shoots.mjs's users have always done), or from a real transcript file when one is given.
 */
import { matchPlan, type MatchClip } from "../packages/core/src/video-plan/plan-match";
import { makePlanLine } from "../packages/core/src/video-plan/plan-state";
import type { TimedWord } from "../packages/core/src/video-plan/plan-match-normalise";
import type { ClipKind, LayoutId, LineMatch, MatchStatus, PictureStatus, PlanLine, PlanRole } from "../packages/core/src/video-plan/plan-types";

export interface Piece {
  kind: "speech" | "silence";
  line?: string | null;
  attempt?: string;
  text?: string;
  start: number;
  end: number;
}

export interface ShootClip {
  kind: ClipKind;
  duration: number;
  pieces: Piece[];
}

/** Where every piece of every clip landed (make-plan-shoot.mjs writes it; eval shoots are wrapped into it). */
export interface ShootManifest {
  id: string;
  clips: Record<string, ShootClip>;
}

export interface ExpectedLine {
  line: string;
  status: MatchStatus;
  keeper: string | null;
  alternate?: string;
  picture?: string;
  pictureStatus?: PictureStatus;
}

export interface PlanKey {
  id: string;
  plan: Array<{ id: string; role: PlanRole; text: string; layout: LayoutId; shotNote?: string }>;
  expected: ExpectedLine[];
  unused?: string[];
}

export interface LineScore {
  line: string;
  expectedStatus: MatchStatus;
  status: MatchStatus;
  expectedKeeper: string | null;
  chosen: string | null;
  chosenLine: string | null;
  correct: boolean;
  picture?: { expected?: string; got?: string; expectedStatus?: PictureStatus; status?: PictureStatus; ok: boolean };
}

export interface PlanScore {
  shoot: string;
  lines: number;
  spanPrecision: number;
  spanRecall: number;
  attemptChoice: number;
  statusAccuracy: number;
  /** The bar: lines correctly matched or correctly marked Missing. */
  correct: number;
  pictures: number | null;
  unusedOk: boolean | null;
  perLine: LineScore[];
}

/** Each spoken piece's words spread over the piece by their length (what a perfect transcript would say). */
export function wordsFromPieces(pieces: readonly Piece[]): TimedWord[] {
  return pieces
    .filter((p) => p.kind === "speech" && p.text)
    .flatMap((piece) => {
      const tokens = piece.text!.split(/\s+/).filter(Boolean);
      const weights = tokens.map((t) => t.length + 1);
      const total = weights.reduce((a, b) => a + b, 0);
      const from = piece.start + 0.05;
      const span = Math.max(0.05, piece.end - piece.start - 0.1);
      let at = from;
      return tokens.map((text, i) => {
        const start = at;
        at += (span * weights[i]) / total;
        return { text, start, end: at - 0.02 };
      });
    });
}

/** The clips as the matcher sees them; media id = file name. `transcripts` replaces the manifest's words per file. */
export function clipsOf(manifest: ShootManifest, transcripts?: Record<string, TimedWord[]>): MatchClip[] {
  return Object.entries(manifest.clips).map(([file, clip], order) => ({
    mediaId: file,
    name: file,
    kind: clip.kind,
    duration: clip.duration,
    order,
    ...(clip.kind === "talking" ? { words: transcripts?.[file] ?? wordsFromPieces(clip.pieces) } : {}),
  }));
}

export function planLinesOf(key: PlanKey): PlanLine[] {
  return key.plan.map((l) => makePlanLine({ role: l.role, text: l.text, layout: l.layout, shotNote: l.shotNote, editedByPerson: false }, l.id));
}

/** The attempt a span is, or null. */
export function attemptOf(manifest: ShootManifest, span: { mediaId: string; sourceIn: number; sourceOut: number } | undefined): Piece | null {
  if (!span) return null;
  const clip = manifest.clips[span.mediaId];
  if (!clip) return null;
  const length = span.sourceOut - span.sourceIn;
  let best: Piece | null = null;
  let bestOverlap = 0;
  for (const piece of clip.pieces) {
    if (piece.kind !== "speech") continue;
    const overlap = Math.min(piece.end, span.sourceOut) - Math.max(piece.start, span.sourceIn);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = piece;
    }
  }
  if (!best || bestOverlap < 0.5 * (best.end - best.start) || bestOverlap < 0.5 * length) return null;
  return best;
}

export function scorePlanMatch(key: PlanKey, manifest: ShootManifest, matches: readonly LineMatch[], unused?: readonly string[]): PlanScore {
  const byLine = new Map(matches.map((m) => [m.lineId, m]));
  const perLine: LineScore[] = key.expected.map((exp) => {
    const m = byLine.get(exp.line);
    const status = m?.status ?? "missing";
    const piece = status === "missing" ? null : attemptOf(manifest, m?.speech);
    const chosen = piece?.attempt ?? null;
    const correct = exp.keeper === null ? status === "missing" : status !== "missing" && chosen === exp.keeper;
    const score: LineScore = {
      line: exp.line,
      expectedStatus: exp.status,
      status,
      expectedKeeper: exp.keeper,
      chosen,
      chosenLine: piece?.line ?? null,
      correct,
    };
    if (exp.pictureStatus) {
      const got = m?.picture?.mediaId;
      score.picture = { expected: exp.picture, got, expectedStatus: exp.pictureStatus, status: m?.pictureStatus, ok: got === exp.picture && m?.pictureStatus === exp.pictureStatus };
    }
    return score;
  });
  const given = perLine.filter((l) => l.status !== "missing" && l.chosen !== undefined && byLine.get(l.line)?.speech);
  const said = perLine.filter((l) => l.expectedKeeper !== null);
  const ratio = (n: number, d: number) => (d === 0 ? 1 : n / d);
  const pictureLines = perLine.filter((l) => l.picture);
  return {
    shoot: key.id,
    lines: perLine.length,
    spanPrecision: ratio(given.filter((l) => l.chosenLine === l.line).length, given.length),
    spanRecall: ratio(said.filter((l) => l.chosenLine === l.line).length, said.length),
    attemptChoice: ratio(said.filter((l) => l.chosen === l.expectedKeeper).length, said.length),
    statusAccuracy: ratio(perLine.filter((l) => l.status === l.expectedStatus).length, perLine.length),
    correct: ratio(perLine.filter((l) => l.correct).length, perLine.length),
    pictures: pictureLines.length ? ratio(pictureLines.filter((l) => l.picture!.ok).length, pictureLines.length) : null,
    unusedOk: key.unused && unused ? [...key.unused].sort().join("|") === [...unused].sort().join("|") : null,
    perLine,
  };
}

/** Runs the matcher on a shoot and scores it. */
export function runPlanShoot(key: PlanKey, manifest: ShootManifest, transcripts?: Record<string, TimedWord[]>): PlanScore {
  const { matches, unused } = matchPlan({ lines: planLinesOf(key), clips: clipsOf(manifest, transcripts) });
  return scorePlanMatch(key, manifest, matches, unused);
}

/** An eval first-cut shoot (eval/shoots/*.json with a script) as a plan key: every line said, the key's keeper, Matched. */
export interface FirstCutKey {
  id: string;
  script?: string[];
  order: string[];
  lines: Array<{ id: string; keeper: string; text?: string }>;
}

export function planKeyFromFirstCut(key: FirstCutKey): PlanKey {
  const textOf = (id: string, index: number) => key.lines.find((l) => l.id === id)?.text ?? key.script?.[index];
  const plan = key.order.map((id, i) => {
    const text = textOf(id, i);
    if (!text) throw new Error(`${key.id}: no script text for ${id}`);
    const role: PlanRole = i === 0 ? "hook" : i === key.order.length - 1 ? "end" : "line";
    return { id, role, text, layout: "face-close" as LayoutId };
  });
  const expected: ExpectedLine[] = key.order.map((id) => ({ line: id, status: "matched", keeper: key.lines.find((l) => l.id === id)!.keeper }));
  return { id: key.id, plan, expected };
}

/** A make-shoots.mjs manifest ({ pieces } for talking-head.wav) as a ShootManifest. */
export function wrapFirstCutManifest(id: string, raw: { duration: number; pieces: Piece[] }): ShootManifest {
  return { id, clips: { "talking-head.wav": { kind: "talking", duration: raw.duration, pieces: raw.pieces } } };
}
