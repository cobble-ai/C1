/**
 * Prompt 27: what a viewer can and cannot get from a made clip, measured from what it really draws: how large its
 * words are, whether there is time to read them twice, and whether it sits on the speaker's face.
 */
import { momentText, round1, type Finding } from "../cut-review/review-types";

/** Words read a second by someone watching, not reading: slow on purpose. */
const WORDS_PER_SECOND = 4;
/** The smallest text that reads on a phone, as a share of the frame's short side: 36 px of 1080, about 13 px on the phone. */
export const SMALLEST_TEXT = 36 / 1080;

export interface MadeText { readonly text: string; readonly px: number }
export interface MadeLook {
  readonly id: string;
  readonly name: string;
  readonly start: number;
  readonly seconds: number;
  /** The words on screen once everything has arrived, with their sizes in the frame's own pixels. */
  readonly texts: readonly MadeText[];
  readonly frame: { readonly width: number; readonly height: number };
  /** How much of a face it covers at the worst moment it is on screen, 0 to 1; null when no face is on screen there. */
  readonly face: number | null;
  /** The moment it covers a face the most, in timeline seconds. */
  readonly faceAt?: number;
  /** No face was found in a clip of someone talking, so where it is was assumed. */
  readonly faceGuess?: boolean;
  readonly error?: string;
}

/** How much of a face may be covered before it is a problem: a found face is a whole head, so a touch of hair is let go; a guess can be off by more. */
export const FACE_TOUCH = 0.05;
export const FACE_TOUCH_GUESS = 0.15;
export const coversFace = (look: Pick<MadeLook, "face" | "faceGuess">): boolean => look.face !== null && look.face > (look.faceGuess ? FACE_TOUCH_GUESS : FACE_TOUCH);

/** Long enough to read the words twice, with a moment to notice them. */
export function secondsToReadTwice(texts: readonly Pick<MadeText, "text">[]): number {
  const words = texts.flatMap((item) => item.text.trim().split(/\s+/)).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  return words ? round1(Math.max(1, 0.4 + (2 * words) / WORDS_PER_SECOND)) : 0;
}

export function madeFindings(clips: readonly MadeLook[]): Finding[] {
  const out: Finding[] = [];
  for (const clip of clips) {
    const base = { lens: "viewer" as const, at: clip.start, end: clip.start + clip.seconds };
    const at = momentText(clip.start);
    const what = clip.name.toLowerCase();
    const ask = (request: string): Finding["fix"] => ({ kind: "ask", request: `The made clip ${clip.id} (${clip.name}) at ${at}: ${request} Make one change, and only that.` });
    if (clip.error) {
      out.push({ ...base, id: `viewer:made-broken:${clip.id}`, kind: "made-broken", top: true, text: `The ${what} at ${at} does not draw, so nobody sees it.`, detail: clip.error, params: { name: clip.name, at }, fix: ask("It does not draw. Find out why and put it right.") });
      continue;
    }
    const least = Math.min(clip.frame.width, clip.frame.height) * SMALLEST_TEXT;
    const small = clip.texts.filter((item) => item.text.trim() && item.px < least - 0.5).sort((a, b) => a.px - b.px)[0];
    if (small) out.push({ ...base, id: `viewer:made-small:${clip.id}`, kind: "made-small", text: `“${small.text}” in the ${what} at ${at} is too small to read on a phone.`, detail: `${Math.round(small.px)} px, at least ${Math.round(least)} px`, number: { value: Math.round(small.px), unit: "px", target: Math.round(least) }, params: { name: clip.name, at, words: small.text }, fix: ask(`“${small.text}” is too small for a phone. Fewer words, or more room.`) });
    const need = secondsToReadTwice(clip.texts);
    if (clip.seconds < need - 0.3) out.push({ ...base, id: `viewer:made-short:${clip.id}`, kind: "made-short", text: `The ${what} at ${at} is gone before it can be read twice.`, detail: `${round1(clip.seconds)} s, needs about ${need} s`, number: { value: round1(clip.seconds), unit: "s", target: need }, params: { name: clip.name, at, need }, fix: ask(`It is on screen for ${round1(clip.seconds)} s and needs about ${need} s to be read twice. Longer, or fewer words.`) });
    if (coversFace(clip)) out.push({ ...base, at: clip.faceAt ?? clip.start, id: `viewer:made-face:${clip.id}`, kind: "made-face", text: `The ${what} at ${at} covers the speaker's face.`, detail: `about ${Math.round((clip.face ?? 0) * 100)}% of ${clip.faceGuess ? "where a face usually is; none was found, so this is a guess" : "it"}`, params: { name: clip.name, at }, fix: ask("It covers the speaker's face. Move it off the face.") });
  }
  return out;
}

/** A shot that is a graphic, not something to film: "chart of my followers", "title card: Day 1". */
export function isGraphicShot(note: string | undefined): boolean {
  const text = (note ?? "").toLowerCase();
  if (!text || /\b(screen ?recording|film(ed|ing)?|footage)\b/.test(text)) return false;
  return /\b((bar|line|pie|growth)?[- ]?(chart|graph)s?|graphics?|infographic|title ?card|end ?card|quote ?card|lower ?third|animated|animation|(big|counting|animated) number|number (counting|counts|that counts|popping|pops|on screen)|(text|title|words|list|number|quote) on (the )?screen|on[- ]screen (text|title|list|number)|counter|countdown|progress bar|diagram|list that builds)\b/.test(text);
}
