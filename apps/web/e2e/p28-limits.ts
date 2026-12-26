import type { Measure } from "./p28-measure";

/**
 * Prompt 28's limits, checked by the walk (P28_CHECK=1): words at rest, one main action, 13 px, AA contrast, "Claude"
 * only where it is really Claude, Cobble where the map says and once, nothing cut off or on top of something else.
 * A limit that is broken is here with its reason; anything else fails.
 */
const HOME = 40;
const REST = 60;
/** Screens that hold more words than the limit, and why (reference/p28-decisions.md, number 20). */
const EDITOR = "the editor behind it holds 44 words by itself, and all of them are counted";
const TALK = "Cobble's last reply and its question are both in the chat, beside the script";
export const MORE_WORDS: Record<string, { up: number; why: string }> = {
  "home-ideas": { up: 42, why: "the person opened where the idea came from" },
  "home-delete": { up: 48, why: "the question before a video is deleted for good is on top of Home" },
  "tour-editor": { up: 61, why: "the sample's guide says one line here, once" },
  "plan-question": { up: 65, why: TALK },
  "plan-working": { up: 69, why: TALK },
  "plan-ready-ask": { up: 81, why: `${TALK}, and it asks before editing with a gap in the script` },
  "plan-views": { up: 67, why: "the menu of views is open: eight names" },
  "plan-inspiration": { up: 61, why: "a studied reel is open beside the chat" },
  "plan-preview-read-it-out": { up: 61, why: "the reading strip is open under the picture" },
  "plan-compare-reel": { up: 73, why: "two videos are named beat by beat, one above the other" },
  "plan-compare-proposals": { up: 76, why: "the same, with two suggestions to accept" },
  "editor-caption": { up: 63, why: EDITOR },
  "editor-locked": { up: 61, why: "it says which computer has the video open, and what can be done" },
  "editor-chat-signed-out": { up: 68, why: "a sign-in that stopped working, with the two commands that fix it" },
  "editor-chat-not-installed": { up: 76, why: "the two commands to paste are words too" },
  "check-cut-plan": { up: 63, why: EDITOR },
  "check-cut-plan-done": { up: 62, why: EDITOR },
  "check-cut-inspiration": { up: 69, why: EDITOR },
  "check-cut-viewer": { up: 78, why: `${EDITOR}; the rest is what the first-time viewer said` },
  "check-cut-sound": { up: 73, why: EDITOR },
  "setup-blocked": { up: 66, why: "the browser itself has to be told, and the command is counted" },
};
/** Not text to read: a picture of the captions, small as it is on the card. */
const PICTURED: Record<string, string> = { "editor-caption": "Nobody tells you" };

/** Cobble is not here: these only hold the person's settings, footage or files (docs/design DSK15). */
export const NO_COBBLE = new Set([
  "settings-fresh", "settings", "style-empty", "style", "editor-style", "plan-your-style", "editor-settings", "editor-about", "editor-shortcuts", "editor-find",
  "export", "export-below", "trials-new", "trials", "variations", "beside-last", "editor-inspiration", "check-plan-picker", "home-delete",
]);

/** The connection, the model, setup, and the one line that says whose Claude reads what. */
const CLAUDE = [
  /^Claude( connected| not connected)?$/, /Connect Claude/, /Claude Code/, /^claude( |$)/, /install\.sh/, /\.claude\/skills/, /Waiting for Claude/, /(your|own) Claude/, /sign in with claude/i,
];

export function broken(id: string, m: Measure): string[] {
  const out: string[] = [];
  const limit = id === "home" || (id.startsWith("home-") && id !== "home-menu") ? HOME : REST;
  const allowed = MORE_WORDS[id]?.up ?? limit;
  if (m.words > allowed) out.push(`${m.words} words, ${allowed} at most`);
  if (m.mains.length > 1) out.push(`${m.mains.length} main actions: ${m.mains.join(", ")}`);
  for (const one of m.small) if (PICTURED[id] !== one.text) out.push(`${one.size} px: ${one.text}`);
  for (const one of m.contrast) out.push(`contrast ${one.ratio}: ${one.text}`);
  for (const text of m.claude) if (!CLAUDE.some((ok) => ok.test(text))) out.push(`says Claude: ${text}`);
  // Home is scrolled to the question about a video, and how far depends on the window: Cobble may be half off the top.
  if (id === "home-delete" ? m.mascots.length > 1 : NO_COBBLE.has(id) ? m.mascots.length > 0 : m.mascots.length !== 1) out.push(`${m.mascots.length} of Cobble`);
  for (const one of m.mascots) if (one.overlaps.length) out.push(`Cobble is on ${one.overlaps.join(", ")}`);
  for (const one of m.clipped) out.push(`${one.kind}: ${one.text}${one.with ? ` / ${one.with}` : ""}`);
  return out;
}
