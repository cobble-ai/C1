/**
 * What kind of clip a media item is, for the New video screen: Talking, B-roll or Screen.
 *
 * The rule, in this order (the first that applies wins; the reason says which):
 *   1. a clip with sound whose words cover more than 30% of its length          → Talking;
 *   2. made by Cobble's own screen recorder, or named "Screen Recording" /
 *      "ScreenRecording", or (no camera make or model in the file AND a frame
 *      that looks like a user interface: flat areas and hard edges)             → Screen;
 *   3. a clip somebody says a whole sentence in, however long the quiet round it   → Talking (prompt 29);
 *   4. anything else                                                              → B-roll.
 *
 * Speech coverage is only known once the clip is transcribed. Until then a clip with sound that nothing above
 * claims has no answer yet (null): the screen shows "Checking…" and asks again when the words arrive.
 * A kind the person chose (chosenBy "person") is never replaced by this rule; that lives in the caller.
 */
import type { MediaKindTag } from "./plan-types";

/** More than this share of a clip covered by words makes it Talking. */
export const CLIP_TALKING_SHARE = 0.3;
/** A frame this flat (neighbouring pixels exactly equal) with some hard edges reads as a user interface. */
export const UI_FLAT_SHARE = 0.55;
export const UI_EDGE_SHARE = 0.008;

export interface ClipWord {
  readonly text?: string;
  readonly start: number;
  readonly end: number;
}

export interface ClassifyClipInput {
  readonly name: string;
  /** Seconds. */
  readonly duration: number;
  /** False when the file has no sound track (it can never be Talking). */
  readonly hasSound: boolean;
  /** Words of the transcript, in source seconds; undefined while transcription is not done; [] when no speech was found. */
  readonly words?: readonly ClipWord[] | null;
  /** The file came straight from Cobble's own screen recorder. */
  readonly recordedAsScreen?: boolean;
  /** True when the file carries a camera make or model (false = none found; undefined = not looked at, so no opinion). */
  readonly hasCameraInfo?: boolean;
  /** Whether a frame of the clip looks like a user interface (undefined = not looked at, so no opinion). */
  readonly frameLooksLikeUi?: boolean;
}

/** Seconds of the clip covered by words, with overlaps counted once. */
export function coveredSeconds(words: readonly ClipWord[]): number {
  const spans = words
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start)
    .map((w) => [w.start, w.end] as const)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let from = -Infinity;
  let to = -Infinity;
  for (const [s, e] of spans) {
    if (s > to) {
      if (to > from) total += to - from;
      from = s;
      to = e;
    } else to = Math.max(to, e);
  }
  if (to > from) total += to - from;
  return total;
}

/** 0..1: how much of the clip words cover. 0 when the length is not known. */
export function clipSpeechShare(words: readonly ClipWord[], duration: number): number {
  return duration > 0 ? Math.min(1, coveredSeconds(words) / duration) : 0;
}

/** This many different words with no pause over a second is a sentence somebody said to be heard. */
const SENTENCE_WORDS = 4;
const SENTENCE_PAUSE = 1;
/** What the listener makes of a quiet room. */
const HEARD_IN_NOISE = /^(?:thank|thanks|you|for|watching|okay|ok|um+|uh+|oh|yeah|so|much|very|bye)$/;

/** Whether a whole sentence is said anywhere in the clip. A word or two off camera is not one, nor is "Thank you. Thank you. Thank you." over noise. */
export function saysASentence(words: readonly ClipWord[]): boolean {
  let run: string[] = [];
  let end = -Infinity;
  for (const [i, word] of [...words].sort((a, b) => a.start - b.start).entries()) {
    if (word.start - end > SENTENCE_PAUSE) run = [];
    end = Math.max(end, word.end);
    const said = word.text === undefined ? String(i) : word.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
    if (said && !HEARD_IN_NOISE.test(said)) run.push(said);
    if (new Set(run).size >= SENTENCE_WORDS) return true;
  }
  return false;
}

export const SCREEN_NAME_PATTERN = /screen\s*[-_ ]?\s*recording/i;
/** "broll", "b-roll", "B_roll 2": the person named it B-roll, so the screen-like-frame guess does not apply. */
export const BROLL_NAME_PATTERN = /(^|[^a-z])b[-_ ]?roll([^a-z]|$)/i;

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** The kind of one clip, or null while a transcript it needs is not ready. `chosenBy` is always "cobble". */
export function classifyClip(input: ClassifyClipInput): MediaKindTag | null {
  const { words } = input;
  const share = words && input.hasSound ? clipSpeechShare(words, input.duration) : 0;
  if (words && input.hasSound && share > CLIP_TALKING_SHARE) {
    return { kind: "talking", chosenBy: "cobble", reason: `Speech covers ${percent(share)} of the clip, more than ${percent(CLIP_TALKING_SHARE)}.` };
  }
  if (input.recordedAsScreen) return { kind: "screen", chosenBy: "cobble", reason: "Recorded with Cobble's screen recorder." };
  if (SCREEN_NAME_PATTERN.test(input.name)) return { kind: "screen", chosenBy: "cobble", reason: "The file name says screen recording." };
  if (BROLL_NAME_PATTERN.test(input.name) && !(input.hasSound && !words)) {
    return { kind: "broll", chosenBy: "cobble", reason: "The file name says B-roll." };
  }
  if (input.hasCameraInfo === false && input.frameLooksLikeUi === true) {
    return { kind: "screen", chosenBy: "cobble", reason: "No camera make or model, and a frame that looks like a screen." };
  }
  // A clip with sound that nothing above claimed may still turn out to be Talking once its words arrive.
  if (input.hasSound && !words) return null;
  if (words && input.hasSound && saysASentence(words)) return { kind: "talking", chosenBy: "cobble", reason: "Somebody says a whole sentence in it." };
  const why = !input.hasSound ? "No sound." : `Speech covers ${percent(share)} of the clip.`;
  return { kind: "broll", chosenBy: "cobble", reason: `${why} Not a screen recording.` };
}

/**
 * Whether an RGBA frame looks like a user interface: most neighbouring pixels are exactly equal (flat panels,
 * which camera noise and video compression rarely give), and there are hard edges (text, borders, buttons).
 * Pure, so it can be tested on made-up frames.
 */
export function looksLikeUiFrame(rgba: ArrayLike<number>, width: number, height: number): boolean {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) return false;
  let pairs = 0;
  let flat = 0;
  let edges = 0;
  const luma = (i: number) => 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      const j = i + 4;
      pairs++;
      if (rgba[i] === rgba[j] && rgba[i + 1] === rgba[j + 1] && rgba[i + 2] === rgba[j + 2]) flat++;
      else if (Math.abs(luma(i) - luma(j)) > 72) edges++;
    }
  }
  return pairs > 0 && flat / pairs >= UI_FLAT_SHARE && edges / pairs >= UI_EDGE_SHARE;
}

const CAMERA_KEYS = [
  "com.apple.quicktime.make",
  "com.apple.quicktime.model",
  "©mak",
  "©mod",
  "©swr",
  "Exif",
];

/**
 * Whether the start or end of a media file names a camera: QuickTime/iPhone make and model keys, the ©mak/©mod
 * atoms, or an Exif block. A false answer means none was found in the bytes given, not that the file has none.
 */
export function hasCameraInfo(bytes: Uint8Array): boolean {
  let text = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) text += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  return CAMERA_KEYS.some((key) => {
    // ©mak is a Latin-1 byte 0xA9 in the file, which fromCharCode keeps as ©.
    return text.includes(key);
  });
}
