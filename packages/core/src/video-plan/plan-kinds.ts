/**
 * What kind of clip a media item is, for the plan: Talking (the speaker), Screen (a screen recording) or B-roll.
 *
 * The rule, in this order:
 *   1. transcript words cover more than 30% of the clip's length → Talking;
 *   2. the file name says "Screen Recording" (or "ScreenRecording") → Screen;
 *   3. otherwise B-roll.
 * A clip with sound whose transcript is not ready yet, and whose name does not say Screen, is not decided (null).
 * A kind the person set (videoPlan.mediaKinds, chosenBy "person") always wins over this rule.
 */
import { TALKING_SPEECH_SHARE } from "./plan-match-constants";
import { saysASentence } from "./plan-clip-kind";
import type { TimedWord } from "./plan-match-normalise";
import type { ClipKind, MediaKindTag } from "./plan-types";

export interface ClipKindInput {
  readonly name: string;
  /** Seconds. */
  readonly duration: number;
  /** False when the file has no sound track (it can never be Talking). */
  readonly hasSound: boolean;
  /** The transcript's words; undefined while transcription has not finished; [] when it found no speech. */
  readonly words?: readonly TimedWord[] | null;
}

/** Seconds covered by words (overlaps counted once). */
export function speechSeconds(words: readonly TimedWord[]): number {
  const spans = words
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start)
    .map((w) => [w.start, w.end] as const)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = -Infinity;
  let curEnd = -Infinity;
  for (const [s, e] of spans) {
    if (s > curEnd) {
      if (curEnd > curStart) total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    } else curEnd = Math.max(curEnd, e);
  }
  if (curEnd > curStart) total += curEnd - curStart;
  return total;
}

export const SCREEN_RECORDING_NAME = /screen\s*recording/i;

export function detectClipKind(input: ClipKindInput): MediaKindTag | null {
  const words = input.words;
  const share = words && input.duration > 0 ? speechSeconds(words) / input.duration : 0;
  if (words && input.hasSound && share > TALKING_SPEECH_SHARE) {
    return { kind: "talking", chosenBy: "cobble", reason: `speech covers ${Math.round(share * 100)}%` };
  }
  if (SCREEN_RECORDING_NAME.test(input.name)) {
    return { kind: "screen", chosenBy: "cobble", reason: "file name says screen recording" };
  }
  if (!input.hasSound) return { kind: "broll", chosenBy: "cobble", reason: "no sound" };
  if (words && saysASentence(words)) return { kind: "talking", chosenBy: "cobble", reason: "somebody says a whole sentence" };
  if (words) return { kind: "broll", chosenBy: "cobble", reason: `speech covers ${Math.round(share * 100)}%` };
  return null;
}

/** The kind to use: a stored tag (the person's, or one Part 4 stored) first, then the rule. */
export function clipKindOf(stored: MediaKindTag | undefined, input: ClipKindInput): ClipKind | null {
  if (stored) return stored.kind;
  return detectClipKind(input)?.kind ?? null;
}
