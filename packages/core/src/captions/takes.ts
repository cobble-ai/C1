import { findFillerWords, type TranscriptWord } from "./transcript";

/**
 * Takes: the continuous spoken stretches of word-timed transcripts, grouped into lines when they are attempts at the
 * same line. Pure and deterministic; what the person chose and the order of lines live in take-board.ts.
 */

export interface TakeSource {
  readonly mediaId: string;
  readonly mediaHash: string;
  readonly mediaName: string;
  /** Duration of the media in seconds (0 when unknown). */
  readonly duration: number;
  readonly words: readonly TranscriptWord[];
}

export interface TakeSignals {
  /** The take stops before the thought is finished. */
  readonly cutOff: boolean;
  /** The speaker began again: a false start inside the take, or the take was abandoned and restarted. */
  readonly restart: boolean;
  /** Hesitation sounds ("um", "uh") in the order spoken. */
  readonly fillers: readonly string[];
  /** Seconds of no speech before / after, `null` when the media's end is unknown. */
  readonly pauseBefore: number;
  readonly pauseAfter: number | null;
  readonly longPauseBefore: boolean;
  readonly longPauseAfter: boolean;
}

export interface Take {
  /** `${mediaHash}:${start in ms}`, so the same speech keeps its id between runs. */
  readonly id: string;
  readonly mediaId: string;
  readonly mediaHash: string;
  readonly mediaName: string;
  /** Source-media seconds. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly words: readonly TranscriptWord[];
  readonly signals: TakeSignals;
}

export interface TakeLine {
  /** Id of the line's first take. */
  readonly id: string;
  /** Attempts in recording order. */
  readonly takes: readonly Take[];
}

export interface TakeOptions {
  /** A silence this long always ends a stretch. */
  readonly stretchPause?: number;
  /** After a sentence end, this much silence ends a stretch. */
  readonly sentencePause?: number;
  /** Silence before or after a take that counts as a long pause. */
  readonly longPause?: number;
  /** Share of words two attempts must have in common (0 to 1). */
  readonly similarity?: number;
}

const DEFAULTS: Required<TakeOptions> = {
  stretchPause: 0.7,
  sentencePause: 0.25,
  longPause: 1.5,
  similarity: 0.7,
};

export const TAKE_FILLERS: readonly string[] = ["um", "umm", "uh", "uhh", "uhm", "er", "erm", "hmm"];

/** A short hesitation that marks the next words as a new start. */
const MARKED_PAUSE = 0.25;
/** An abandoned attempt and its restart are normally this close together, in seconds. */
const RESTART_WINDOW = 10;
/** A short unfinished fragment is only matched to a line within this many seconds. */
const FRAGMENT_WINDOW = 60;
/** Words that rarely end a finished sentence (used only for transcripts without punctuation). */
const DANGLING = new Set(["a", "an", "and", "because", "but", "if", "my", "of", "or", "our", "so", "the", "to", "with", "your"]);

