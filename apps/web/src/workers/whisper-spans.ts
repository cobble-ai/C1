import type { SpeechSpan } from "../utils/speech-spans";

export interface WhisperOutput {
  text: string;
  chunks?: Array<{
    text: string;
    timestamp: [number | null, number | null];
  }>;
}

const SAMPLE_RATE = 16_000;
/** Audio kept around a span so its first and last sounds are not clipped. */
const PADDING = 0.15;

type Chunk = NonNullable<WhisperOutput["chunks"]>[number];
/** Shorter than any word anybody says. */
const NO_TIME = 0.03;
const FRAME = 0.02;

/**
 * Now and then the model hears every word of a stretch and puts them all at one moment (prompt 29: twenty words at
 * 10.72 s, so a line of the first cut was 0.04 s long).
 */
export function timesLost(chunks: readonly Chunk[]): boolean {
  const none = chunks.filter(({ timestamp: [from, to] }) => to !== null && from !== null && to - from < NO_TIME).length;
  return chunks.length >= 4 && none > chunks.length / 2;
}

/** Quiet this long at a word's edge is a pause, not part of the word. */
const EDGE_QUIET = 0.2;
/** Nobody stops this long inside a word. */
const INNER_QUIET = 0.4;
/** This far under the stretch's loud parts nobody is speaking, dB. */
const QUIET_UNDER = 25;

/** Whether anything is heard in each 20 ms of a stretch, against its own loud parts. */
function soundIn(start: number, end: number, samples: Float32Array): (frame: number) => boolean {
  const hop = Math.round(FRAME * SAMPLE_RATE);
  const first = Math.floor(start / FRAME);
  const levels: number[] = [];
  for (let frame = first; frame * FRAME < end && (frame + 1) * hop <= samples.length; frame += 1) {
    let sum = 0;
    for (let i = frame * hop; i < (frame + 1) * hop; i += 1) sum += samples[i] * samples[i];
    levels.push(10 * Math.log10(sum / hop + 1e-12));
  }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.9)] ?? 0;
  return (frame) => (levels[frame - first] ?? -Infinity) > loud - QUIET_UNDER;
}

/**
 * A word said after a pause is often given the pause too: "But" from 53.3 to 54.3 s, said at 54.2 (prompt 29). Trimming
 * that pause then took the word out of the captions. Each word's edges move in to its own sound. A pause in the middle
 * of one ("co… co-founder", two seconds of it, prompt 31) isn't said either: the word is where most of its sound is.
 */
export function tightenWords(chunks: readonly Chunk[], start: number, end: number, samples: Float32Array): Chunk[] {
  const heard = soundIn(start, end, samples);
  return chunks.map((chunk) => {
    const [from, to] = chunk.timestamp;
    if (from === null || to === null || to - from < EDGE_QUIET * 2) return chunk;
    let a = Math.floor(from / FRAME);
    let b = Math.ceil(to / FRAME);
    while (a < b && !heard(a)) a += 1;
    while (b > a && !heard(b - 1)) b -= 1;
    if (a >= b) return chunk;
    const parts: Array<[number, number]> = [];
    for (let frame = a, quiet = 0; frame < b; frame += 1) {
      if (!heard(frame)) { quiet += 1; continue; }
      if (!parts.length || quiet * FRAME >= INNER_QUIET) parts.push([frame, frame + 1]);
      parts[parts.length - 1][1] = frame + 1;
      quiet = 0;
    }
    if (parts.length > 1) [a, b] = parts.reduce((most, part) => (part[1] - part[0] >= most[1] - most[0] ? part : most));
    // A little is kept, so a soft first or last sound is not clipped.
    const tight = [a * FRAME - 0.04, b * FRAME + 0.04];
    return { ...chunk, timestamp: [tight[0] - from >= EDGE_QUIET ? tight[0] : from, to - tight[1] >= EDGE_QUIET ? tight[1] : to] as [number, number] };
  });
}

