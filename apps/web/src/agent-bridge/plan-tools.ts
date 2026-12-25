/**
 * The video plan's tools for the agent, and scripting before filming: read the plan, set it, edit, add, remove and
 * reorder lines, set a shot, put a question in the chat, offer one inline suggestion, run the script rules, and read
 * the person's past videos. Every change goes through plan/* actions (one undo step with the person's own undo) and
 * is checked by reading the plan again: the reply says Done only when it matches.
 *
 * A line the person wrote (editedByPerson) is never replaced or removed without confirmOverwrite, which the agent
 * passes only after the person said yes in the chat.
 */
import {
  briefAllowsLines,
  describeBrief,
  checkScript,
  emptyVideoPlan,
  estimateLength,
  isLayoutId,
  lengthWords,
  lineLabels,
  makePlanLine,
  newPlanId,
  openGaps,
  overwriteConflicts,
  overwriteQuestion,
  rateSource,
  structureProblem,
  validateVideoPlan,
  type BriefPatch,
  type PlanBrief,
  type PlanGap,
  type PlanLine,
  type PlanRole,
  type ProjectVideoPlan,
  type VideoPlan,
} from "@openreel/core";
import { autoSaveManager } from "../services/auto-save";
import { listProjects } from "../services/projects";
import { useProjectStore } from "../stores/project-store";
import { useTrialStore, verdictsOf } from "../stores/trial-store";
import { planAction, planState, runPlanActions } from "../video-plan/plan-commands";
import { currentScriptRules } from "../video-plan/script-rules-store";
import { isTypingIn, useScriptUi, type AngleCard, type FormatCard, type FormatReel } from "../video-plan/script-store";
import { findInspiration, useInspirationStore, type InspirationItem } from "../stores/inspiration-store";
import { currentSpeakingRate } from "../video-plan/speaking-rate-store";
import { isStage, useStandingAsks } from "../video-plan/standing-asks";
import type { AgentResult } from "./session";
import { usePanel } from "./agent-panel";

export const PLAN_TOOLS = new Set([
  "plan_read", "plan_set", "plan_edit_line", "plan_insert_line", "plan_remove_line", "plan_reorder", "plan_set_layout",
  "ask_tiny_question", "script_offer_choices", "script_suggest_line", "script_check", "read_past_videos",
  "set_brief", "offer_angles", "offer_formats", "standing_asks",
]);

/** The plan tools that change the plan (the others only read or show). */
export const PLAN_EDIT_TOOLS = new Set(["plan_set", "plan_edit_line", "plan_insert_line", "plan_remove_line", "plan_reorder", "plan_set_layout", "set_brief"]);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const fail = (text: string): AgentResult => ({ text, isError: true });
const projectId = () => useProjectStore.getState().project.id;
/** The run that is asking, so its question or cards show inside that reply in the chat (prompt 24). */
const runOf = (): { runId?: string } => {
  const id = usePanel.getState().running()?.id;
  return id ? { runId: id } : {};
};
const roleOf = (value: unknown): PlanRole | undefined => (value === "hook" || value === "line" || value === "end" ? value : undefined);

const quote = (text: string) => `“${text.length > 80 ? `${text.slice(0, 77).trimEnd()}…` : text}”`;

function describeLine(line: PlanLine, label: string): string {
  const bits = [`${label} [${line.id}] ${line.layout}${line.layoutSuggested ? " (suggested)" : ""}`];
  bits.push(line.text ? quote(line.text) : "(no words)");
  if (line.shotNote) bits.push(`shot: ${line.shotNote}`);
  const open = openGaps(line);
  if (open.length) bits.push(`open gaps: ${open.map((g) => `[${g.label}] (id ${g.id}${g.question !== g.label ? `, asks “${g.question}”` : ""})`).join(", ")}`);
  if (line.editedByPerson) bits.push("YOURS-TO-ASK: the person wrote this (editedByPerson true)");
  return bits.join(" | ");
}

/** The plan in plain lines. */
export function describePlan(state: ProjectVideoPlan | undefined): string {
  if (!state || !state.plan.lines.length) {
    return state?.plan.brief ? `${describeBrief(state.plan.brief)}\nNo script lines yet.` : "This project has no plan yet (no lines). Write one with plan_set.";
  }
  const { plan } = state;
  const labels = lineLabels(plan.lines);
  const out = plan.brief ? [describeBrief(plan.brief), ""] : [];
  out.push(`Plan ${plan.id}, source ${plan.source}, ${plan.lines.length} line${plan.lines.length === 1 ? "" : "s"}:`);
  plan.lines.forEach((line, i) => out.push(describeLine(line, labels[i])));
  if (state.matches.length) {
    out.push("", "Clip matches:");
    for (const m of state.matches) {
      const index = plan.lines.findIndex((l) => l.id === m.lineId);
      out.push(`${index >= 0 ? labels[index] : m.lineId}: ${m.status}${m.speech ? ` (${m.speech.mediaId} ${m.speech.sourceIn.toFixed(1)}-${m.speech.sourceOut.toFixed(1)}s)` : ""}`);
    }
  } else out.push("", "No clips are matched to the lines yet.");
  const open = state.decisions.filter((d) => !d.answer);
  out.push(open.length ? `Open decisions: ${open.map((d) => d.question).join(" / ")}` : "No open decisions.");
  return out.join("\n");
}

const lineCount = (state: ProjectVideoPlan | undefined) => state?.plan.lines.length ?? 0;

function ownedQuestions(conflicts: ReturnType<typeof overwriteConflicts>): string {
  return conflicts.map((c) => `${overwriteQuestion(c)} Ask: "${c.label === "Hook" || c.label === "End" ? `The ${c.label.toLowerCase()}` : `Line ${c.label}`} is yours. Replace it with …?" with Yes and No (script_offer_choices).`).join(" ");
}

