import type { Measure } from "./p28-measure";

/**
 * Prompt 28's limits, checked by the walk (P28_CHECK=1): words at rest, one main action, 13 px, AA contrast, "Claude"
 * only where it is really Claude, Cobble where the map says and once, nothing cut off or on top of something else.
 * A limit that is broken is here with its reason; anything else fails.
 */
const HOME = 40;
const REST = 60;
/** Screens that hold more words than the limit, and why (reference/p28-decisions.md, number 20). */
export const MORE_WORDS: Record<string, { up: number; why: string }> = {};

/** Cobble is not here: these only hold the person's settings, footage or files (docs/design DSK15). */
export const NO_COBBLE = new Set([
  "settings-fresh", "settings", "style-empty", "style", "editor-style", "plan-your-style", "editor-settings", "editor-about", "editor-shortcuts", "editor-find",
  "export", "export-below", "trials-new", "trials", "variations", "beside-last", "editor-inspiration", "check-plan-picker", "home-delete",
]);

/** The connection, the model, setup, and the one line that says whose Claude reads what. */
const CLAUDE = [
  /^Claude$/, /Connect Claude/, /Claude Code/, /^claude( |$)/, /install\.sh/, /\.claude\/skills/, /Waiting for Claude/, /(your|own) Claude/, /sign in with claude/i,
];

export function broken(id: string, m: Measure): string[] {
  const out: string[] = [];
  const limit = id === "home" || (id.startsWith("home-") && id !== "home-menu") ? HOME : REST;
  const allowed = MORE_WORDS[id]?.up ?? limit;
  if (m.words > allowed) out.push(`${m.words} words, ${allowed} at most`);
  if (m.mains.length > 1) out.push(`${m.mains.length} main actions: ${m.mains.join(", ")}`);
  for (const one of m.small) out.push(`${one.size} px: ${one.text}`);
  for (const one of m.contrast) out.push(`contrast ${one.ratio}: ${one.text}`);
  for (const text of m.claude) if (!CLAUDE.some((ok) => ok.test(text))) out.push(`says Claude: ${text}`);
  if (NO_COBBLE.has(id) ? m.mascots.length > 0 : m.mascots.length !== 1) out.push(`${m.mascots.length} of Cobble`);
  for (const one of m.mascots) if (one.overlaps.length) out.push(`Cobble is on ${one.overlaps.join(", ")}`);
  for (const one of m.clipped) out.push(`${one.kind}: ${one.text}${one.with ? ` / ${one.with}` : ""}`);
  return out;
}
