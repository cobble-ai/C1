/**
 * Cobble's taste in numbers (prompt 31). docs/taste/README.md says what they mean and where each came from; everything
 * that builds, frames or judges a cut reads them here, so a change is made once.
 */
export const TASTE = {
  /** Anything with words is fully still for at least this long, and at least this long a word. */
  stillSeconds: 1.5,
  stillPerWord: 0.4,
  /** Words in a graphic, on top of its number. */
  graphicWords: 4,
  /** A picture or a graphic may be up this long before the word that brings it in. */
  earliest: 0.15,
  /** The longest a shot may stay the same when nothing in it was asked to move. */
  stillShot: 4,
  /** B-roll's share of a talking video when there is footage for it. */
  broll: { least: 0.2, good: 0.33, most: 0.5 },
  brollSeconds: 1.2,
  /** The whole head, hair and chin, as shares of the frame's height, in a shot of someone talking. */
  face: { least: 0.18, most: 0.42, good: 0.3, highest: 0.2, lowest: 0.45, line: 0.33, headroom: 0.02 },
  /**
   * How bright, 0 to 1. Below it a phone in daylight shows a shape, not a face. `lit`: the brightest fifth of a dark
   * picture; a desk in the light of one lamp is not too dark to see.
   */
  dark: { picture: 0.1, face: 0.16, lit: 0.22 },
  /** How far a shot may be enlarged past its own pixels before it looks soft. */
  enlarge: 1.15,
  /** Seconds for a drawn thing to arrive and to leave. */
  arrive: 0.5,
  leave: 0.35,
  /** A slow push: at least this long, and this much closer. */
  push: { seconds: 0.8, by: 0.08, most: 0.15 },
  /** Two neighbouring shots of the same thing are told apart by at least this much in size. */
  differ: 0.12,
  /** Rounds of fixing before the person sees it. */
  rounds: 2,
} as const;

/** What a phone's own buttons and names leave free, as shares of the frame, for a tall video. Wide ones only need an edge. */
/** The face Cobble writes captions in, and so everything else it draws: bundled, under the Open Font License. */
export const TASTE_FACE = "Geist";

export const PHONE_SAFE = { tall: { left: 0.03, right: 0.93, top: 0.07, bottom: 0.86 }, wide: { left: 0.03, right: 0.97, top: 0.04, bottom: 0.95 } } as const;

/** What the person's style or a studied reel changes about the numbers (rule 8 and rule 14). */
export interface TasteFor {
  /** Every length of drawn things is multiplied by this: 1.5 is "slower". */
  readonly pace?: number;
  readonly stillShot?: number;
  readonly broll?: number;
  /** "no text on screen", "no zooms", "no B-roll": nothing of that kind is made, or asked for by the check. */
  readonly noText?: boolean;
  readonly noPush?: boolean;
  readonly noBroll?: boolean;
  readonly graphicWords?: number;
}

/** How long words must be still to be taken in. */
export const stillFor = (words: number, pace = 1): number => Math.round(Math.max(TASTE.stillSeconds, words * TASTE.stillPerWord) * Math.max(1, pace) * 100) / 100;

/** The longest still shot allowed. A studied reel that holds longer, or a style that says so, wins. */
export const longestStill = (own: TasteFor = {}): number => own.stillShot ?? TASTE.stillShot;