/**
 * Script lines wait for the choices (prompt 18): with a brief on the plan, lines are refused until angle, format and
 * hook are chosen. "Just write it" does not lift this by itself: the agent saves its picks with set_brief first.
 */
function linesNotYet(state: ProjectVideoPlan | undefined): AgentResult | null {
  const brief = state?.plan.brief;
  if (briefAllowsLines(brief)) return null;
  const missing = [!brief?.angle && "an angle", (!brief?.format || !brief?.hook) && "a format and hook"].filter(Boolean).join(" and ");
  const justWrite = Boolean(useScriptUi.getState().justWrite[projectId()]);
  return fail(justWrite
    ? `Not done. The person said just write it, but the brief has no ${missing} yet. Choose ${missing === "an angle" ? "it" : "them"} from their story and save with set_brief, listing what you chose in claudesPick; then call this again.`
    : `Not done. No script lines yet: the person has not picked ${missing}. ${!brief?.angle ? "Offer angles with offer_angles" : "Offer formats and hooks with offer_formats"} and wait for their pick, unless they say just write it.`);
}

/** The brief's stage moves to Script when the first lines land, and to Shots when a shot is planned after that. */
function stageAction(state: ProjectVideoPlan | undefined, to: "script" | "shots"): ReturnType<typeof planAction>[] {
  const brief = state?.plan.brief;
  if (!brief) return [];
  const order = ["angle", "format", "script", "shots"];
  if (to === "shots" && brief.stage !== "script") return [];
  if (order.indexOf(brief.stage) >= order.indexOf(to)) return [];
  return [planAction("plan/setBrief", { patch: { stage: to } })];
}

/** Run the actions as one undo step, check the plan afterwards, and undo what was done when the check fails. */
async function change(description: string, actions: ReturnType<typeof planAction>[], check: (after: ProjectVideoPlan | undefined) => string | null, done: (after: ProjectVideoPlan) => string): Promise<AgentResult> {
  const before = planState();
  const result = await runPlanActions(description, actions);
  if (!result.success) {
    if (planState() !== before) await useProjectStore.getState().undo();
    return fail(`Not done. ${result.error?.message ?? "The plan was not changed."}`);
  }
  const after = planState();
  const problem = check(after);
  if (problem || !after) {
    if (planState() !== before) await useProjectStore.getState().undo();
    return fail(`Not done. ${problem ?? "The plan did not change."} It was rolled back.`);
  }
  return { text: `Done. ${done(after)}` };
}

const findLine = (state: ProjectVideoPlan | undefined, lineId: unknown) => (typeof lineId === "string" ? state?.plan.lines.find((l) => l.id === lineId) : undefined);
const noPlanOrLine = (state: ProjectVideoPlan | undefined, lineId: unknown): AgentResult =>
  fail(`Not done. ${state ? `There is no line ${String(lineId)}. Call plan_read for the ids.` : "This project has no plan yet. Write one with plan_set."}`);

/** The gaps an agent passed for a line, with ids; only those whose label is in the line's words. */
function gapsFromInput(raw: unknown, text: string, lineId: string): PlanGap[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PlanGap[] = [];
  raw.forEach((item, index) => {
    if (!isRecord(item)) return;
    const label = (str(item.label) ?? "").trim().replace(/^\[|\]$/g, "");
    if (!label || !text.includes(`[${label}]`)) return;
    const options = Array.isArray(item.options) ? item.options.map((o) => (typeof o === "string" ? o.trim() : "")).filter(Boolean).slice(0, 3) : [];
    const question = (str(item.question) ?? "").trim();
    out.push({ id: `${lineId}-gap-${index + 1}`, label, ...(question ? { question } : {}), ...(options.length >= 2 ? { options } : {}) });
  });
  return out.length ? out : undefined;
}

function linesFromInput(raw: unknown, existing: readonly PlanLine[]): { lines: PlanLine[] } | { problem: string } {
  if (!Array.isArray(raw) || !raw.length) return { problem: "Pass lines: a list with at least one line." };
  const byId = new Map(existing.map((l) => [l.id, l]));
  const seen = new Set<string>();
  const lines: PlanLine[] = [];
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item)) return { problem: `Line ${index + 1} must be an object with text.` };
    const id = str(item.id);
    const old = id ? byId.get(id) : undefined;
    if (id && !old) return { problem: `Line ${index + 1} names the id ${id}, which is not in the plan. Leave id out for a new line.` };
    if (id && seen.has(id)) return { problem: `Line ${index + 1} repeats the id ${id}.` };
    if (id) seen.add(id);
    const layout = item.layout ?? old?.layout ?? "face-close";
    if (!isLayoutId(layout)) return { problem: `Line ${index + 1}: the layout is not one of the layouts.` };
    const note = item.shotNote === undefined ? old?.shotNote : str(item.shotNote)?.trim();
    const lineText = str(item.text) ?? old?.text ?? "";
    const lineId = old?.id ?? newPlanId("line");
    lines.push(makePlanLine({
      id: lineId,
      role: roleOf(item.role) ?? old?.role ?? "line",
      text: lineText,
      gaps: item.gaps === undefined && old && old.text === lineText ? old.gaps : gapsFromInput(item.gaps, lineText, lineId),
      layout,
      shotNote: note || undefined,
      // The person's claim on a line stays with it, even when they agreed to a new wording.
      editedByPerson: old?.editedByPerson ?? false,
      layoutSuggested: item.layout === undefined && old ? old.layoutSuggested : item.layout === undefined && !old ? true : undefined,
    }));
  }
  return { lines };
}

const plainWords = (text: string) => text.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The script starts with these words, whether as one line or split over the first few. */
const opensWith = (lines: readonly string[], hook: string) => plainWords(lines.join(" ")).startsWith(plainWords(hook));

