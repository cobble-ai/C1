/**
 * Prompt 23: the plan as a video before there is any footage.
 *
 * The placeholder timeline is computed from the plan every time, never stored: one card per line, in plan order, on
 * the A-roll (the speaker) or the B-roll (a screen or a picture over the voice), each as long as its line is spoken
 * (the radio edit, plus a breath) or, until then, as the estimate says. Captions come from the script's own words.
 * Reordering cards is reordering the plan. After filming, the cut builder keeps a card's length for a line that has
 * no clip yet ("Still to film"), so the cut keeps its shape.
 *
 * The radio edit is a guide, not footage: its audio is never the video's sound unless the person chose "Use this as
 * voice-over" (`voiceOver`), and it is never a clip in the media library.
 */
import { spokenText } from "./plan-gaps";
import { estimateLength, type SpeakingRate } from "./plan-script-length";
import { normaliseText } from "./plan-match-normalise";
import { countWords } from "./plan-script-rules";
import { lineLabels } from "./plan-state";
import type { LayoutId, PlanLine, PlanRole, VideoPlan } from "./plan-types";

/** A small breath after each spoken line, so the cards don't run into each other. */
export const BREATH_SECONDS = 0.3;
/** The shortest a card can be, so a one-word line is still seen. */
export const MIN_CARD_SECONDS = 1;
/** Most words on screen at once in a caption. */
export const CAPTION_WORDS = 6;

/** One line's audio in the radio edit: recorded by the person, or read by a voice. The audio itself is kept apart. */
export interface RadioLine {
  readonly seconds: number;
  readonly by: "person" | "voice";
  /** The voice's id, when a voice read it. */
  readonly voice?: string;
  /** The line's spoken words when this was made: when the line changes, this audio no longer fits it. */
  readonly forText: string;
  /** What the in-browser speech check heard, when it ran. */
  readonly heard?: string;
  /** The person kept a recording the check thought sounded different. */
  readonly kept?: boolean;
  readonly at: number;
}

export interface PreviewCard {
  readonly lineId: string;
  readonly label: string;
  readonly role: PlanRole;
  readonly text: string;
  readonly layout: LayoutId;
  readonly shotNote: string;
  /** A-roll: the speaker. B-roll: a screen recording or a picture, with the voice under it. */
  readonly roll: "a" | "b";
  readonly start: number;
  readonly seconds: number;
  /** "spoken": from the radio edit. "estimate": words at the person's speaking rate. */
  readonly timing: "spoken" | "estimate";
  /** The radio edit's audio no longer matches the line's words (the line changed after it was read). */
  readonly stale?: boolean;
}

