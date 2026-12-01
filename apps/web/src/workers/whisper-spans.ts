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
    const hold = (time: number) => Math.min(end, Math.max(start, from + time));
    for (const chunk of output.chunks ?? []) {
      const [first, last] = chunk.timestamp;
      const begins = first === null ? null : hold(first);
      // A missing end runs to the end of the span only when nothing else says where the words stop.
      chunks.push({ text: chunk.text, timestamp: [begins ?? start, last === null ? end : hold(last)] });
    }
    onProgress((i + 1) / spans.length);
  }
  return { text: texts.filter(Boolean).join(" "), chunks };
}