async function planSet(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  const notYet = linesNotYet(state);
  if (notYet) return notYet;
  const existing = state?.plan.lines ?? [];
  const built = linesFromInput(input.lines, existing);
  if ("problem" in built) return fail(`Not done. ${built.problem}`);
  const shape = structureProblem(built.lines);
  if (shape) return fail(`Not done. ${shape} Put the hook first and the end line last.`);
  // Prompt 29: the hook the person picked was shortened to fit the word limit, and came out as broken English.
  const picked = state?.plan.brief?.hook;
  if (!existing.length && picked?.by === "person" && !opensWith(built.lines.map((line) => line.text), picked.text)) {
    return fail(`Not done. They picked the hook “${picked.text}”. Start the script with it word for word, even when it is over the word limit; suggest a shorter one after, if you have one.`);
  }
  const conflicts = overwriteConflicts(existing, built.lines);
  if (conflicts.length && input.confirmOverwrite !== true) {
    return fail(`Not done. This would replace or remove ${conflicts.length === 1 ? "a line" : `${conflicts.length} lines`} the person wrote, so nothing was changed. ${ownedQuestions(conflicts)} If they say yes, call plan_set again with confirmOverwrite true; to keep a line, pass its id with its words unchanged.`);
  }
  const plan: VideoPlan = {
    ...(state ? state.plan : emptyVideoPlan("agent")),
    lines: built.lines,
    source: existing.length ? state!.plan.source : input.source === "written" ? "written" : "agent",
  };
  const problems = validateVideoPlan(plan);
  if (problems.length) return fail(`Not done. ${problems.join(" ")}`);
  const expected = built.lines.map((l) => [l.id, l.text, l.role, l.layout]);
  return change("Write the script", [planAction("plan/set", { plan }), ...stageAction(state, "script")], (after) =>
    JSON.stringify(after?.plan.lines.map((l) => [l.id, l.text, l.role, l.layout])) === JSON.stringify(expected) ? null : "The plan in the editor does not match the lines you sent.",
  (after) => {
    useScriptUi.getState().resetAsked(projectId());
    return `The plan now has ${after.plan.lines.length} line${after.plan.lines.length === 1 ? "" : "s"}${conflicts.length ? ` (${conflicts.length} of the person's lines replaced, as they agreed)` : ""}. The lines are in the person's script now.`;
  });
}

async function planEditLine(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  const line = findLine(state, input.lineId);
  if (!state || !line) return noPlanOrLine(state, input.lineId);
  const patch: Record<string, unknown> = {};
  const text = str(input.text);
  if (text !== undefined && text.trim() !== line.text.trim()) {
    if (line.editedByPerson && input.confirmOverwrite !== true) {
      const label = lineLabels(state.plan.lines)[state.plan.lines.indexOf(line)];
      return fail(`Not done. ${overwriteQuestion({ lineId: line.id, label, text: line.text })} Nothing was changed. ${ownedQuestions([{ lineId: line.id, label, text: line.text }])} If they say yes, call plan_edit_line again with confirmOverwrite true.`);
    }
    patch.text = text;
  }
  const role = roleOf(input.role);
  if (role && role !== line.role) patch.role = role;
  if (input.layout !== undefined) {
    if (!isLayoutId(input.layout)) return fail("Not done. The layout is not one of the layouts.");
    patch.layout = input.layout;
    patch.layoutSuggested = false;
  }
  if (input.shotNote !== undefined) patch.shotNote = (str(input.shotNote) ?? "").trim();
  if (input.gaps !== undefined || patch.text !== undefined) {
    const words = (patch.text as string | undefined) ?? line.text;
    const kept = (line.gaps ?? []).filter((g) => words.includes(`[${g.label}]`));
    const given = input.gaps !== undefined ? gapsFromInput(input.gaps, words, line.id) ?? [] : kept;
    if (JSON.stringify(given) !== JSON.stringify(line.gaps ?? [])) patch.gaps = given.length ? given : undefined;
  }
  if (!Object.keys(patch).length) return fail("Not done. Nothing to change: pass text, role, layout, shotNote or gaps that differs from the line.");
  if (patch.role) {
    const shape = structureProblem(state.plan.lines.map((l) => ({ role: l.id === line.id ? (patch.role as PlanRole) : l.role })));
    if (shape) return fail(`Not done. ${shape}`);
  }
  return change("Change a line", [planAction("plan/updateLine", { lineId: line.id, patch })], (after) => {
    const now = findLine(after, line.id);
    if (!now) return "The line is gone.";
    for (const [k, v] of Object.entries(patch)) {
      if (k === "gaps" ? JSON.stringify(now.gaps ?? []) !== JSON.stringify(v ?? []) : k === "shotNote" ? (now.shotNote ?? "") !== v : k === "layoutSuggested" ? Boolean(now.layoutSuggested) !== v : (now as unknown as Record<string, unknown>)[k] !== v) return `The line's ${k} did not change.`;
    }
    return null;
  }, (after) => `Changed ${Object.keys(patch).filter((k) => k !== "layoutSuggested").join(", ")} of ${lineLabels(after.plan.lines)[after.plan.lines.findIndex((l) => l.id === line.id)]}.`);
}

