/**
 * Captions step aside (prompt 31, rule 2): while a title or a graphic with words is up, the captions stop, so there is
 * one thing to read. The same goes for footage in which the very words being said can be read. Nothing is changed in the project: the cues stay where they are, in the file exports too, and come
 * back by themselves when the title is moved, shortened or taken away. The preview and the export both draw what this
 * gives them.
 */
import type { CodeOverlay } from "../overlays/code-overlay";
import type { TextClip } from "../text/types";
import type { Subtitle, Timeline } from "../types/timeline";

/** Written words that stay up longer than this are a name in the corner, not something to stop and read. */
const LONGEST_TITLE = 8;
/** Less of a caption than this left before or after a title is a flash, so it is left out. */
const FLASH = 0.35;

export interface AsideSpan { readonly start: number; readonly end: number }

/** Settings that are looks or places, not words on the picture. */
const NOT_WORDS = new Set(["place", "align", "color", "accent", "background", "backgroundColor", "font", "moveTo", "mode", "marks", "look", "captions", "prefix", "suffix"]);
const hasLetters = (value: unknown): boolean => (Array.isArray(value) ? value.some(hasLetters) : typeof value === "string" && /[\p{L}\p{N}]/u.test(value));

/** Whether a made clip puts words on the picture. A box round something, or a bar that fills, does not. */
export function madeHasWords(overlay: Pick<CodeOverlay, "template" | "params" | "made">): boolean {
  if (!overlay.made) return false;
  if (overlay.template === "big-number" || overlay.template === "bar-chart" || overlay.template === "line-chart") return true;
  return overlay.made.fields.some((field) => (field.type === "text" || field.type === "lines") && !NOT_WORDS.has(field.key) && hasLetters(overlay.params?.[field.key]));
}

/** Footage that shows the words being said, a number on a blackboard: the caption would say it a second time. */
export const READS_ITSELF = "planReads";
const readsItself = (timeline: Pick<Timeline, "tracks"> | undefined) =>
  (timeline?.tracks ?? []).filter((track) => track.type !== "audio" && !track.hidden).flatMap((track) => track.clips.filter((clip) => clip.metadata?.[READS_ITSELF] === true && clip.metadata.captions !== "stay"));

/** The stretches where something else is there to read. `captions: "stay"` on a clip keeps them, because the person asked. */
export function asideSpans(overlays: readonly CodeOverlay[] = [], texts: readonly Pick<TextClip, "text" | "startTime" | "duration" | "metadata">[] = [], timeline?: Pick<Timeline, "tracks">): AsideSpan[] {
  const spans = [
    ...overlays.filter((overlay) => madeHasWords(overlay) && overlay.params?.captions !== "stay").map((overlay) => ({ start: overlay.start, end: overlay.start + overlay.duration })),
    ...texts.filter((clip) => clip.duration <= LONGEST_TITLE && hasLetters(clip.text) && clip.metadata?.captions !== "stay").map((clip) => ({ start: clip.startTime, end: clip.startTime + clip.duration })),
    ...readsItself(timeline).map((clip) => ({ start: clip.startTime, end: clip.startTime + clip.duration })),
  ].filter((span) => span.end > span.start).sort((a, b) => a.start - b.start);
  const out: AsideSpan[] = [];
  for (const span of spans) {
    const last = out[out.length - 1];
    if (last && span.start <= last.end + FLASH) out[out.length - 1] = { start: last.start, end: Math.max(last.end, span.end) };
    else out.push(span);
  }
  return out;
}

/** The captions as they are drawn: cut off at each span, and left out where only a flash would remain. The same list when nothing changes. */
export function captionsAside<T extends Pick<Subtitle, "startTime" | "endTime">>(cues: readonly T[], spans: readonly AsideSpan[]): readonly T[] {
  if (!spans.length || !cues.some((cue) => spans.some((span) => cue.startTime < span.end && cue.endTime > span.start))) return cues;
  return cues.flatMap((cue) => {
    let parts = [{ start: cue.startTime, end: cue.endTime }];
    for (const span of spans) parts = parts.flatMap((part) => (part.start >= span.end || part.end <= span.start ? [part] : [{ start: part.start, end: span.start }, { start: span.end, end: part.end }]));
    const whole = parts.length === 1 && parts[0].start === cue.startTime && parts[0].end === cue.endTime;
    return whole ? [cue] : parts.filter((part) => part.end - part.start >= FLASH).map((part) => ({ ...cue, startTime: part.start, endTime: part.end }));
  });
}