/** Words without times, laid over the sound of their stretch by their length: none sits in a pause, and a sentence ends at one when one is near. */
export function spreadWords(chunks: readonly Chunk[], start: number, end: number, samples: Float32Array): Chunk[] {
  const heard = soundIn(start, end, samples);
  const parts: Array<{ from: number; to: number }> = [];
  for (let frame = Math.floor(start / FRAME); frame * FRAME < end; frame += 1) {
    if (!heard(frame)) continue;
    const last = parts[parts.length - 1];
    if (last && frame * FRAME - last.to < EDGE_QUIET) last.to = (frame + 1) * FRAME;
    else parts.push({ from: frame * FRAME, to: (frame + 1) * FRAME });
  }
  if (!parts.length) parts.push({ from: start, to: end });
  // Seconds of sound before the end of each part: the clock the words are laid on.
  let sound = 0;
  const ends = parts.map((part) => (sound += part.to - part.from));
  const at = (seconds: number, asStart: boolean): number => {
    const k = Math.max(0, ends.findIndex((until) => (asStart ? seconds < until - 1e-6 : seconds <= until + 1e-6)));
    return Math.min(end, Math.max(start, parts[k].to - (ends[k] - Math.min(seconds, ends[k]))));
  };
  const size = (chunk: Chunk) => chunk.text.trim().length + 1;
  const total = chunks.reduce((sum, chunk) => sum + size(chunk), 0);
  const out: Chunk[] = [];
  let sentence: Chunk[] = [];
  let from = 0;
  let said = 0;
  chunks.forEach((chunk, i) => {
    sentence.push(chunk);
    said += size(chunk);
    const last = i === chunks.length - 1;
    if (!last && !/[.!?…]["')\]”’]*$/.test(chunk.text.trim())) return;
    const guess = (sound * said) / total;
    const pause = ends.filter((until) => until > from + 0.1 && Math.abs(until - guess) < Math.min(1.5, (guess - from) / 2)).sort((a, b) => Math.abs(a - guess) - Math.abs(b - guess))[0];
    const to = last ? sound : pause ?? guess;
    const length = sentence.reduce((sum, word) => sum + size(word), 0);
    let clock = from;
    for (const word of sentence) {
      const next = clock + ((to - from) * size(word)) / length;
      out.push({ text: word.text, timestamp: [at(clock, true), at(next, false)] });
      clock = next;
    }
    from = to;
    sentence = [];
  });
  // A word laid across a pause is said on one side of it.
  return tightenWords(out, start, end, samples);
}

/**
 * Run the model once per speech span and put the times back on the recording's clock, held inside the span so a word
 * never reaches into the silence around it. Without spans the whole recording is one run, as before.
 */
export async function transcribeSpans(
  audio: Float32Array,
  spans: readonly SpeechSpan[] | undefined,
  run: (samples: Float32Array) => Promise<WhisperOutput>,
  onProgress: (fraction: number) => void,
): Promise<WhisperOutput> {
  if (!spans) return run(audio);
  const texts: string[] = [];
  const chunks: NonNullable<WhisperOutput["chunks"]> = [];
  for (let i = 0; i < spans.length; i++) {
    const { start, end } = spans[i];
    // The padding stops halfway to a neighbour, so no sound is heard by two runs.
    const from = Math.max(0, start - PADDING, i > 0 ? (spans[i - 1].end + start) / 2 : 0);
    const to = Math.min(end + PADDING, i + 1 < spans.length ? (end + spans[i + 1].start) / 2 : Infinity);
    const output = await run(audio.slice(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE)));
    texts.push(output.text.trim());
    const heard: Chunk[] = [];
    const hold = (time: number) => Math.min(end, Math.max(start, from + time));
    for (const chunk of output.chunks ?? []) {
      const [first, last] = chunk.timestamp;
      const begins = first === null ? null : hold(first);
      // A missing end runs to the end of the span only when nothing else says where the words stop.
      heard.push({ text: chunk.text, timestamp: [begins ?? start, last === null ? end : hold(last)] });
    }
    chunks.push(...(timesLost(heard) ? spreadWords(heard, start, end, audio) : tightenWords(heard, start, end, audio)));
    onProgress((i + 1) / spans.length);
  }
  return { text: texts.filter(Boolean).join(" "), chunks };
}