async function planInsert(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  const notYet = linesNotYet(state);
  if (notYet) return notYet;
  const existing = state?.plan.lines ?? [];
  let index = existing.length;
  if (input.atStart === true) index = 0;
  else if (str(input.afterLineId)) {
    const at = existing.findIndex((l) => l.id === input.afterLineId);
    if (at < 0) return noPlanOrLine(state, input.afterLineId);
    index = at + 1;
  }
  const layout = input.layout ?? "face-close";
  if (!isLayoutId(layout)) return fail("Not done. The layout is not one of the layouts.");
  const insertText = str(input.text) ?? "";
  const insertId = newPlanId("line");
  const line = makePlanLine({ id: insertId, role: roleOf(input.role) ?? "line", text: insertText, layout, shotNote: str(input.shotNote)?.trim() || undefined, layoutSuggested: input.layout === undefined ? true : undefined, gaps: gapsFromInput(input.gaps, insertText, insertId) });
  const lines = [...existing];
  lines.splice(index, 0, line);
  const shape = structureProblem(lines);
  if (shape) return fail(`Not done. ${shape}`);
  const actions = [];
  if (!state) actions.push(planAction("plan/set", { plan: { ...emptyVideoPlan("agent"), lines: [line] } }));
  else actions.push(planAction("plan/insertLine", { index, line }));
  actions.push(...stageAction(state, "script"));
  return change("Add a line", actions, (after) => (after?.plan.lines[index]?.id === line.id && after.plan.lines[index].text === line.text ? null : "The line is not where it should be."), (after) => {
    useScriptUi.getState().resetAsked(projectId());
    return `Added ${lineLabels(after.plan.lines)[index]} [${line.id}]. The plan has ${after.plan.lines.length} lines.`;
  });
}

async function planRemove(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  const line = findLine(state, input.lineId);
  if (!state || !line) return noPlanOrLine(state, input.lineId);
  if (line.editedByPerson && input.confirmOverwrite !== true) {
    const label = lineLabels(state.plan.lines)[state.plan.lines.indexOf(line)];
    return fail(`Not done. ${overwriteQuestion({ lineId: line.id, label, text: line.text })} Nothing was removed. Ask the person; if they say yes, call plan_remove_line again with confirmOverwrite true.`);
  }
  const before = state.plan.lines.length;
  return change("Remove a line", [planAction("plan/removeLine", { lineId: line.id })], (after) => (after && after.plan.lines.length === before - 1 && !findLine(after, line.id) ? null : "The line is still there."), (after) => `Removed the line. The plan has ${after.plan.lines.length} lines.`);
}

async function planReorder(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  if (!state) return noPlanOrLine(state, undefined);
  const ids = Array.isArray(input.lineIds) ? input.lineIds.filter((id): id is string => typeof id === "string") : [];
  const byId = new Map(state.plan.lines.map((l) => [l.id, l]));
  if (ids.length !== state.plan.lines.length || new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id))) {
    return fail(`Not done. lineIds must name every one of the ${state.plan.lines.length} lines once. Call plan_read for the ids.`);
  }
  const shape = structureProblem(ids.map((id) => byId.get(id)!));
  if (shape) return fail(`Not done. ${shape} Change the role with plan_edit_line first, or keep the hook first and the end last.`);
  if (ids.every((id, i) => id === state.plan.lines[i].id)) return fail("Not done. That is the order the lines are already in.");
  return change("Reorder the lines", [planAction("plan/reorder", { lineIds: ids })], (after) => (after && after.plan.lines.every((l, i) => l.id === ids[i]) ? null : "The order did not change."), () => "The lines are in the new order. The video follows it.");
}

async function planSetLayout(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  const line = findLine(state, input.lineId);
  if (!state || !line) return noPlanOrLine(state, input.lineId);
  if (!isLayoutId(input.layout)) return fail("Not done. The layout is not one of the layouts.");
  const params: Record<string, unknown> = { lineId: line.id, layout: input.layout };
  if (input.shotNote !== undefined) params.shotNote = str(input.shotNote) ?? "";
  return change("Set a shot", [planAction("plan/setLayout", params), ...stageAction(state, "shots")], (after) => {
    const now = findLine(after, line.id);
    if (!now || now.layout !== input.layout) return "The layout did not change.";
    if (typeof params.shotNote === "string" && (now.shotNote ?? "") !== (params.shotNote as string).trim()) return "The shot note did not change.";
    return null;
  }, (after) => `${lineLabels(after.plan.lines)[after.plan.lines.findIndex((l) => l.id === line.id)]} is now ${input.layout}.`);
}

