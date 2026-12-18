/**
 * Estimated length of a script: words divided by how fast this person speaks, measured from
 * their transcripts; 2.7 words a second when there are none.
 */
import type { PlanLine } from "./plan-types";
import { countWords } from "./plan-script-rules";

export const DEFAULT_WORDS_PER_SECOND = 2.7;
/** The fewest words that make a measured rate worth using. */
export const MIN_WORDS_FOR_RATE = 40;
/** A pause between two words counts as at most this long, so a long gap does not slow the rate. */
export const PAUSE_CAP_SECONDS = 0.35;
const RATE_RANGE: readonly [number, number] = [1.2, 5];

export interface TimedWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** What one transcript says about speaking speed: its words and the time spent speaking them. */
export interface RateSample {
  readonly words: number;
  readonly seconds: number;
}

/** Words and speaking time of one transcript. Long pauses and gaps between sentences count as at most 0.35 s. */
export function rateSample(words: readonly TimedWord[]): RateSample {
  const spoken = words.filter((w) => w.text.trim() && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start);
  let seconds = 0;
  spoken.forEach((word, i) => {
    seconds += word.end - word.start;
    const next = spoken[i + 1];
    if (next) seconds += Math.min(Math.max(0, next.start - word.end), PAUSE_CAP_SECONDS);
  });
  return { words: spoken.length, seconds };
}

export interface SpeakingRate {
  readonly wordsPerSecond: number;
  /** "measured": from the person's transcripts; "default": nothing to measure from. */
  readonly source: "measured" | "default";
  /** How many transcripts the measure used. */
  readonly clips: number;
  readonly words: number;
}

/** The person's rate from many samples, or the default when there are too few words to trust. */
export function speakingRate(samples: readonly RateSample[]): SpeakingRate {
  const used = samples.filter((s) => s.words > 0 && s.seconds > 0);
  const words = used.reduce((sum, s) => sum + s.words, 0);
  const seconds = used.reduce((sum, s) => sum + s.seconds, 0);
  if (words < MIN_WORDS_FOR_RATE || seconds <= 0) {
    return { wordsPerSecond: DEFAULT_WORDS_PER_SECOND, source: "default", clips: used.length, words };
  }
  const raw = words / seconds;
  const wordsPerSecond = Math.round(Math.min(RATE_RANGE[1], Math.max(RATE_RANGE[0], raw)) * 100) / 100;
  return { wordsPerSecond, source: "measured", clips: used.length, words };
}

export interface ScriptLength {
  readonly words: number;
  readonly seconds: number;
  readonly rate: SpeakingRate;
}

export function estimateLength(lines: readonly Pick<PlanLine, "text">[], rate: SpeakingRate): ScriptLength {
  const words = lines.reduce((sum, l) => sum + countWords(l.text ?? ""), 0);
  return { words, seconds: words / rate.wordsPerSecond, rate };
}

/** "about 45 s", "about 1 min 5 s". */
export function lengthWords(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m} min ${rest} s` : `${m} min`;
}

/** The sentence that says where the rate came from. */
export function rateSource(rate: SpeakingRate): string {
  return rate.source === "measured"
    ? `${rate.wordsPerSecond} words a second, measured from ${rate.clips} of your clips`
    : `${rate.wordsPerSecond} words a second, the usual rate (nothing of yours to measure yet)`;
}
