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

/** The most words in a video's name (prompt 30): a card is read at a glance. */
export const NAME_WORDS = 5;
/** What people say before they say it. */
const LEAD = /^(?:(?:so|well|ok|okay|and|but|hey|hi|um+|uh+|like|today|yesterday|tonight|basically|honestly|anyway|just|i think|i mean|you know|guess what|this week|this morning|last week|last night|the other day|a few days ago)\b[\s,.:–—-]*)+/i;
/** Where the first thought ends. */
const BREAK = /\s*(?:[,;:–—(…]|\s-\s|\b(?:because|but|and then|and it|and i|and we|so that|so i|so we|which|while)\b)/i;
/** A name can't end on one of these. */
const HANGING = /^(?:a|an|the|to|of|in|on|at|for|from|with|by|as|and|or|but|so|than|that|this|these|those|my|your|our|their|his|her|its|i|we|you|they|is|are|was|were|be|been|am|it|it's|i'm|how|why|what|when|where|who|if|not|very|really|just|about|into|out|every|some)$/i;

/** What the words are about, in at most five of them. Their own words, in their order: nothing is added. */
export function shortName(words: string): string {
  const source = words.replace(/["“”«»*_#]/g, "").trim().replace(/\s+/g, " ");
  const sentence = source.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? source;
  const said = sentence.replace(LEAD, "") || sentence;
  // “Four months ago, I left school”: the first part is only when it was.
  const parts = said.replace(/\[[^\]]*\]/g, " ").split(BREAK).map((part) => part.replace(LEAD, "").trim()).filter(Boolean);
  const thought = parts.find((part) => part.split(" ").length > 1 && !/\bago$/i.test(part)) ?? parts[0] ?? "";
  let kept = thought.split(" ");
  if (kept.length > NAME_WORDS) {
    if (/^(?:a|an|the)$/i.test(kept[0])) kept = kept.slice(1);
    kept = kept.slice(0, NAME_WORDS);
    // “I left school to build”: build what?
    if (/^(?:to|a|an|the|\d+)$/i.test(kept[kept.length - 2]) && !/^(?:am|pm)$/i.test(kept[kept.length - 1])) kept = kept.slice(0, kept.length > 3 ? -2 : undefined);
  }
  while (kept.length > 2 && HANGING.test(kept[kept.length - 1]) && !/^\d+$/.test(kept[kept.length - 2])) kept.pop();
  const name = kept.join(" ").replace(/[.,;:!\s]+$/, "").slice(0, MAX);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** A name the person has not chosen: empty, or the default a new video starts with. */
export const isDefaultName = (name: string, defaults: readonly string[]) => !name.trim() || defaults.includes(name.trim());