/** "I'll type it" and "Skip" are always under the question, so an answer that says the same is not shown twice. */
const OWN_ANSWER = /^(?:(?:i['’]?ll|let me)\s+)?(?:type|write|say)(?:\s+(?:it|them|my own))?(?:\s+(?:myself|out))?$|^skip(?:\s+(?:it|this|for now))?$/i;

/** One tiny question about the person, pinned above the chat's input box (or in the margin in Doc view). */
function askTinyQuestion(input: Record<string, unknown>): AgentResult {
  const question = (str(input.question) ?? "").trim();
  const given = (Array.isArray(input.options) ? input.options : []).map((o) => (typeof o === "string" ? o.trim() : "")).filter(Boolean);
  const options = given.filter((option) => !OWN_ANSWER.test(option));
  if (!question) return fail("Not done. Pass the question.");
  const words = question.split(/\s+/).length;
  if (words > 10) return fail(`Not done. The question is ${words} words. A tiny question is a few words, at most 10.`);
  if (given.length < 2 || given.length > 3) return fail("Not done. Pass 2 or 3 short answers.");
  const long = options.find((o) => o.split(/\s+/).length > 5);
  if (long) return fail(`Not done. “${long}” is long for an answer chip. Keep each to a few words.`);
  const id = projectId();
  const ui = useScriptUi.getState();
  if (ui.question && !ui.question.local && ui.question.projectId === id && ui.question.answered === undefined) {
    return fail("Not done. A question is already waiting for the person. Ask one at a time: stop now and wait for their answer.");
  }
  const state = planState();
  if ((ui.asked[id] ?? 0) >= 3 && lineCount(state) === 0) {
    const brief = state?.plan.brief;
    if (brief && !briefAllowsLines(brief)) return fail(`Not done. You have asked 3 questions already. Go on with what you know: ${!brief.angle ? "offer angles with offer_angles" : "offer formats and hooks with offer_formats"}.`);
    return fail("Not done. You have asked 3 questions already. Write the first draft now with plan_set, leaving a gap such as [how many?] for anything you still do not know.");
  }
  let lineId: string | undefined;
  let gapId: string | undefined;
  if (input.lineId !== undefined) {
    const line = findLine(state, input.lineId);
    if (!line) return noPlanOrLine(state, input.lineId);
    lineId = line.id;
    const wanted = str(input.gapId)?.trim().replace(/^\[|\]$/g, "");
    if (wanted) {
      const gap = openGaps(line).find((g) => g.id === wanted || g.label === wanted);
      if (!gap) return fail(`Not done. That line has no open gap ${wanted}. Its open gaps: ${openGaps(line).map((g) => `[${g.label}]`).join(", ") || "none"}.`);
      gapId = gap.id;
    }
  }
  ui.askQuestion({ projectId: id, question, options, ...(lineId ? { lineId } : {}), ...(gapId ? { gapId } : {}), ...runOf() });
  return { text: `Done. The question is on screen with ${options.length} answers, Type it and Skip. Stop now and wait: their answer comes back as their next message${gapId ? ", and it fills the gap" : ""}.` };
}

function offerChoices(input: Record<string, unknown>): AgentResult {
  const question = (str(input.question) ?? "").trim();
  const options = (Array.isArray(input.options) ? input.options : []).map((o) => (typeof o === "string" ? o.trim() : "")).filter(Boolean);
  if (!question) return fail("Not done. Pass the question.");
  const words = question.split(/\s+/).length;
  if (words > 14) return fail(`Not done. The question is ${words} words. Keep it to 14 or fewer.`);
  if (options.length < 2 || options.length > 4) return fail("Not done. Pass 2 to 4 options.");
  const id = projectId();
  const ui = useScriptUi.getState();
  const hasLines = lineCount(planState()) > 0;
  if ((ui.asked[id] ?? 0) >= 3 && !hasLines) {
    return fail("Not done. You have asked 3 questions already. Write the lines now with plan_set, from what you know, and ask again only about a line that is in doubt.");
  }
  ui.addChoice({ projectId: id, question, options, ...runOf() });
  return { text: `Done. The question is in the chat with ${options.length} buttons and a box for their own words. Stop now and wait: their tap comes back as their next message.` };
}

/** Prompt 24: the chat's standing asks (see video-plan/standing-asks.ts). */
function standingAsks(input: Record<string, unknown>): AgentResult {
  const id = projectId();
  const store = useStandingAsks.getState();
  const done = (str(input.done) ?? "").trim();
  if (done && !store.done(id, done)) return fail(`Not done. There is no open ask ${done}. Call standing_asks with nothing to list them.`);
  const add = (str(input.add) ?? "").trim();
  let note = "";
  if (add) {
    const added = store.add(id, add, isStage(input.when) ? input.when : "shots");
    if (typeof added === "string") return fail(`Not done. ${added}`);
    note = `Kept “${added.text}” (${added.id}) for ${added.when}. `;
  }
  const open = (useStandingAsks.getState().byProject[id] ?? []).filter((ask) => !ask.done);
  const list = open.length ? `Open asks: ${open.map((ask) => `${ask.id} “${ask.text}” at ${ask.when}`).join("; ")}.` : "No open asks.";
  return { text: `Done. ${done ? `Marked ${done} done. ` : ""}${note}${list}` };
}

function suggestLine(input: Record<string, unknown>): AgentResult {
  const state = planState();
  const line = findLine(state, input.lineId);
  if (!state || !line) return noPlanOrLine(state, input.lineId);
  const text = (str(input.text) ?? "").trim();
  if (!text) return fail("Not done. Pass the whole line as it would read.");
  if (text === line.text.trim()) return fail("Not done. That is the line as it is. Offer a rewrite that differs, or none.");
  if (isTypingIn(line.id)) return fail("Not done. The person is typing in that line. Try again when they stop.");
  const reason = (str(input.reason) ?? "").trim().slice(0, 120);
  useScriptUi.getState().setSuggestion({ projectId: projectId(), lineId: line.id, text, ...(reason ? { reason } : {}), at: Date.now() });
  return { text: "Done. The suggestion is under the line. Tab accepts it and Esc skips it. It replaces any suggestion that was there." };
}

/** What the script check says, as plain lines. Also used by the Script check panel. */
export function scriptCheckText(state: ProjectVideoPlan | undefined): string {
  const lines = state?.plan.lines ?? [];
  const { rules, keptWith, styleName } = currentScriptRules();
  const rate = currentSpeakingRate();
  const length = estimateLength(lines, rate);
  const warnings = checkScript({ lines, rules, seconds: length.seconds });
  const head = [
    `Estimated length ${lengthWords(length.seconds)} (${length.words} words at ${rateSource(rate)}).`,
    `Rules are the person's own, kept with ${keptWith === "style" ? `the style “${styleName}”` : "this device"}: ${Object.entries(rules).filter(([, r]) => r.on).map(([id, r]) => (id === "connector" ? "no line starts with and then, and, also or plus" : `${id} ${r.limit}`)).join(", ") || "none on"}.`,
  ];
  if (!lines.length) return [...head, "There are no lines to check."].join("\n");
  if (!warnings.length) return [...head, "No warnings."].join("\n");
  return [...head, `${warnings.length} warning${warnings.length === 1 ? "" : "s"}:`, ...warnings.map((w) => `${w.label ? `${w.label} [${w.lineId}]: ` : ""}${w.message}${w.fixable ? " (a rewrite of that line fixes it)" : ""}`)].join("\n");
}

async function readPastVideos(input: Record<string, unknown>): Promise<AgentResult> {
  const limit = typeof input.limit === "number" ? Math.min(30, Math.max(1, Math.floor(input.limit))) : 10;
  const open = projectId();
  const saved = (await listProjects()).slice(0, limit);
  if (!saved.length) return { text: "There are no saved projects yet." };
  const trials = useTrialStore.getState().sets;
  const rows: string[] = [];
  for (const project of saved) {
    let data: { videoPlan?: unknown; timeline?: { duration?: number; subtitles?: Array<{ text?: string; startTime?: number }> } } | null = null;
    if (project.id === open) {
      const now = useProjectStore.getState().project;
      data = { videoPlan: now.videoPlan, timeline: { duration: now.timeline.duration, subtitles: [...(now.timeline.subtitles ?? [])] } };
    } else {
      try {
        const record = await autoSaveManager.latestRecord(project.id);
        data = record ? JSON.parse(record.data) : null;
      } catch {
        data = null;
      }
    }
    const planLines = (data?.videoPlan as ProjectVideoPlan | undefined)?.plan?.lines ?? [];
    const pastBrief = (data?.videoPlan as ProjectVideoPlan | undefined)?.plan?.brief;
    const hook = planLines.find((l) => l.role === "hook")?.text?.trim() || planLines[0]?.text?.trim();
    const firstCaption = [...(data?.timeline?.subtitles ?? [])].sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0))[0]?.text?.trim();
    const duration = data?.timeline?.duration ?? project.duration;
    const mine = trials.filter((t) => t.projectId === project.id);
    const results = mine.flatMap((t) => verdictsOf(t)).filter((v) => v.winner).map((v) => v.sentence + (v.warning ? ` (${v.warning})` : ""));
    rows.push([
      `${project.name}${project.id === open ? " (open now)" : ""}:`,
      hook ? `hook ${quote(hook)}${planLines.length ? " (from its plan)" : ""}` : firstCaption ? `opens ${quote(firstCaption)} (from its captions)` : "no hook line known",
      ...(pastBrief?.format ? [`format ${quote(pastBrief.format.text)}`] : []),
      ...(pastBrief?.angle ? [`angle ${quote(pastBrief.angle.text)}`] : []),
      duration ? `length ${lengthWords(duration)}` : "length unknown",
      planLines.length ? `plan with ${planLines.length} lines` : "no plan",
      results.length ? `trial results: ${results.join(" ")}` : "no trial results",
    ].join(" | "));
  }
  return { text: [`${rows.length} past project${rows.length === 1 ? "" : "s"}, newest first:`, ...rows].join("\n") };
}

const BRIEF_KEYS = ["story", "angle", "format", "hook"] as const;

/** set_brief: the lines the person chose (or Claude chose, after "just write it"), and the stage by hand. */
async function setBrief(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  const before = state?.plan.brief;
  const id = projectId();
  const justWrite = Boolean(useScriptUi.getState().justWrite[id]);
  const picks = new Set(Array.isArray(input.claudesPick) ? input.claudesPick.filter((x): x is string => typeof x === "string") : []);
  if (picks.has("story")) return fail("Not done. The story is what happened, in the person's words; it is never Claude's pick.");
  if (picks.size && !justWrite) return fail("Not done. claudesPick is only for after the person says just write it. Until then, offer angles and formats and let them pick.");
  const patch: Record<string, unknown> = {};
  for (const key of BRIEF_KEYS) {
    const text = str(input[key])?.trim();
    if (!text) continue;
    // After "just write it", a line the person never chose is Claude's pick even when the agent forgot to say so.
    const by = picks.has(key) || (justWrite && key !== "story" && !before?.[key]) ? "claude" : "person";
    patch[key] = { text, by };
  }
  const stage = str(input.stage);
  if (stage) {
    if (!["angle", "format", "script", "shots"].includes(stage)) return fail("Not done. stage is angle, format, script or shots.");
    if ((stage === "script" || stage === "shots") && !Object.keys(patch).length && !briefAllowsLines(before)) return fail("Not done. The angle, format and hook are not all chosen, so the stage stays where it is.");
    if (stage === "shots" && !(state?.plan.lines.length)) return fail("Not done. There are no script lines yet, so there are no shots to plan.");
    patch.stage = stage;
  }
  if (!Object.keys(patch).length) return fail("Not done. Pass at least one of story, angle, format, hook or stage.");
  const result = await change("Set the brief", [planAction("plan/setBrief", { patch: patch as unknown as BriefPatch })], (after) => {
    const brief = after?.plan.brief;
    if (!brief) return "The brief did not save.";
    for (const key of BRIEF_KEYS) if (patch[key] && brief[key]?.text !== (patch[key] as { text: string }).text) return `The brief's ${key} did not save.`;
    return null;
  }, (after) => {
    const brief = after.plan.brief as PlanBrief;
    const next = brief.stage === "format" ? "Next: offer_formats for this angle." : brief.stage === "script" && !after.plan.lines.length ? "Next: write the draft with plan_set." : brief.stage === "angle" ? "Next: offer_angles." : "";
    return `${describeBrief(brief)}${next ? `\n${next}` : ""}`;
  });
  return result;
}

const wordsOf = (text: string) => new Set(text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2));
/** Two lines that share most of their words are one idea worded twice. */
function tooAlike(a: string, b: string): boolean {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size) >= 0.75;
}