const SENTENCE_END = /(?<![.…])[.!?]["')\]”’]*$/;
const BROKEN_END = /(?:[-–—]|\.{2,}|…)["')\]”’]*$/;

const normalize = (text: string): string => text.toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{N}']+/gu, "");

const isFiller = (word: TranscriptWord): boolean => TAKE_FILLERS.includes(normalize(word.text));

/** Spoken short forms compare equal to their long forms, so "we're" and "we are" are the same words. */
const expand = (token: string): string[] =>
  token
    .replace(/^gonna$/, "going to")
    .replace(/^wanna$/, "want to")
    .replace(/n't$/, " not")
    .replace(/'re$/, " are")
    .replace(/'m$/, " am")
    .replace(/'ll$/, " will")
    .replace(/'ve$/, " have")
    .split(" ");

interface Content {
  readonly tokens: string[];
  /** Position of each token's word in the stretch. */
  readonly at: number[];
}

function contentOf(words: readonly TranscriptWord[]): Content {
  const tokens: string[] = [];
  const at: number[] = [];
  words.forEach((word, i) => {
    const token = normalize(word.text);
    if (!token || TAKE_FILLERS.includes(token)) return;
    for (const part of expand(token)) {
      tokens.push(part);
      at.push(i);
    }
  });
  return { tokens, at };
}

interface Stretch {
  readonly words: TranscriptWord[];
  /** The speaker broke this stretch off and began the same words again. */
  readonly abandoned: boolean;
}

function splitOnSilence(words: readonly TranscriptWord[], options: Required<TakeOptions>): TranscriptWord[][] {
  const out: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [];
  for (const word of words) {
    const previous = current[current.length - 1];
    if (previous) {
      const gap = word.start - previous.end;
      const breaks =
        gap >= options.stretchPause ||
        word.speaker !== previous.speaker ||
        // "Um." belongs to what follows it.
        (SENTENCE_END.test(previous.text) && gap >= options.sentencePause && !current.every(isFiller)) ||
        (BROKEN_END.test(previous.text) && gap >= 0.1);
      if (breaks) {
        out.push(current);
        current = [];
      }
    }
    current.push(word);
  }
  if (current.length) out.push(current);
  return out;
}

/** Split where the speaker goes back to the opening words without stopping long enough to end the stretch. */
function splitOnRestart(words: TranscriptWord[]): Stretch[] {
  const { tokens, at } = contentOf(words);
  for (let j = 2; j + 1 < tokens.length; j++) {
    const cut = at[j];
    if (cut === at[j - 1]) continue;
    const before = words[cut - 1];
    const broken = BROKEN_END.test(words[at[j - 1]].text);
    const hesitated = words[cut].start - before.end >= MARKED_PAUSE || isFiller(before);
    if (!broken && !hesitated) continue;
    // Three repeated opening words are a restart; two are enough when the break is written into the transcript.
    const needed = broken ? 2 : 3;
    if (j < needed || j + needed > tokens.length) continue;
    let same = true;
    for (let k = 0; k < needed && same; k++) same = tokens[k] === tokens[j + k];
    if (!same) continue;
    return [{ words: words.slice(0, cut), abandoned: true }, ...splitOnRestart(words.slice(cut))];
  }
  return [{ words, abandoned: false }];
}

function hasFalseStart(words: readonly TranscriptWord[]): boolean {
  const { tokens, at } = contentOf(words);
  for (let i = 0; i < tokens.length; i++) {
    for (let n = 1; n <= 3 && i + 2 * n <= tokens.length; n++) {
      let same = true;
      for (let k = 0; k < n && same; k++) same = tokens[i + k] === tokens[i + n + k];
      if (!same) continue;
      if (n > 1) return true;
      // One doubled word ("very very") is emphasis unless the speaker broke off between the two.
      const first = words[at[i]];
      const second = words[at[i + 1]];
      if (BROKEN_END.test(first.text) || second.start - first.end >= MARKED_PAUSE || at[i + 1] > at[i] + 1) return true;
    }
  }
  return false;
}

function endsUnfinished(words: readonly TranscriptWord[], punctuated: boolean): boolean {
  const last = words[words.length - 1].text;
  if (BROKEN_END.test(last)) return true;
  if (SENTENCE_END.test(last)) return false;
  return punctuated || DANGLING.has(normalize(last));
}

/** Word-level Levenshtein distance. */
function distance(a: readonly string[], b: readonly string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    previous = row;
  }
  return previous[b.length];
}

interface Candidate {
  readonly words: TranscriptWord[];
  readonly tokens: string[];
  readonly source: TakeSource;
  readonly start: number;
  readonly end: number;
  readonly abandoned: boolean;
  readonly unfinished: boolean;
  readonly pauseBefore: number;
  readonly pauseAfter: number | null;
}

/** True when `b` begins shortly after `a` ends, in the same file. */
const restartedBy = (a: Candidate, b: Candidate): boolean =>
  a.source.mediaHash === b.source.mediaHash && b.start >= a.end && b.start - a.end <= RESTART_WINDOW;

/**
 * `a` was left unfinished and `b` began it again straight away. The last word of a broken-off attempt is often heard
 * wrong, so it may differ when `a` is much the shorter.
 */
function brokeOffInto(a: Candidate, b: Candidate): boolean {
  const size = a.tokens.length;
  if (size < 3 || size >= b.tokens.length || !restartedBy(a, b)) return false;
  if (!a.tokens.slice(0, -1).every((token, i) => token === b.tokens[i])) return false;
  return a.tokens[size - 1] === b.tokens[size - 1] || size * 2 < b.tokens.length;
}

/**
 * True when `a` says only the opening of `b`, and clearly less of it. Punctuation is not consulted: Whisper puts a full
 * stop on a fragment it hears by itself.
 */
const isOpeningOf = (a: Candidate, b: Candidate): boolean =>
  a.tokens.length + 2 <= b.tokens.length &&
  a.tokens.length < b.tokens.length * 0.75 &&
  a.tokens.every((token, i) => token === b.tokens[i]);

/** How strongly two stretches look like attempts at one line; 0 when they do not. */
function matchScore(a: Candidate, b: Candidate, threshold: number): number {
  const [short, long] = a.tokens.length <= b.tokens.length ? [a, b] : [b, a];
  const size = short.tokens.length;
  const near = (seconds: number) =>
    a.source.mediaHash === b.source.mediaHash &&
    Math.max(a.start, b.start) - Math.min(a.end, b.end) <= seconds;

  const whole = 1 - distance(a.tokens, b.tokens) / long.tokens.length;
  if (whole >= threshold) return whole;

  // An unfinished attempt covers only the opening of the finished one.
  const brokeOff = short.abandoned || BROKEN_END.test(short.words[short.words.length - 1].text);
  if (size === 1) {
    return brokeOff && near(RESTART_WINDOW) && short.tokens[0] === long.tokens[0] ? 0.75 : 0;
  }
  let best = Infinity;
  for (let length = size - 1; length <= Math.min(size + 1, long.tokens.length); length++) {
    best = Math.min(best, distance(short.tokens, long.tokens.slice(0, length)));
  }
  const opening = 1 - best / size;
  if (opening < 0.75) return 0;
  if (size >= 4 && short.unfinished) return opening;
  if ((brokeOff || short.unfinished) && near(FRAGMENT_WINDOW)) return opening;
  // Whisper often ends an abandoned opening with a full stop: the same words, begun again straight after, still count,
  // and so does a fragment of the line that follows it.
  const trailing = size >= 3 && isOpeningOf(short, long) && restartedBy(long, short);
  return brokeOffInto(short, long) || trailing ? opening : 0;
}

function candidatesOf(source: TakeSource, options: Required<TakeOptions>): Candidate[] {
  const words = [...source.words].sort((a, b) => a.start - b.start || a.end - b.end);
  const punctuated = words.some((word) => SENTENCE_END.test(word.text));
  const stretches = splitOnSilence(words, options).flatMap(splitOnRestart);
  const out: Candidate[] = [];
  let previousEnd = 0;
  stretches.forEach((stretch, i) => {
    const start = stretch.words[0].start;
    const end = Math.max(...stretch.words.map((word) => word.end));
    const next = stretches[i + 1];
    const pauseBefore = Math.max(0, start - previousEnd);
    const pauseAfter = next
      ? Math.max(0, next.words[0].start - end)
      : source.duration > 0
        ? Math.max(0, source.duration - end)
        : null;
    previousEnd = end;
    const { tokens } = contentOf(stretch.words);
    // A stretch of nothing but "um" is not an attempt at a line.
    if (!tokens.length) return;
    out.push({
      words: stretch.words,
      tokens,
      source,
      start,
      end,
      abandoned: stretch.abandoned,
      unfinished: stretch.abandoned || endsUnfinished(stretch.words, punctuated),
      pauseBefore,
      pauseAfter,
    });
  });
  return out;
}

function toTake(candidate: Candidate, line: readonly Candidate[], options: Required<TakeOptions>): Take {
  const { source, words, start, end, pauseBefore, pauseAfter } = candidate;
  const cutOff =
    candidate.unfinished ||
    line.some((other) => other !== candidate && (isOpeningOf(candidate, other) || brokeOffInto(candidate, other)));
  const restartedAfter =
    cutOff &&
    line.some(
      (other) =>
        other !== candidate &&
        restartedBy(candidate, other) &&
        other.tokens[0] === candidate.tokens[0] &&
        other.tokens[1] === (candidate.tokens[1] ?? other.tokens[1]),
    );
  return {
    id: `${source.mediaHash}:${Math.round(start * 1000)}`,
    mediaId: source.mediaId,
    mediaHash: source.mediaHash,
    mediaName: source.mediaName,
    start,
    end,
    text: words.map((word) => word.text).join(" "),
    words,
    signals: {
      cutOff,
      restart: candidate.abandoned || restartedAfter || hasFalseStart(words),
      fillers: findFillerWords(words, TAKE_FILLERS).map((match) => match.phrase),
      pauseBefore,
      pauseAfter,
      longPauseBefore: pauseBefore >= options.longPause,
      longPauseAfter: pauseAfter !== null && pauseAfter >= options.longPause,
    },
  };
}

/**
 * Group every source's spoken stretches into lines. Lines come out in the order their first attempt was recorded
 * (sources in the order given). The same file listed twice is read once.
 */
export function buildTakeLines(sources: readonly TakeSource[], options: TakeOptions = {}): TakeLine[] {
  const settings = { ...DEFAULTS, ...options };
  const seen = new Set<string>();
  const lines: Candidate[][] = [];
  for (const source of sources) {
    if (seen.has(source.mediaHash)) continue;
    seen.add(source.mediaHash);
    for (const candidate of candidatesOf(source, settings)) {
      let home: Candidate[] | undefined;
      let best = 0;
      for (const line of lines) {
        for (const member of line) {
          const score = matchScore(candidate, member, settings.similarity);
          // Ties go to the later line: a repeat usually follows the attempt it repeats.
          if (score > 0 && score >= best) {
            best = score;
            home = line;
          }
        }
      }
      if (home) home.push(candidate);
      else lines.push([candidate]);
    }
  }
  return lines.map((line) => {
    const takes = line.map((candidate) => toTake(candidate, line, settings));
    return { id: takes[0].id, takes };
  });
}
