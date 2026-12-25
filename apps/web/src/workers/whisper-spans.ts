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

/** The middle of the quietest quarter second within `reach` of `near`: where one sentence stops and the next begins. */
function pauseNear(samples: Float32Array, near: number, reach: number): number {
  const window = 12;
  const first = Math.max(0, Math.floor((near - reach) / FRAME));
  const last = Math.min(Math.floor(samples.length / SAMPLE_RATE / FRAME) - window, Math.ceil((near + reach) / FRAME));
  const hop = Math.round(FRAME * SAMPLE_RATE);
  let best = near;
  let quietest = Infinity;
  for (let frame = first; frame <= last; frame += 1) {
    let sum = 0;
    for (let i = frame * hop; i < (frame + window) * hop; i += 1) sum += samples[i] * samples[i];
    if (sum < quietest) { quietest = sum; best = (frame + window / 2) * FRAME; }
  }
  return best;
}

/** Words without times, laid over their stretch by their length, each sentence kept between the pauses around it. */
export function spreadWords(chunks: readonly Chunk[], start: number, end: number, samples: Float32Array): Chunk[] {
  const size = (chunk: Chunk) => chunk.text.trim().length + 1;
  const total = chunks.reduce((sum, chunk) => sum + size(chunk), 0);
  const sentences: Chunk[][] = [[]];
  chunks.forEach((chunk, i) => {
    sentences[sentences.length - 1].push(chunk);
    if (/[.!?…]["')\]”’]*$/.test(chunk.text.trim()) && i < chunks.length - 1) sentences.push([]);
  });
  const out: Chunk[] = [];
  let from = start;
  let said = 0;
  sentences.forEach((sentence, i) => {
    const length = sentence.reduce((sum, chunk) => sum + size(chunk), 0);
    said += length;
    const guess = start + ((end - start) * said) / total;
    const to = i === sentences.length - 1 ? end : Math.max(from + 0.1, Math.min(end, pauseNear(samples, guess, Math.min(1.5, (guess - from) / 2))));
    let at = from;
    for (const chunk of sentence) {
      const next = Math.min(to, at + ((to - from) * size(chunk)) / length);
      out.push({ text: chunk.text, timestamp: [at, next] });
      at = next;
    }
    from = to;
  });
  return out;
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
    chunks.push(...(timesLost(heard) ? spreadWords(heard, start, end, audio) : heard));
    onProgress((i + 1) / spans.length);
  }
  return { text: texts.filter(Boolean).join(" "), chunks };
}
