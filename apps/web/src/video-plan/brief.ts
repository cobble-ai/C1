/**
 * The brief and the four stages inside Plan (prompt 18): Angle → Format & hook → Script → Shots. What the person
 * does on screen: tell what happened, pick or mix an angle, pick a format and hook, go back a stage, edit a brief
 * line, say "just write it". Each choice is saved on the plan (plan/setBrief, one undo step) and, with an agent
 * connected, goes to it as the person's next message.
 */
import type { MessageAttachment } from "../stores/plan-refs-store";
import { BRIEF_STAGES, nextBrief, stageOfField, type BriefField, type BriefLine, type BriefPatch, type BriefStage, type PlanBrief } from "@openreel/core";
import { pairingAgain, usePanel } from "../agent-bridge/agent-panel";
import { useProjectStore } from "../stores/project-store";
import { nameVideoFromStory } from "./journey-actions";
import { planAction, planState, runPlanActions } from "./plan-commands";
import { noteTheirWords } from "../services/buddy/their-words";
import { agentReady, isJustWriteText } from "./script-context";
import { useScriptUi, type BriefOffer, type FormatCard } from "./script-store";
import { sendWhenFree } from "./tiny-questions";

const projectId = () => useProjectStore.getState().project.id;
const person = (text: string): BriefLine => ({ text: text.trim().slice(0, 400), by: "person" });

/** The words that skip to the script, typed in the chat or tapped as a chip. */
export const JUST_WRITE_IT = "Just write it";
export const isJustWriteIt = isJustWriteText;

export function currentBrief(): PlanBrief | undefined {
  return planState()?.plan.brief;
}

/** Save a change to the brief (one undo step). */
export async function saveBrief(patch: BriefPatch, description = "Change the brief"): Promise<boolean> {
  const result = await runPlanActions(description, [planAction("plan/setBrief", { patch })]);
  return result.success;
}

/** What the brief would be after the change, without saving it. */
export function previewBrief(patch: BriefPatch): PlanBrief {
  return nextBrief(currentBrief(), patch, planState()?.plan.lines.length ?? 0);
}

const hasDraft = () => (planState()?.plan.lines.length ?? 0) > 0;

/** What the box adds to a message: files attached while planning (references) and the words for the agent about them. */
export interface SendExtras {
  context?: string;
  attachments?: MessageAttachment[];
}

/** The person told what happened (the start box or the mic). The brief starts at Angle with their words as the story. */
export async function tellStory(words: string, extras: SendExtras = {}): Promise<boolean> {
  const text = words.trim();
  if (!text) return false;
  if (!(agentReady() || pairingAgain()) || usePanel.getState().running()) return false;
  // "Just write it: <what happened>" skips the choices; the rest is still the story.
  const skip = isJustWriteIt(text);
  const story = skip ? text.replace(/^\s*(ok(ay)?[,.]?\s+)?(just|please just)\s+write\s+(it|the script)\b[\s:,.!-]*/i, "").trim() : text;
  // Saved first, so the agent's context already has the story and the stage.
  await saveBrief(story ? { story: person(story), stage: "angle" } : { stage: "angle" }, "Tell the story");
  if (story) await nameVideoFromStory(story);
  if (skip) useScriptUi.getState().setJustWrite(projectId(), true);
  return usePanel.getState().send(text, extras);
}

/** "I already have an idea": the idea is the angle, and the brief starts at Format & hook. */
export async function startWithIdea(words: string, extras: SendExtras = {}): Promise<boolean> {
  const text = words.trim();
  if (!text) return false;
  if (!(agentReady() || pairingAgain()) || usePanel.getState().running()) return false;
  await saveBrief({ angle: person(text) }, "Start with an idea");
  await nameVideoFromStory(text);
  const message = `I already have an idea: ${text}`;
  noteTheirWords(message);
  return usePanel.getState().send(message, extras);
}

/** "Just write it" (a chip, or the words typed): skip to the script; Claude fills the brief lines left as its picks. */
export async function justWriteIt(): Promise<boolean> {
  const id = projectId();
  useScriptUi.getState().setJustWrite(id, true);
  for (const offer of useScriptUi.getState().offers) if (offer.projectId === id && offer.picked === undefined) useScriptUi.getState().pickOffer(offer.id, "typed");
  if (!currentBrief()) await saveBrief({ stage: "angle" }, "Start the brief");
  if (!agentReady()) return false;
  sendWhenFree(JUST_WRITE_IT);
  return true;
}

/** True when the change needs "Rewrite the script for the new format?" first: a draft exists and a choice changes. */
export function needsRewriteAsk(field: BriefField, text: string): boolean {
  if (field !== "angle" && field !== "format") return false;
  const was = currentBrief()?.[field]?.text.trim();
  return hasDraft() && Boolean(was) && was !== text.trim();
}

