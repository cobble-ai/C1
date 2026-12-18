/**
 * One line's speech: which part of the clip to keep, trimmed to word boundaries with a small pad, and with long
 * pauses inside it cut. Pure; source seconds in, source seconds out.
 */
import type { ClipSpan } from "./plan-types";

export interface PlanWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/**
 * The silence kept before the first word and after the last. 0.08 s keeps the start of a plosive and the tail of a
 * fricative; it is cut to half the gap when a neighbouring word is closer, so the pad never takes in the next word.
 */
export const SPEECH_PAD = 0.08;
/** The longest pause kept inside a line when no style says otherwise. */
export const DEFAULT_MAX_PAUSE = 0.5;

const round = (value: number, places = 4) => {
  const k = 10 ** places;
  return Math.round(value * k) / k;
};

/**
 * The parts of the timeline to cut so no pause is longer than `pause`: each long gap between two words loses its
 * middle and keeps half the pause on either side, so a breath stays at both ends. Pauses already short enough are
 * left alone, and pauses are never made longer. (The same rule remove_silence and apply_style use.)
 */
export function pauseCuts(words: readonly PlanWord[], pause: number): Array<{ start: number; end: number }> {
  const sorted = [...words].filter((word) => word.end > word.start).sort((a, b) => a.start - b.start);
  const cuts: Array<{ start: number; end: number }> = [];
  let reach = sorted[0]?.end ?? 0;
  for (let index = 1; index < sorted.length; index += 1) {
    const gap = sorted[index].start - reach;
    if (gap > pause + 0.02) cuts.push({ start: round(reach + pause / 2, 3), end: round(sorted[index].start - pause / 2, 3) });
    reach = Math.max(reach, sorted[index].end);
  }
  return cuts;
}

export interface SpeechOptions {
  readonly pad?: number;
  readonly maxPause?: number;
  /** Keep every pause (the undo of "pauses cut"). */
  readonly keepPauses?: boolean;
  /** Keep the span's own edges, not the word boundaries (the undo of "trim past a word boundary"). */
  readonly exactEdges?: boolean;
  /** Length of the file, to keep the pad inside it. */
  readonly mediaDuration?: number;
}

export interface SpeechSegment {
  /** Source seconds. */
  readonly in: number;
  readonly out: number;
}

export interface SpeechPlan {
  readonly mediaId: string;
  readonly segments: readonly SpeechSegment[];
  /** The words kept, in source seconds. */
  readonly words: readonly PlanWord[];
  /** The whole kept part, before pauses are cut. */
  readonly in: number;
  readonly out: number;
  readonly pausesCut: number;
  readonly secondsCut: number;
  /** A word the span cut through: kept whole (the start or end moved past the span), or left out. */
  readonly wordEdges: ReadonlyArray<{ edge: "start" | "end"; word: string; kept: boolean; moved: number }>;
}

const mid = (word: PlanWord) => (word.start + word.end) / 2;

/** Seconds of a plan's segments. */
export const speechLength = (plan: Pick<SpeechPlan, "segments">): number =>
  plan.segments.reduce((sum, segment) => sum + (segment.out - segment.in), 0);

export function planSpeech(span: ClipSpan, allWords: readonly PlanWord[], options: SpeechOptions = {}): SpeechPlan {
  const pad = options.pad ?? SPEECH_PAD;
  const maxPause = options.maxPause ?? DEFAULT_MAX_PAUSE;
  const length = options.mediaDuration && options.mediaDuration > 0 ? options.mediaDuration : Infinity;
  const words = [...allWords].filter((word) => word.end > word.start && word.text.trim()).sort((a, b) => a.start - b.start);
  const inside = words.filter((word) => mid(word) >= span.sourceIn && mid(word) <= span.sourceOut);
  const wordEdges: Array<{ edge: "start" | "end"; word: string; kept: boolean; moved: number }> = [];
  let start = Math.max(0, span.sourceIn);
  let end = Math.min(length, span.sourceOut);
  if (inside.length && !options.exactEdges) {
    const first = inside[0];
    const last = inside[inside.length - 1];
    const before = [...words].reverse().find((word) => word.end <= first.start + 1e-6 && word !== first);
    const after = words.find((word) => word.start >= last.end - 1e-6 && word !== last);
    const floor = before ? (before.end + first.start) / 2 : 0;
    const ceiling = after ? (last.end + after.start) / 2 : length;
    start = Math.max(0, floor, first.start - pad);
    end = Math.min(length, ceiling, last.end + pad);
    // Words the span's own edges cut through.
    const crossIn = words.find((word) => word.start < span.sourceIn - 0.01 && word.end > span.sourceIn + 0.01);
    const crossOut = words.find((word) => word.start < span.sourceOut - 0.01 && word.end > span.sourceOut + 0.01);
    if (crossIn) {
      const kept = inside.includes(crossIn);
      wordEdges.push({ edge: "start", word: crossIn.text.trim(), kept, moved: round(kept ? span.sourceIn - crossIn.start : crossIn.end - span.sourceIn, 3) });
    }
    if (crossOut && crossOut !== crossIn) {
      const kept = inside.includes(crossOut);
      wordEdges.push({ edge: "end", word: crossOut.text.trim(), kept, moved: round(kept ? crossOut.end - span.sourceOut : span.sourceOut - crossOut.start, 3) });
    }
  }
  start = round(start);
  end = round(Math.max(start + 0.04, end));
  const kept = inside.filter((word) => word.start >= start - 1e-6 && word.end <= end + 1e-6);
  const cuts = options.keepPauses ? [] : pauseCuts(kept, maxPause).filter((cut) => cut.start > start && cut.end < end);
  const segments: SpeechSegment[] = [];
  let from = start;
  for (const cut of cuts) {
    if (cut.start - from > 1e-3) segments.push({ in: round(from), out: round(cut.start) });
    from = cut.end;
  }
  if (end - from > 1e-3) segments.push({ in: round(from), out: round(end) });
  return {
    mediaId: span.mediaId,
    segments,
    words: kept,
    in: start,
    out: end,
    pausesCut: cuts.length,
    secondsCut: round(cuts.reduce((sum, cut) => sum + (cut.end - cut.start), 0), 3),
    wordEdges,
  };
}

/** A source time inside a plan's segments, on the timeline, for a line placed at `at`. Undefined in a cut pause. */
export function speechTimeAt(plan: Pick<SpeechPlan, "segments">, at: number, sourceTime: number): number | undefined {
  let t = at;
  for (const segment of plan.segments) {
    if (sourceTime >= segment.in - 1e-6 && sourceTime <= segment.out + 1e-6) return t + (sourceTime - segment.in);
    t += segment.out - segment.in;
  }
  return undefined;
}
