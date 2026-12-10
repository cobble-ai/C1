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

/** Break a title into the fewest lines that fit, as even as they can be. Breaks that are already there stay. */
export function titleLines(text: string, fits: (line: string) => boolean): string {
  return text.trim().split(/\s*\n\s*/).map((part) => {
    const words = part.split(/\s+/);
    for (let count = 1; count < words.length; count += 1) {
      const lines: string[] = [];
      let at = 0;
      for (let left = count; left > 0; left -= 1) {
        const target = words.slice(at).join(" ").length / left;
        let line = words[at++];
        while (at < words.length - (left - 1) && (left === 1 || Math.abs(`${line} ${words[at]}`.length - target) <= Math.abs(line.length - target))) line += ` ${words[at++]}`;
        lines.push(line);
      }
      if (lines.every(fits)) return lines.join("\n");
    }
    return words.join("\n");
  }).join("\n");
}

export interface SpeechClip {
  id: string;
  mediaId: string;
  start: number;
  duration: number;
  inPoint: number;
  speed: number;
}

interface CueLike {
  text: string;
  startTime: number;
  endTime: number;
  words?: Array<{ text: string; startTime: number; endTime: number }>;
}

/**
 * Captions follow the speech they were made from. Each word is placed again at
 * the time its audio now plays. A word whose audio is gone is dropped, and a
 * cue with no words left is dropped. Words not over a speech clip stay put.
 */
export function followSpeech<T extends CueLike>(cues: readonly T[], before: readonly SpeechClip[], after: readonly SpeechClip[]): T[] {
  const at = (time: number): { time: number; stretch: number } | null => {
    const from = before.find((clip) => time >= clip.start && time < clip.start + clip.duration);
    if (!from) return { time, stretch: 1 };
    const source = from.inPoint + (time - from.start) * (from.speed || 1);
    const inside = (clip: SpeechClip) => clip.mediaId === from.mediaId && source >= clip.inPoint && source < clip.inPoint + clip.duration * (clip.speed || 1);
    const to = after.find((clip) => clip.id === from.id && inside(clip)) ?? after.find(inside);
    if (!to) return null;
    return { time: to.start + (source - to.inPoint) / (to.speed || 1), stretch: (from.speed || 1) / (to.speed || 1) };
  };
  const out: T[] = [];
  for (const cue of cues) {
    const words = cue.words?.length ? cue.words : [{ text: cue.text, startTime: cue.startTime, endTime: cue.endTime }];
    const moved = words.flatMap((word) => {
      const mid = (word.startTime + word.endTime) / 2;
      const next = at(mid);
      if (next === null) return [];
      // A word said faster is also shorter, or it would run into the next one.
      const half = ((word.endTime - word.startTime) / 2) * next.stretch;
      return [{ ...word, startTime: next.time - half, endTime: next.time + half }];
    });
    if (!moved.length) continue;
    out.push({
      ...cue,
      text: cue.words?.length ? moved.map((word) => word.text).join(" ") : cue.text,
      startTime: moved[0].startTime,
      endTime: moved[moved.length - 1].endTime,
      ...(cue.words?.length ? { words: moved } : {}),
    });
  }
  return out.sort((a, b) => a.startTime - b.startTime);
}