export interface PreviewCaption {
  readonly lineId: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface PlaceholderTimeline {
  readonly cards: readonly PreviewCard[];
  readonly captions: readonly PreviewCaption[];
  readonly seconds: number;
  /** Lines with a usable radio edit, of all the lines with words. */
  readonly spoken: number;
  readonly speakable: number;
}

export const rollOfLayout = (layout: LayoutId): "a" | "b" => (layout === "face-close" || layout === "face-full" || layout === "custom" ? "a" : "b");

const round = (value: number, places = 3) => {
  const k = 10 ** places;
  return Math.round(value * k) / k;
};

/** The words a line says, as the radio edit keys them. */
export const radioText = (line: Pick<PlanLine, "text">): string => spokenText(line.text ?? "").trim().replace(/\s+/g, " ");

/** The radio edit for a line, when it still fits the line's words. */
export function usableRadio(line: Pick<PlanLine, "id" | "text">, radio: Readonly<Record<string, RadioLine>> | undefined): RadioLine | undefined {
  const entry = radio?.[line.id];
  if (!entry || !(entry.seconds > 0)) return undefined;
  return entry.forText === radioText(line) ? entry : undefined;
}

/** How long a line runs: spoken plus a breath, else estimated. Never under MIN_CARD_SECONDS. */
export function lineSeconds(line: PlanLine, rate: SpeakingRate, radio?: Readonly<Record<string, RadioLine>>): { seconds: number; timing: "spoken" | "estimate"; stale: boolean } {
  const heard = usableRadio(line, radio);
  if (heard) return { seconds: round(Math.max(MIN_CARD_SECONDS, heard.seconds + BREATH_SECONDS), 2), timing: "spoken", stale: false };
  const estimate = estimateLength([{ text: spokenText(line.text ?? "") }], rate).seconds;
  return { seconds: round(Math.max(MIN_CARD_SECONDS, estimate), 2), timing: "estimate", stale: Boolean(radio?.[line.id]) };
}

/** Caption pieces of at most CAPTION_WORDS words, spread over the spoken part of the card by word count. */
export function captionPieces(text: string, start: number, seconds: number): Array<{ text: string; start: number; end: number }> {
  const words = spokenText(text ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const pieces: string[][] = [];
  for (let i = 0; i < words.length; i += CAPTION_WORDS) pieces.push(words.slice(i, i + CAPTION_WORDS));
  // Even out the last piece ("a b c d e f g" is 4 + 3, not 6 + 1).
  if (pieces.length > 1 && pieces.at(-1)!.length < CAPTION_WORDS / 2) {
    const all = pieces.flat();
    const per = Math.ceil(all.length / pieces.length);
    pieces.length = 0;
    for (let i = 0; i < all.length; i += per) pieces.push(all.slice(i, i + per));
  }
  const speaking = Math.max(0.2, seconds - BREATH_SECONDS);
  let at = start;
  return pieces.map((piece) => {
    const length = (speaking * piece.length) / words.length;
    const out = { text: piece.join(" "), start: round(at), end: round(at + length) };
    at += length;
    return out;
  });
}

export function placeholderTimeline(plan: Pick<VideoPlan, "lines"> | undefined, rate: SpeakingRate, radio?: Readonly<Record<string, RadioLine>>): PlaceholderTimeline {
  const lines = plan?.lines ?? [];
  const labels = lineLabels(lines);
  const cards: PreviewCard[] = [];
  const captions: PreviewCaption[] = [];
  let at = 0;
  let spoken = 0;
  let speakable = 0;
  lines.forEach((line, i) => {
    const { seconds, timing, stale } = lineSeconds(line, rate, radio);
    if (radioText(line)) speakable += 1;
    if (timing === "spoken") spoken += 1;
    cards.push({
      lineId: line.id,
      label: labels[i],
      role: line.role,
      text: spokenText(line.text ?? "").trim(),
      layout: line.layout,
      shotNote: line.shotNote ?? "",
      roll: rollOfLayout(line.layout),
      start: round(at),
      seconds,
      timing,
      ...(stale ? { stale: true } : {}),
    });
    for (const piece of captionPieces(line.text, at, seconds)) captions.push({ lineId: line.id, ...piece });
    at += seconds;
  });
  return { cards, captions, seconds: round(at), spoken, speakable };
}

/** The card under a moment of the timeline (the last one at the very end). */
export function cardAt(timeline: PlaceholderTimeline, time: number): PreviewCard | undefined {
  return timeline.cards.find((card) => time >= card.start && time < card.start + card.seconds) ?? (time >= timeline.seconds ? timeline.cards.at(-1) : timeline.cards[0]);
}

export function captionAt(timeline: PlaceholderTimeline, time: number): PreviewCaption | undefined {
  return timeline.captions.find((caption) => time >= caption.start && time < caption.end);
}

/** Line ids in a new order, after a card was moved from one place to another (what the plan's reorder takes). */
export function movedOrder(lineIds: readonly string[], from: number, to: number): string[] {
  const out = [...lineIds];
  if (from < 0 || from >= out.length) return out;
  const [moved] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, moved);
  return out;
}

/**
 * Per line, the length the cut keeps for it while it has no clip ("Still to film"): the placeholder card's. Only the
 * lines with words or a shot (an empty line is not a shot).
 */
export function stillToFilmLengths(timeline: PlaceholderTimeline): Record<string, number> {
  const out: Record<string, number> = {};
  for (const card of timeline.cards) if (card.text || card.shotNote) out[card.lineId] = card.seconds;
  return out;
}

/** Spoken seconds a line may run before the on-line check says it is long: the word limit at the usual rate. */
export function spokenLimitSeconds(wordLimit: number): number {
  return round(wordLimit / 2.7, 1);
}

/** Words a line says, for the radio edit's prompter. */
export const prompterWords = (line: Pick<PlanLine, "text">): number => countWords(radioText(line));

const plainWords = (text: string): string[] =>
  spokenText(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/**
 * How much of the script the recording said, 0–1: the longest run of the script's words heard in order, over the
 * script's word count. The radio edit's check asks "Keep it, or redo?" under SAME_ENOUGH.
 */
export function heardShare(script: string, heard: string): number {
  const written = plainWords(script);
  if (!written.length) return 1;
  // As the clip matcher compares them, "Sixteen" is "16" and "that's" is "that is": Whisper writes numbers its own way.
  // The matcher knows only Latin words, so a script in another alphabet is compared as written.
  const matched = normaliseText(spokenText(script));
  const latin = matched.length >= written.length * 0.7;
  return Math.max(shareInOrder(written, plainWords(heard)), latin ? shareInOrder(matched, normaliseText(heard ?? "")) : 0);
}

function shareInOrder(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  const row = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = a[i - 1] === b[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1]);
      diagonal = above;
    }
  }
  return round(row[b.length] / a.length, 2);
}

/** Below this share of the script's words heard, the recording "sounded different from the script". */
export const SAME_ENOUGH = 0.6;

/**
 * The radio edit is a guide. It becomes the video's sound only when the person chose "Use this as voice-over" and
 * every line with words has its audio (a half-read voice-over would leave silent holes).
 */
export function radioIsVoiceOver(state: { readonly voiceOver?: boolean; readonly radio?: Readonly<Record<string, RadioLine>> } | undefined, plan: Pick<VideoPlan, "lines"> | undefined): boolean {
  if (!state?.voiceOver) return false;
  const lines = (plan?.lines ?? []).filter((line) => radioText(line));
  return lines.length > 0 && lines.every((line) => usableRadio(line, state.radio));
}
