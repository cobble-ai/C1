/**
 * What the in-editor agent is told when the person is on the Script screen, and the requests the screen sends it.
 * The agent is the person's own (Claude Code or Codex through the companion); Cobble makes no model call itself and
 * the agent needs no instructions beyond these and the tool descriptions.
 */
import { styleChangeContext, useVideoStyle } from "../stores/video-style-store";
import { getBridgeSnapshot } from "../agent-bridge/client";
import { setPanelContext, usePanel } from "../agent-bridge/agent-panel";
import { currentScriptRules } from "./script-rules-store";
import { planState } from "./plan-commands";
import { briefAllowsLines, describeBrief, lineLabels, type PlanBrief, type PlanLine, type ScriptWarning } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { useScriptUi } from "./script-store";
import { linkContext, openLinksIn, plainLinkContext, takeLinksAsText } from "../services/instagram/install";
import { viewOfferContext } from "./canvas/canvas-store";
import { previewOfferContext } from "./preview-ui";
import { memorySummary, videosMade } from "../services/buddy/knows";
import { standingAsksContext, useStandingAsks } from "./standing-asks";

/**
 * Prompt 24: something asked for that has to wait for a later stage (storyboards before there is a script) is kept
 * with standing_asks and done when the plan gets there, without asking again.
 */
export const STANDING_RULE = "If their message asks for something that can only be done at a later stage (storyboards or a view before there are shots, a check or review of the cut before there is a cut: when cut), keep it with standing_asks add (when: the stage it needs) and say in a few words that you will do it then. Never ask whether they still want it.";

/** "Just write it", typed or tapped (also in brief.ts, which imports this file). */
export const isJustWriteText = (text: string): boolean => /^\s*(ok(ay)?[,.]?\s+)?(just|please just)\s+write\s+(it|the script)\b/i.test(text);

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

/** The rule about facts, kept word for word from prompt 17 (the real-agent proof counted against it). */
const NEVER_INVENT = "Never invent facts about the person: numbers, times, how long, why, feelings, what happened (who came, how it went, what they did). Every past-tense claim about them must come from their own words or answers; \"nobody came\", \"I spent months building\" and \"it never felt ready\" are inventions unless they said so, and so are timings they did not give (\"right after I launched\", \"overnight\") and feelings they did not say, now or about what comes next (\"I don't know if I'll hit it\", \"I'm scared\"). What they would do next and general advice are fine. Before plan_set, read each line once for this. When a line needs a fact you do not have, write a gap in the line, a few words in square brackets such as [how many?], list it in the line's gaps, and ask one tiny question with ask_tiny_question (a few words, 2 or 3 very short answers, lineId and gapId). Their answer fills the gap. Only ask when you need it, one at a time; if they skip, leave the gap. Every question goes through ask_tiny_question, never as chat text: a question typed in the chat has no answer buttons.";

const ORDER_RULE = "Don't write script lines until the person has picked an angle and a format and hook, unless they say just write it.";
const SOURCES_RULE = "Angles and formats come from the person's story and their own past videos and inspiration. Say where each format comes from. Never invent research.";
const CREATIVE_RULE = "Offering angles and formats is the creative part, so make them truly different. The person picks or mixes; you never decide for them.";
const JUST_WRITE = "They said just write it: choose the angle, format and hook still missing yourself, from their story only, and save them with set_brief, listing each one you chose in claudesPick (they show as Claude's pick). Then write the whole draft with plan_set and plan the shots, in this turn, without offering cards.";

const PREVIEW_RULE = "See it as a video: timeline_preview plays the plan as a video before filming (cards per line, captions); it is the plan. Use the radio edit's real timings over estimates (radio_edit; a guide, never the video's sound unless they choose Use this as voice-over). Pacing advice comes with the numbers it's based on (compare_pacing), and Match its pacing is proposals they accept one by one. Never copy an inspiration's words: take its structure only. Look with timeline_look.";

const VIEWS_RULE = "Views: when they ask to see the plan another way (a storyboard, a checklist, a timeline, captions on a phone, a comparison), make a view with canvas_create: a template when one fits (canvas_templates lists them), your own page when none does or when asked. A view shows the plan and changes it only through its API, never a copy. Look at it with canvas_look before you say it is done.";