/** Pick angle card `index`. With a draft already written, asks first whether to rewrite it. */
export async function pickAngle(offer: BriefOffer, index: number): Promise<void> {
  if (offer.kind !== "angles") return;
  const card = offer.cards[index];
  if (!card) return;
  useScriptUi.getState().pickOffer(offer.id, index);
  if (needsRewriteAsk("angle", card.title)) {
    useScriptUi.getState().setRewriteAsk({ projectId: offer.projectId, field: "angle", text: card.title });
    return;
  }
  await saveBrief({ angle: person(card.title) }, "Pick an angle");
  sendWhenFree(`Angle ${index + 1}: ${card.title}`);
}

/** "Mix them": the agent mixes the angles into one and saves it with set_brief. */
export function mixAngles(offer: BriefOffer): void {
  useScriptUi.getState().pickOffer(offer.id, "mix");
  sendWhenFree("Mix them");
}

/** Pick format card `index` with its hook as the person left it (edited in place or not). */
export async function pickFormat(offer: BriefOffer, index: number, hook: string): Promise<void> {
  if (offer.kind !== "formats") return;
  const card: FormatCard | undefined = offer.cards[index];
  const words = hook.trim();
  if (!card || !words) return;
  useScriptUi.getState().pickOffer(offer.id, index);
  const edited = words !== card.hook.trim();
  if (needsRewriteAsk("format", card.format)) {
    await saveBrief({ hook: person(words) }, "Pick a hook");
    useScriptUi.getState().setRewriteAsk({ projectId: offer.projectId, field: "format", text: card.format });
    return;
  }
  await saveBrief({ format: person(card.format), hook: person(words) }, "Pick a format and hook");
  sendWhenFree(`Format: ${card.format}. Hook${edited ? " (I changed it)" : ""}: “${words}”`);
}

/** "3 more hooks" on a format card. */
export function moreHooks(card: FormatCard): void {
  sendWhenFree(`3 more hooks for ${card.format}`);
}

/** The answer to "Rewrite the script for the new format?". */
export async function answerRewrite(rewrite: boolean): Promise<void> {
  const ask = useScriptUi.getState().rewriteAsk;
  if (!ask) return;
  useScriptUi.getState().setRewriteAsk(null);
  await saveBrief({ [ask.field]: person(ask.text) } as BriefPatch, ask.field === "angle" ? "Change the angle" : "Change the format");
  const brief = currentBrief();
  if (rewrite) sendWhenFree(`New ${ask.field}: ${ask.text}. Rewrite the script for it${brief?.hook ? `, starting from the hook “${brief.hook.text}”` : ""}. Keep any line I wrote unless I say yes.`);
  else if (agentReady()) sendWhenFree(`New ${ask.field}: ${ask.text}. Keep my lines as they are; don't rewrite the script.`);
}

/**
 * Edit one brief line by hand (in the dock). Angle and format under a draft ask first; the rest save straight away.
 * The agent hears about it the next time the person writes, through the screen's context.
 */
export async function editBriefLine(field: BriefField, text: string): Promise<void> {
  const words = text.trim();
  const was = currentBrief()?.[field];
  if (words === (was?.text ?? "")) return;
  if (!words) {
    await saveBrief({ [field]: null } as BriefPatch, "Clear a brief line");
    return;
  }
  if (needsRewriteAsk(field, words)) {
    useScriptUi.getState().setRewriteAsk({ projectId: projectId(), field: field as "angle" | "format", text: words });
    return;
  }
  await saveBrief({ [field]: person(words) } as BriefPatch, "Edit the brief");
}

/**
 * Go back to a done stage (the stage strip, or a brief line's label). Its last cards open again to pick from; when
 * there are none (the screen was reloaded) the agent is asked for new ones.
 */
export async function goToStage(stage: BriefStage): Promise<void> {
  const brief = currentBrief();
  if (!brief || brief.stage === stage) return;
  await saveBrief({ stage }, "Go back a stage");
  const id = projectId();
  if (stage === "angle" || stage === "format") {
    const kind = stage === "angle" ? "angles" : "formats";
    const open = useScriptUi.getState().reopenOffer(id, kind);
    if (open) requestAnimationFrame(() => document.querySelector(`[data-offer-id='${open.id}']`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
    else if (agentReady()) sendWhenFree(stage === "angle" ? "Show me the angles again." : "Show me formats and hooks again.");
  }
}

export const stageOfBriefField = stageOfField;
export const STAGES = BRIEF_STAGES;
