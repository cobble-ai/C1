/** Group transcript words that already sit on the timeline into caption cues. */

export interface PlacedWord {
  text: string;
  start: number;
  end: number;
}

export interface PlacedCue {
  text: string;
  startTime: number;
  endTime: number;
  words: Array<{ text: string; startTime: number; endTime: number }>;
}

/**
 * Sizes for one sentence of n words, at most max each, as even as they can be:
 * 4 words at 3 a caption are 2 and 2, not 3 and 1.
 */
export function evenSizes(n: number, max: number): number[] {
  if (n <= 0) return [];
  const count = Math.ceil(n / Math.max(1, max));
  const base = Math.floor(n / count);
  return Array.from({ length: count }, (_, index) => base + (index < n % count ? 1 : 0));
}

export function cuesFromPlacedWords(words: readonly PlacedWord[], maxWords: number): PlacedCue[] {
  const clean = words
    .map((word) => ({ text: word.text.trim(), start: word.start, end: word.end }))
    .filter((word) => word.text.length > 0 && word.end > word.start)
    .sort((a, b) => a.start - b.start);
  const sentences: (typeof clean)[] = [];
  let sentence: typeof clean = [];
  for (const word of clean) {
    sentence.push(word);
    if (/[.!?]["']?$/.test(word.text)) {
      sentences.push(sentence);
      sentence = [];
    }
  }
  if (sentence.length) sentences.push(sentence);
  const cues: PlacedCue[] = [];
  for (const words of sentences) {
    let at = 0;
    for (const size of evenSizes(words.length, maxWords)) {
      const slice = words.slice(at, at + size);
      at += size;
      cues.push({
        text: slice.map((word) => word.text).join(" "),
        startTime: slice[0].start,
        endTime: slice[slice.length - 1].end,
        words: slice.map((word) => ({ text: word.text, startTime: word.start, endTime: word.end })),
      });
    }
  }
  return cues;
}