function cardsFrom(input: Record<string, unknown>): Record<string, unknown>[] | null {
  const cards = Array.isArray(input.cards) ? input.cards.filter(isRecord) : [];
  return cards.length >= 2 && cards.length <= 3 ? cards : null;
}

/** offer_angles: 2 or 3 truly different angle cards in the chat. */
function offerAngles(input: Record<string, unknown>): AgentResult {
  const raw = cardsFrom(input);
  if (!raw) return fail("Not done. Pass 2 or 3 cards.");
  const cards: AngleCard[] = [];
  for (const [i, c] of raw.entries()) {
    const title = (str(c.title) ?? "").trim();
    const why = (str(c.why) ?? "").trim();
    if (!title || !why) return fail(`Not done. Card ${i + 1} needs a title and a few words on why.`);
    if (title.split(/\s+/).length > 14) return fail(`Not done. Card ${i + 1}'s angle is long. Say it in one line, at most 12 words.`);
    cards.push({ title, why: why.slice(0, 120) });
  }
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    if (tooAlike(cards[i].title, cards[j].title)) return fail(`Not done. Angles ${i + 1} and ${j + 1} are nearly the same words. Offer truly different ways into the story, not one idea worded twice.`);
  }
  useScriptUi.getState().addOffer({ projectId: projectId(), kind: "angles", cards, ...runOf() });
  return { text: `Done. ${cards.length} angle cards are in the chat, with Mix them and Something else. Stop now and wait: their pick comes back as their next message. Write no script lines.` };
}

