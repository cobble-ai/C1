/**
 * Where someone is speaking, from loudness alone. Each span is transcribed by itself: over a whole file Whisper's word
 * times run straight through the silences, and it drops a line that is said again.
 */
export interface SpeechSpan {
  /** Seconds. */
  readonly start: number;
  readonly end: number;
}

export interface SpeechSpanOptions {
  /** Silence this long separates two spans. */
  readonly minSilence?: number;
  /** Shorter bursts are clicks, not speech. */
  readonly minSpeech?: number;
  /** Longer spans are split at their quietest moment, so each fits one Whisper window. */
  readonly maxSpan?: number;
}

const FRAME_SECONDS = 0.02;
/** Recordings whose loudest parts stay under this are silence (dBFS). */
const SILENT_RECORDING = -60;

function loudness(samples: Float32Array, frame: number): Float32Array {
  const out = new Float32Array(Math.ceil(samples.length / frame));
  for (let i = 0; i < out.length; i++) {
    const from = i * frame;
    const to = Math.min(samples.length, from + frame);
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j] * samples[j];
    out[i] = 10 * Math.log10(sum / (to - from) + 1e-12);
  }
  return out;
}

export function findSpeechSpans(
  samples: Float32Array,
  sampleRate: number,
  options: SpeechSpanOptions = {},
): SpeechSpan[] {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const seconds = frame / sampleRate;
  const levels = loudness(samples, frame);
  if (!levels.length) return [];
  const sorted = Float32Array.from(levels).sort();
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
  const loud = at(0.95);
  if (loud < SILENT_RECORDING) return [];
  // Just above the room's own noise, but always well under the voice.
  const threshold = Math.max(loud - 35, Math.min(at(0.1) + 10, loud - 12));

  const toFrames = (time: number) => Math.round(time / seconds);
  const gap = toFrames(options.minSilence ?? 0.6);
  const shortest = toFrames(options.minSpeech ?? 0.15);
  const longest = Math.max(2, toFrames(options.maxSpan ?? 28));

  const runs: Array<[number, number]> = [];
  levels.forEach((level, i) => {
    if (level < threshold) return;
    const last = runs[runs.length - 1];
    if (last && i - last[1] < gap) last[1] = i + 1;
    else runs.push([i, i + 1]);
  });

  const spans: SpeechSpan[] = [];
  const push = (from: number, to: number) =>
    spans.push({ start: from * seconds, end: Math.min(samples.length / sampleRate, to * seconds) });
  for (const [start, end] of runs) {
    if (end - start < shortest) continue;
    let from = start;
    while (end - from > longest) {
      let cut = from + longest;
      for (let i = from + Math.floor(longest / 2); i < from + longest; i++) if (levels[i] < levels[cut]) cut = i;
      push(from, cut);
      from = cut;
    }
    push(from, end);
  }
  return spans;
}
