/**
 * whisper.cpp's DTW word times land 0.07 to 0.31 s after the word really starts (measured on a known script,
 * reference/p8-report.md). A cut on such a start clips the first syllable. This moves each start back to where the
 * sound of that word begins, using the audio itself.
 */
export interface TimedWord {
  text: string;
  start: number;
  end: number;
}

const FRAME = 0.01;

/** Loudness in dB of each 10 ms frame of 16 kHz mono samples. */
export function frameLevels(samples: Int16Array | Float32Array, rate = 16_000): Float32Array {
  const hop = Math.round(rate * FRAME);
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  const frames = new Float32Array(Math.floor(samples.length / hop));
  for (let f = 0; f < frames.length; f += 1) {
    let sum = 0;
    for (let i = f * hop; i < (f + 1) * hop; i += 1) {
      const v = samples[i] * scale;
      sum += v * v;
    }
    frames[f] = 10 * Math.log10(sum / hop + 1e-12);
  }
  return frames;
}

/**
 * Moves each word's start back over sound that belongs to it: from the given start, step back while the frame is
 * louder than the quiet floor, never past `maxBack`, never before the previous word's start. A word that follows a
 * pause lands on the end of that pause. A word inside running speech, where there is no quiet to find, moves back by
 * the engine's typical lateness (`bias`), held after the previous word.
 */
function loudness(levels: Float32Array): { floor: number; threshold: number } {
  const sorted = Array.from(levels).sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const peak = sorted[Math.floor(sorted.length * 0.95)];
  // Halfway (in dB) between the quiet floor and loud speech, at least 12 dB over the floor.
  return { floor, threshold: Math.max(floor + 12, (floor + peak) / 2 - 6) };
}

/** Quieter than this (dBFS) is silence: digital silence, or a room with nothing going on. */
export const SILENCE_DB = -45;

/**
 * Whisper invents words in silence ("Thank you." over 42 s of nothing, measured). A word with no frame above
 * SILENCE_DB anywhere under it, or within 0.1 s of it, has no sound and is dropped. The level is absolute, not
 * relative to the clip's quiet floor: under music the floor is the music, and speech over it is not 12 dB louder
 * (a relative rule dropped 80% of the words of the music clip, measured).
 */
export function dropSilentWords(words: readonly TimedWord[], levels: Float32Array): TimedWord[] {
  if (!levels.length) return [...words];
  const heard = (word: TimedWord) => {
    const from = Math.max(0, Math.floor((word.start - 0.1) / FRAME));
    const to = Math.min(levels.length - 1, Math.ceil((word.end + 0.1) / FRAME));
    for (let f = from; f <= to; f += 1) if (levels[f] > SILENCE_DB) return true;
    return false;
  };
  return words.filter(heard);
}

export function snapStarts(
  words: readonly TimedWord[],
  levels: Float32Array,
  { maxBack = 0.4, bias = 0.1 } = {},
): TimedWord[] {
  if (!words.length || !levels.length) return words.map((word) => ({ ...word }));
  const { threshold } = loudness(levels);
  const loud = (t: number) => {
    const f = Math.floor(t / FRAME);
    return f >= 0 && f < levels.length && levels[f] > threshold;
  };
  const out: TimedWord[] = [];
  words.forEach((word, index) => {
    const previous = out[index - 1];
    const lowest = Math.max(0, word.start - maxBack, previous ? previous.start + 0.05 : 0);
    let t = word.start;
    // A start that sits in quiet is moved forward to the sound, up to 0.1 s.
    if (!loud(t)) {
      let ahead = t;
      while (ahead < word.start + 0.1 && !loud(ahead)) ahead += FRAME;
      if (loud(ahead)) t = ahead;
    }
    let found = false;
    while (t - FRAME >= lowest) {
      if (!loud(t - FRAME)) {
        found = true;
        break;
      }
      t -= FRAME;
    }
    const start = +(found ? t : Math.max(lowest, word.start - bias)).toFixed(3);
    const end = +Math.max(start + 0.02, word.end).toFixed(3);
    out.push({ ...word, start, end });
    if (previous && previous.end > start) previous.end = Math.max(previous.start + 0.02, start);
  });
  return out;
}

/**
 * whisper.cpp's word ends run on into the silence after the word: a median 0.32 s late, 0.73 s at worst, on the four
 * eval shoots (eval/shoot-ends.ts). A cut kept to such an end leaves that silence in. This pulls each end back over
 * trailing quiet to where the word's sound stops, plus a short tail so a soft last consonant is not clipped. "Quiet"
 * is lower than for starts (a word fades out), and only a run of at least `minQuiet` moves the end: a dip inside
 * running speech does not.
 */
export function snapEnds(
  words: readonly TimedWord[],
  levels: Float32Array,
  { tail = 0.05, minQuiet = 0.08 } = {},
): TimedWord[] {
  if (!words.length || !levels.length) return words.map((word) => ({ ...word }));
  const { floor, threshold } = loudness(levels);
  const quietBelow = floor + (threshold - floor) / 2;
  const quiet = (f: number) => f < 0 || f >= levels.length || levels[f] <= quietBelow;
  return words.map((word) => {
    const lowest = word.start + 0.02;
    let f = Math.min(levels.length, Math.round(word.end / FRAME)) - 1;
    let run = 0;
    while (f * FRAME >= lowest && quiet(f)) {
      f -= 1;
      run += FRAME;
    }
    if (run < minQuiet || f * FRAME < lowest) return { ...word };
    const end = +Math.min(word.end, Math.max(lowest, (f + 1) * FRAME + tail)).toFixed(3);
    return { ...word, end };
  });
}