interface PastBrief { name: string; format?: string; angle?: string; open: boolean }

/** The briefs of the person's saved projects, newest first. */
async function pastBriefs(limit = 30): Promise<PastBrief[]> {
  const open = projectId();
  const out: PastBrief[] = [];
  for (const project of (await listProjects()).slice(0, limit)) {
    let brief: PlanBrief | undefined;
    if (project.id === open) brief = useProjectStore.getState().project.videoPlan?.plan.brief;
    else {
      try {
        const record = await autoSaveManager.latestRecord(project.id);
        brief = record ? (JSON.parse(record.data)?.videoPlan as ProjectVideoPlan | undefined)?.plan?.brief : undefined;
      } catch {
        brief = undefined;
      }
    }
    out.push({ name: project.name, format: brief?.format?.text, angle: brief?.angle?.text, open: project.id === open });
  }
  return out;
}

const sameFormat = (a: string, b: string) => a.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() === b.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The person's last video that has a format (newest first): its name and format. */
export function lastFormat(briefs: readonly PastBrief[]): { name: string; format: string } | undefined {
  const last = briefs.find((b) => !b.open && b.format);
  return last ? { name: last.name, format: last.format! } : undefined;
}

/** The format of the person's last 3 videos, when it is the same one. */
export function usualFormat(briefs: readonly PastBrief[]): string | undefined {
  const last = briefs.filter((b) => !b.open).slice(0, 3);
  if (last.length < 3 || !last.every((b) => b.format)) return undefined;
  return last.every((b) => sameFormat(b.format!, last[0].format!)) ? last[0].format : undefined;
}

type IgSnapshot = { myHandle: string; profiles: Record<string, { items: Array<{ views: number | null }> } | undefined> };

/** A studied reel as a format source: its maker and real numbers. Mine and best come from Your Instagram. */
function reelFor(item: InspirationItem, ig: IgSnapshot): FormatReel | undefined {
  const source = item.source;
  if (!source) return undefined;
  const me = ig.myHandle;
  const mine = Boolean(me) && source.handle.toLowerCase() === me;
  let best = false;
  if (mine && source.views !== null) {
    const own = useInspirationStore.getState().items.filter((i) => i.source && i.source.handle.toLowerCase() === me && i.source.views !== null);
    const loaded = ig.profiles[me]?.items.filter((p) => p.views !== null) ?? [];
    const top = Math.max(...own.map((i) => i.source?.views ?? 0), ...loaded.map((p) => p.views ?? 0));
    best = source.views >= top;
  }
  return { code: source.code, handle: source.handle, views: source.views, likes: source.likes, thumb: source.thumb, ...(mine ? { mine } : {}), ...(best ? { best } : {}) };
}

