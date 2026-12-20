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
import { isTypingIn, useScriptUi } from "../video-plan/script-store";
import { currentSpeakingRate } from "../video-plan/speaking-rate-store";
import type { AgentResult } from "./session";

export const PLAN_TOOLS = new Set([
  "plan_read", "plan_set", "plan_edit_line", "plan_insert_line", "plan_remove_line", "plan_reorder", "plan_set_layout",
  "ask_tiny_question", "script_offer_choices", "script_suggest_line", "script_check", "read_past_videos",
]);

/** The plan tools that change the plan (the others only read or show). */
export const PLAN_EDIT_TOOLS = new Set(["plan_set", "plan_edit_line", "plan_insert_line", "plan_remove_line", "plan_reorder", "plan_set_layout"]);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const fail = (text: string): AgentResult => ({ text, isError: true });
const projectId = () => useProjectStore.getState().project.id;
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
  if (!state || !state.plan.lines.length) return "This project has no plan yet (no lines). Write one with plan_set.";
  const { plan } = state;
  const labels = lineLabels(plan.lines);
  const out = [`Plan ${plan.id}, source ${plan.source}, ${plan.lines.length} line${plan.lines.length === 1 ? "" : "s"}:`];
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

async function planSet(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planState();
  const existing = state?.plan.lines ?? [];
  const built = linesFromInput(input.lines, existing);
  if ("problem" in built) return fail(`Not done. ${built.problem}`);
  const shape = structureProblem(built.lines);
  if (shape) return fail(`Not done. ${shape} Put the hook first and the end line last.`);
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
  return change("Write the script", [planAction("plan/set", { plan })], (after) =>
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
  return change("Set a shot", [planAction("plan/setLayout", params)], (after) => {
    const now = findLine(after, line.id);
    if (!now || now.layout !== input.layout) return "The layout did not change.";
    if (typeof params.shotNote === "string" && (now.shotNote ?? "") !== (params.shotNote as string).trim()) return "The shot note did not change.";
    return null;
  }, (after) => `${lineLabels(after.plan.lines)[after.plan.lines.findIndex((l) => l.id === line.id)]} is now ${input.layout}.`);
}

/** One tiny question about the person, pinned above the chat's input box (or in the margin in Doc view). */
function askTinyQuestion(input: Record<string, unknown>): AgentResult {
  const question = (str(input.question) ?? "").trim();
  const options = (Array.isArray(input.options) ? input.options : []).map((o) => (typeof o === "string" ? o.trim() : "")).filter(Boolean);
  if (!question) return fail("Not done. Pass the question.");
  const words = question.split(/\s+/).length;
  if (words > 10) return fail(`Not done. The question is ${words} words. A tiny question is a few words, at most 10.`);
  if (options.length < 2 || options.length > 3) return fail("Not done. Pass 2 or 3 short answers.");
  const long = options.find((o) => o.split(/\s+/).length > 5);
  if (long) return fail(`Not done. “${long}” is long for an answer chip. Keep each to a few words.`);
  const id = projectId();
  const ui = useScriptUi.getState();
  if (ui.question && !ui.question.local && ui.question.projectId === id && ui.question.answered === undefined) {
    return fail("Not done. A question is already waiting for the person. Ask one at a time: stop now and wait for their answer.");
  }
  const state = planState();
  if ((ui.asked[id] ?? 0) >= 3 && lineCount(state) === 0) {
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
  ui.askQuestion({ projectId: id, question, options, ...(lineId ? { lineId } : {}), ...(gapId ? { gapId } : {}) });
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
  ui.addChoice({ projectId: id, question, options });
  return { text: `Done. The question is in the chat with ${options.length} buttons and a box for their own words. Stop now and wait: their tap comes back as their next message.` };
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
    const hook = planLines.find((l) => l.role === "hook")?.text?.trim() || planLines[0]?.text?.trim();
    const firstCaption = [...(data?.timeline?.subtitles ?? [])].sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0))[0]?.text?.trim();
    const duration = data?.timeline?.duration ?? project.duration;
    const mine = trials.filter((t) => t.projectId === project.id);
    const results = mine.flatMap((t) => verdictsOf(t)).filter((v) => v.winner).map((v) => v.sentence + (v.warning ? ` (${v.warning})` : ""));
    rows.push([
      `${project.name}${project.id === open ? " (open now)" : ""}:`,
      hook ? `hook ${quote(hook)}${planLines.length ? " (from its plan)" : ""}` : firstCaption ? `opens ${quote(firstCaption)} (from its captions)` : "no hook line known",
      duration ? `length ${lengthWords(duration)}` : "length unknown",
      planLines.length ? `plan with ${planLines.length} lines` : "no plan",
      results.length ? `trial results: ${results.join(" ")}` : "no trial results",
    ].join(" | "));
  }
  return { text: [`${rows.length} past project${rows.length === 1 ? "" : "s"}, newest first:`, ...rows].join("\n") };
}

export async function handlePlanTool(tool: string, args: Record<string, unknown>): Promise<AgentResult> {
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  if (tool === "plan_read") return { text: describePlan(planState()) };
  if (tool === "plan_set") return planSet(args);
  if (tool === "plan_edit_line") return planEditLine(args);
  if (tool === "plan_insert_line") return planInsert(args);
  if (tool === "plan_remove_line") return planRemove(args);
  if (tool === "plan_reorder") return planReorder(args);
  if (tool === "plan_set_layout") return planSetLayout(args);
  if (tool === "ask_tiny_question") return askTinyQuestion(args);
  if (tool === "script_offer_choices") return offerChoices(args);
  if (tool === "script_suggest_line") return suggestLine(args);
  if (tool === "script_check") return { text: scriptCheckText(planState()) };
  if (tool === "read_past_videos") return readPastVideos(args);
  return fail(`Not done. There is no tool named ${tool}.`);
}