/** Prompt 26: what is known about them, from what they said. The rules are the playbook's, word for word. */
const MEMORY_RULE = "What you know about them: only what they said, here or before (memory_read has every line). Never present a guess about the person as a fact. Save what the person tells you about their life, quietly, with Undo; sensitive things only when they ask: when a message says something about their life that a later video could use, or how they always want things, call remember with their exact words, and don't mention it.";

/** "Any ideas?", typed on the Plan screen. */
export const asksForIdeas = (text: string): boolean => /\b(any|got any|have any|some|give me|more|need|want)\s+(new\s+|video\s+|good\s+)*ideas?\b|\bwhat (should|can|could|do) i (make|film|post|talk about|record)\b|\bideas\?\s*$|\bmore like (that|this)( one)?\b/i.test(text);
const IDEAS_RULE = "They are asking for ideas. Call ideas first: the ones waiting on Home come with their sources, and they show as cards under your reply, so say one short line and stop. With none waiting, read memory_read and buddy_research (run false), then ideas with action add. “More like that” about an idea: add one in the same spirit that is not the same video, and say one short line. Every idea names its source. No source, no idea: ask a tiny question instead. Use structure from other creators, never their words. At most 3 ideas at a time; fewer is better.";

/** What to do now, from the brief's stage. */
function nextStep(brief: PlanBrief | undefined, lineCount: number, justWrite: boolean): string {
  if (!brief) return lineCount ? "There is no brief: work with the lines that are there (plan_read first)." : "There is no brief yet.";
  if (justWrite && !briefAllowsLines(brief)) return `Now: ${JUST_WRITE}`;
  switch (brief.stage) {
    case "angle":
      return "Now at Angle: if a fact you need for the angles is missing, ask one or two tiny questions first. Then call offer_angles with 3 angles built only from their story, truly different ways in. Make them different kinds of video, not variations of one: for example one about the work itself, played straight; one about the conflict or the people in it; one about the funny or surprising side. If two cards would end up as the same video (both a call-out that ends in the builds, say), replace one. Then stop. When they pick, mix (\"Mix them\") or type an angle (\"2 but funny\"), save it with set_brief angle (their choice, in a short line), then go on to formats in the same turn. Write no script lines.";
    case "format":
      return "Now at Format & hook: for the chosen angle, call read_past_videos and list_inspiration if you have not, then offer_formats with 2 or 3 formats, each with one hook in their words, a rough length and an honest source (one of their past videos by its exact name, an inspiration item by its exact name, or common). When they made a video before, one card is the format of their last video, its source that video. Stop and wait. If they ask for more hooks, offer_formats again with the same format and new hooks. If they type a format or hook, save it with set_brief. Write no script lines.";
    case "script":
      return lineCount
        ? "Now at Script: the draft is written. Work on the lines they ask about; when the words are right, plan the shots (plan_set_layout for each line, then set_brief stage shots)."
        : `Now at Script: angle, format and hook are chosen. Write the whole draft with plan_set: the chosen hook word for word as the hook line, following the angle and the format, 5 to 7 lines, gaps for facts you do not have. Then plan the shots: plan_set_layout for every line with a shot note that fits the format (for a time-lapse: "screen time-lapse of the fix, 20 s → 4 s"), then set_brief stage shots, then script_check.`;
    case "shots":
      return "Now at Shots: every line has its shot; change one when they ask. Fill gaps with tiny questions.";
  }
}