/** offer_formats: 2 or 3 format cards for the chosen angle, each with an honest source. */
async function offerFormats(input: Record<string, unknown>): Promise<AgentResult> {
  const brief = planState()?.plan.brief;
  const justWrite = Boolean(useScriptUi.getState().justWrite[projectId()]);
  // A script the person wrote and used as theirs already has its angle in its words: formats come straight after it
  // (prompt 21: this refusal sent the agent back to offering angles for a finished script).
  const ownScript = Boolean(brief?.yours);
  if (brief && !brief.angle && !justWrite && !ownScript) return fail("Not done. The person has not picked an angle yet. Offer angles with offer_angles first and wait for their pick.");
  const raw = cardsFrom(input);
  if (!raw) return fail("Not done. Pass 2 or 3 cards.");
  const past = await pastBriefs();
  const names = (await listProjects()).filter((p) => p.id !== projectId()).map((p) => p.name);
  const inspiration = useInspirationStore.getState().items;
  const cards: FormatCard[] = [];
  for (const [i, c] of raw.entries()) {
    const format = (str(c.format) ?? "").trim();
    const hook = (str(c.hook) ?? "").trim();
    const length = (str(c.length) ?? "").trim();
    const source = str(c.source);
    const sourceName = str(c.sourceName)?.trim();
    if (!format || !hook || !length) return fail(`Not done. Card ${i + 1} needs a format, a hook and a rough length.`);
    const { hookWords } = currentScriptRules().rules;
    if (hookWords.on && hook.split(/\s+/).length > hookWords.limit) return fail(`Not done. Card ${i + 1}'s hook is ${hook.split(/\s+/).length} words and their limit is ${hookWords.limit}. Write a whole sentence that fits: the hook they pick goes in the script word for word.`);
    if (source !== "past-video" && source !== "inspiration" && source !== "common") return fail(`Not done. Card ${i + 1}'s source is past-video, inspiration or common.`);
    let named: string | undefined;
    let reel: FormatReel | undefined;
    if (source === "past-video") {
      named = names.find((n) => sourceName && n.trim().toLowerCase() === sourceName.toLowerCase());
      if (!named) return fail(`Not done. Card ${i + 1} says it is like their video “${sourceName ?? ""}”, but they have no video by that name${names.length ? ` (theirs: ${names.slice(0, 8).map((n) => `“${n}”`).join(", ")})` : " (they have no past videos)"}. Never claim research you did not do: use source common unless it really comes from one of theirs.`);
    }
    if (source === "inspiration") {
      const item = findInspiration(inspiration, sourceName);
      if (!item) return fail(`Not done. Card ${i + 1} says it is from their inspiration board, but there is no item “${sourceName ?? ""}” on it${inspiration.length ? "" : " (the board is empty)"}. Use source common unless it really comes from an item there.`);
      named = item.name;
      if (item.source?.platform === "instagram") reel = reelFor(item, (await import("../stores/instagram-store")).useInstagramStore.getState());
    }
    const why = str(c.why)?.trim();
    cards.push({ format, hook, length: length.slice(0, 30), ...(why ? { why: why.slice(0, 120) } : {}), source, ...(named ? { sourceName: named } : {}), ...(reel ? { reel } : {}) });
  }
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    if (sameFormat(cards[i].format, cards[j].format) && sameFormat(cards[i].hook, cards[j].hook)) return fail(`Not done. Cards ${i + 1} and ${j + 1} are the same. Offer different formats, or new hooks.`);
  }
  // A format used for their last 3 videos comes first, marked as their usual.
  const usual = usualFormat(past);
  let usualNote = "";
  if (usual) {
    const at = cards.findIndex((c) => sameFormat(c.format, usual));
    if (at >= 0) {
      const [card] = cards.splice(at, 1);
      cards.unshift({ ...card, usual: true });
      usualNote = ` ${card.format} is their usual (their last 3 videos), so it is shown first.`;
    } else usualNote = ` Their last 3 videos were all ${usual}; it is not among these cards.`;
  }
  // Otherwise their last video's format comes first, marked "your last one", its source that video (prompt 21). A
  // set of cards without it is sent back once: the second video starts from what the first one was.
  const last = usual ? undefined : lastFormat(past);
  if (last) {
    const at = cards.findIndex((c) => sameFormat(c.format, last.format));
    if (at < 0) return fail(`Not done. Their last video, “${last.name}”, was a ${last.format}. Make one of the cards that format, with a hook for this story, source past-video and sourceName “${last.name}”.`);
    const [card] = cards.splice(at, 1);
    const honest = card.source === "common" || (card.source === "past-video" && card.sourceName === last.name);
    cards.unshift({ ...card, last: true, ...(honest ? { source: "past-video" as const, sourceName: last.name } : {}) });
    usualNote = ` ${card.format}, the format of their last video “${last.name}”, is shown first.`;
  }
  // "like your reel X (your best: 40k views)" replaces "your usual" when it is the person's own studied reel.
  if (cards.some((c) => c.reel?.mine)) for (const c of cards) if ((c.usual || c.last) && !c.reel?.mine) { delete c.usual; delete c.last; }
  useScriptUi.getState().addOffer({ projectId: projectId(), kind: "formats", cards, ...runOf() });
  return { text: `Done. ${cards.length} format cards are in the chat; they can edit a hook, ask for 3 more hooks or write their own, then pick.${usualNote} Stop now and wait: their pick comes back as their next message. Write no script lines.` };
}

/**
 * Changing the plan never changes a cut that is already made. Claude added a line to the plan and told a stranger it
 * was in the video (prompt 29), so the answer says it each time.
 */
export function videoNote(tool: string, result: AgentResult, state = planState()): AgentResult {
  if (result.isError || !state?.built || !["plan_set", "plan_edit_line", "plan_insert_line", "plan_remove_line", "plan_reorder", "plan_set_layout", "plan_choose_clip"].includes(tool)) return result;
  const how = tool === "plan_remove_line" ? "take the line's clips out with edit_delete" : tool === "plan_reorder" ? "move the clips with edit_reorder" : "put it in with build_cut_for_line";
  return { ...result, text: `${result.text}\nOnly the plan changed. The video is still the same: ${how}, then look with read_timeline. Never say it is in the video before that.` };
}

export async function handlePlanTool(tool: string, args: Record<string, unknown>): Promise<AgentResult> {
  return videoNote(tool, await runPlanTool(tool, args));
}

async function runPlanTool(tool: string, args: Record<string, unknown>): Promise<AgentResult> {
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  if (tool === "plan_read") return { text: describePlan(planState()) };
  if (tool === "plan_set") {
    // Prompt 20: the person's own pasted script is never rewritten as a whole; single lines change only when asked.
    if (planState()?.plan.brief?.yours) return fail("Not done. This is the person's own script (they pasted it), so it is not rewritten as a whole. Change single lines with plan_edit_line only when they ask; otherwise offer what is missing (format and hook if not clear, then shots with plan_set_layout).");
    return planSet(args);
  }
  if (tool === "plan_edit_line") return planEditLine(args);
  if (tool === "plan_insert_line") return planInsert(args);
  if (tool === "plan_remove_line") return planRemove(args);
  if (tool === "plan_reorder") return planReorder(args);
  if (tool === "plan_set_layout") return planSetLayout(args);
  if (tool === "ask_tiny_question") return askTinyQuestion(args);
  if (tool === "script_offer_choices") return offerChoices(args);
  if (tool === "script_suggest_line") return suggestLine(args);
  if (tool === "standing_asks") return standingAsks(args);
  if (tool === "script_check") return { text: scriptCheckText(planState()) };
  if (tool === "read_past_videos") return readPastVideos(args);
  if (tool === "set_brief") return setBrief(args);
  if (tool === "offer_angles") return offerAngles(args);
  if (tool === "offer_formats") return offerFormats(args);
  return fail(`Not done. There is no tool named ${tool}.`);
}
