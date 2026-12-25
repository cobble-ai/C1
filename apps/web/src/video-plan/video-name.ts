/**
 * A video's name from its plan (prompt 21): every video was "Untitled video" on Home, in the export's file name and
 * in "like your video", so a founder could not tell two apart. The angle names the story; without one, the hook.
 */
import type { VideoPlan } from "@openreel/core";

const MAX = 60;

/** The plan's name for the video, or "" when the plan has nothing to name it by. */
export function nameFromPlan(plan: VideoPlan | undefined): string {
  if (!plan) return "";
  // The brief keeps each part as { text, by }; older plans kept a plain string.
  const angle = (plan.brief as { angle?: string | { text?: string } } | undefined)?.angle;
  const angleText = typeof angle === "string" ? angle : angle?.text ?? "";
  const hook = plan.lines.find((line) => line.role === "hook") ?? plan.lines[0];
  const source = (angleText.trim() || hook?.text.trim() || "").replace(/\s+/g, " ");
  return shortName(source);
}

/** The first sentence, shortened at a word, without the closing full stop. */
export function shortName(words: string): string {
  const source = words.trim().replace(/\s+/g, " ");
  if (!source) return "";
  const sentence = source.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? source;
  const short = sentence.length <= MAX ? sentence : `${sentence.slice(0, MAX).replace(/\s+\S*$/, "")}…`;
  return short.replace(/[.,;:]+$/, "").trim();
}

/** A name the person has not chosen: empty, or the default a new video starts with. */
export const isDefaultName = (name: string, defaults: readonly string[]) => !name.trim() || defaults.includes(name.trim());
