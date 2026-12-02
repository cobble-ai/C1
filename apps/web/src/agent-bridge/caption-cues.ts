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

export function cuesFromPlacedWords(words: readonly PlacedWord[], maxWords: number): PlacedCue[] {
  const clean = words
    .map((word) => ({ text: word.text.trim(), start: word.start, end: word.end }))
    .filter((word) => word.text.length > 0 && word.end > word.start)
    .sort((a, b) => a.start - b.start);
  const cues: PlacedCue[] = [];
  for (let index = 0; index < clean.length; index += maxWords) {
    const slice = clean.slice(index, index + maxWords);
    cues.push({
      text: slice.map((word) => word.text).join(" "),
      startTime: slice[0].start,
      endTime: slice[slice.length - 1].end,
      words: slice.map((word) => ({ text: word.text, startTime: word.start, endTime: word.end })),
    });
  }
  return cues;
}
