/**
 * What the in-editor agent is told when the person is on the Script screen, and the requests the screen sends it.
 * The agent is the person's own (Claude Code or Codex through the companion); Cobble makes no model call itself and
 * the agent needs no instructions beyond these and the tool descriptions.
 */
import { getBridgeSnapshot } from "../agent-bridge/client";
import { setPanelContext, usePanel } from "../agent-bridge/agent-panel";
import { currentScriptRules } from "./script-rules-store";
import { planState } from "./plan-commands";
import { lineLabels, type PlanLine, type ScriptWarning } from "@openreel/core";

export const SCRIPT_OPENING_QUESTION = "What's this video about? One sentence is enough.";

/** True when the person's agent is paired and can run a request now. */
export function agentReady(): boolean {
  return getBridgeSnapshot().status === "paired" && usePanel.getState().cli?.state === "ready";
}

function rulesSentence(): string {
  const { rules } = currentScriptRules();
  const parts: string[] = [];
  if (rules.connector.on) parts.push('no line starts with "and then", "and", "also" or "plus" (move on with "but" or "therefore")');
  if (rules.hookWords.on) parts.push(`the hook is at most ${rules.hookWords.limit} words`);
  if (rules.numbers.on) parts.push(`at most ${rules.numbers.limit} spoken numbers in the whole script`);
  if (rules.length.on) parts.push(`under ${rules.length.limit} seconds`);
  if (rules.lineWords.on) parts.push(`no line over ${rules.lineWords.limit} words`);
  return parts.length ? parts.join("; ") : "none are on";
}

/** The text put ahead of the person's first message in a chat on the Script screen. */
export function scriptContext(firstMessage: boolean): string {
  const empty = !planState()?.plan.lines.length;
  if (!firstMessage) {
    return "Script screen: read the plan with plan_read before you change it. Never change a line with editedByPerson true without asking (script_offer_choices Yes or No, then confirmOverwrite). Ask at most 3 questions in all before you write lines; write them with the plan tools, never as chat text.";
  }
  return [
    "You are helping the person write their video script before they film, on Cobble's Script screen. The script is the video plan: one line per spoken line, each with a shot (a layout). They see every change you make in the script right away, so write lines with the plan tools and never paste the script into the chat for them to copy.",
    "",
    empty
      ? `The script is empty. If their message does not already say what the video is about, ask in plain text: "${SCRIPT_OPENING_QUESTION}"`
      : "The script already has lines: start with plan_read and work with what is there.",
    "How to work:",
    "1. Use what a plain chat does not have: read_profile (what they make and how often they post), read_style (their style and what trial reels taught), read_past_videos (their earlier videos: hooks, lengths, results), list_inspiration (reels they keep) and read_trial_results. If the results show one kind of hook beats another (question over bold claim, say), offer that kind first and say why in one line.",
    "2. Ask only what you cannot work out, with script_offer_choices (2 to 4 buttons; the person can also type): the hook (offer 3 options), the main points, the ending. At most 3 questions in all before you start writing. After a question, stop and wait: the tap comes back as their next message.",
    "3. As they answer, write lines with plan_set (first draft) or plan_insert_line and plan_edit_line. Aim for 5 to 7 lines: a hook, the points, an end. Give each line a layout and a shot note where the shot matters (screen recordings and B-roll); face-close otherwise.",
    "4. Write in their words: wherever they typed or said something, keep their phrasing and only tighten it.",
    "5. A line with editedByPerson true is theirs: never change or remove it unprompted. Ask in the chat (\"Line 2 is yours. Replace it with ...?\" with Yes and No), and pass confirmOverwrite only after they say yes.",
    `6. Their script rules: ${rulesSentence()}. Run script_check when you finish a draft and fix what it finds.`,
    "Reply in one or two short sentences. Say what you wrote, not the lines again.",
  ].join("\n");
}

/** Make the Script screen's context part of every request in the chat. Returns the cleanup. */
export function installScriptContext(): () => void {
  return setPanelContext(scriptContext);
}

const labelOf = (lines: readonly PlanLine[], lineId: string) => lineLabels(lines)[lines.findIndex((l) => l.id === lineId)] ?? "";

/**
 * "Fix" on a warning: ask the agent for one rewrite of that one line, shown as the inline suggestion. False when no
 * agent can run it now.
 */
export function askAgentToFix(line: PlanLine, warning: ScriptWarning): boolean {
  if (!agentReady() || usePanel.getState().running()) return false;
  const label = labelOf(planState()?.plan.lines ?? [line], line.id);
  const prompt = `Fix ${label === "Hook" || label === "End" ? `the ${label.toLowerCase()}` : `line ${label}`}: ${warning.message} Offer one rewrite of just that line with script_suggest_line (lineId ${line.id}). Keep its meaning and the person's words as far as you can.`;
  return usePanel.getState().send(prompt);
}

/** An inline suggestion for a line the person paused on. False when it was not asked for. */
export function askAgentForSuggestion(line: PlanLine, why: string): boolean {
  if (!agentReady() || usePanel.getState().running()) return false;
  const label = labelOf(planState()?.plan.lines ?? [line], line.id);
  return usePanel.getState().send(`Offer one tighter rewrite of ${label === "Hook" || label === "End" ? `the ${label.toLowerCase()}` : `line ${label}`} with script_suggest_line (lineId ${line.id}). ${why} Keep its meaning; do nothing if it is already fine.`);
}

/**
 * "Tidy with my agent" (the paste box in New video calls this): hand the pasted text to the person's agent in the
 * editor's chat, to be turned into the plan with plan_set. The agent keeps their words and fills in what the parser
 * was unsure of. Returns false when no agent is connected or one is busy; the caller then keeps the parsed plan.
 */
export function askAgentToTidy(text: string): boolean {
  const pasted = text.trim();
  if (!pasted || !agentReady() || usePanel.getState().running()) return false;
  const prompt = [
    "Tidy this pasted script into the video plan. Read the plan first with plan_read. Then call plan_set once, with every spoken line in order: the person's words exactly as written (fix only obvious typos), the hook first and the end line last, and a layout for each line (face-close unless the text says otherwise; a screen recording or B-roll line gets its shot note). Keep the id of any existing line whose words you keep. Do not add lines they did not write and do not drop any. Do not replace lines with editedByPerson true unless the text clearly replaces them; if in doubt, ask. Then say in one line what you found and what you were unsure of.",
    "",
    "The pasted text:",
    "---",
    pasted.slice(0, 20_000),
    "---",
  ].join("\n");
  return usePanel.getState().send(prompt);
}