/** The text put ahead of the person's message in a chat on the Script screen. */
export function scriptContext(firstMessage: boolean, prompt = ""): string {
  const state = planState();
  const lineCount = state?.plan.lines.length ?? 0;
  const brief = state?.plan.brief;
  const projectId = useProjectStore.getState().project.id;
  const justWrite = Boolean(useScriptUi.getState().justWrite[projectId]) || isJustWriteText(prompt);
  const where = [describeBrief(brief), nextStep(brief, lineCount, justWrite)].join("\n");
  if (!firstMessage) {
    return [
      `Script screen. ${ORDER_RULE} ${CREATIVE_RULE} ${SOURCES_RULE} Read the plan with plan_read before you change it. ${NEVER_INVENT} Never change a line with editedByPerson true without asking (script_offer_choices Yes or No, then confirmOverwrite). Write lines with the plan tools, never as chat text.`,
      where,
    ].join("\n");
  }
  return [
    "You are helping the person make a video on Cobble's Script screen, the way a creator does: first the angle, then the format and hook, then the script, then the shots. The script is the video plan: one line per spoken line, each with a shot (a layout). A brief sits above it with one line each for Story, Angle, Format and Hook. They see every change you make right away, so use the tools and never paste a script into the chat for them to copy.",
    "",
    brief || lineCount
      ? "Start with plan_read to see the brief and the lines."
      : `Nothing is written yet. If their message does not say what happened or what the video is about, ask in plain text: "${SCRIPT_OPENING_QUESTION}"`,
    "How to work:",
    "1. Read read_profile first (what they make, how often they post; never read it back to them). Then read_past_videos and list_inspiration: what they made before and what they saved. Also read_style and read_trial_results when they help.",
    `2. ${ORDER_RULE}`,
    `3. ${CREATIVE_RULE} Angles: offer_angles with 3 cards, one line each and a few words on why, built only from their story. Formats: offer_formats with 2 or 3 cards for the chosen angle (time-lapse build-along, storytime, demo or call-out, rant to camera, before and after, …), each with one example hook in their words and a rough length.`,
    `4. ${SOURCES_RULE} A format card names one of their past videos or inspiration items only when it really is like that one; otherwise its source is common. With no past videos and no inspiration, every card is common.`,
    `5. ${NEVER_INVENT}`,
    "6. Big choices are for craft only: never offer a choice about what the person thinks, feels or did. After a question or cards, stop and wait: the answer comes back as their next message.",
    "7. Write in their words: wherever they typed or said something, keep their phrasing and only tighten it.",
    "8. A line with editedByPerson true is theirs: never change or remove it unprompted. Ask in the chat (\"Line 2 is yours. Replace it with ...?\" with Yes and No), and pass confirmOverwrite only after they say yes.",
    `9. Their script rules: ${rulesSentence()}. Run script_check when you finish a draft and fix what it finds.`,
    "Reply in one or two short sentences. Say what you did, not the lines or the cards again.",
    "",
    where,
  ].join("\n");
}

/** Make the Script screen's context part of every request in the chat. "Just write it" typed in the chat counts. Returns the cleanup. */
export function installScriptContext(): () => void {
  // The summary below is made from what was read last; the videos are read now, before the first message.
  void videosMade().catch(() => undefined);
  return setPanelContext((first, prompt) => {
    if (isJustWriteText(prompt)) useScriptUi.getState().setJustWrite(useProjectStore.getState().project.id, true);
    const plain = takeLinksAsText();
    const links = plain ? plainLinkContext(prompt) : linkContext(prompt);
    if (links && !plain) openLinksIn(prompt);
    const projectId = useProjectStore.getState().project.id;
    const style = styleChangeContext(projectId);
    if (style) useVideoStyle.getState().told(projectId);
    const stage = planState()?.plan.brief?.stage;
    // A standing ask ("storyboards in a view") is done when it is due, so the once-only view offer never asks again.
    const asked = (useStandingAsks.getState().byProject[projectId] ?? []).length > 0;
    const offerVideo = asked ? "" : previewOfferContext(projectId, stage);
    const hasCut = useProjectStore.getState().project.timeline.tracks.some((track) => track.clips.length > 0);
    const views = asked || offerVideo ? "" : viewOfferContext(projectId, stage);
    return [scriptContext(first, prompt), links, style, VIEWS_RULE, PREVIEW_RULE, MEMORY_RULE, memorySummary(), asksForIdeas(prompt) ? IDEAS_RULE : "", offerVideo, STANDING_RULE, standingAsksContext(projectId, stage, hasCut), views].filter(Boolean).join("\n");
  });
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
