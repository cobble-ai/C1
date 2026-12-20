/**
 * What the Script screen does to the plan, by hand. Every function is one undo step (plan/* actions grouped), and
 * a line the person types in is marked editedByPerson so an agent asks before changing it.
 */
import { assignRole, emptyVideoPlan, makePlanLine, positionalRoles, type LayoutId, type PlanLine, type PlanRole } from "@openreel/core";
import { planAction, planState, runPlanActions } from "./plan-commands";

const linesNow = (): readonly PlanLine[] => planState()?.plan.lines ?? [];

/** The first line, when the plan does not exist yet: a plan with one line, typed by the person. */
export async function createFirstLine(text: string): Promise<string> {
  const line = makePlanLine({ role: "hook", text, editedByPerson: true });
  await runPlanActions("Write the script", [planAction("plan/set", { plan: { ...emptyVideoPlan("written"), lines: [line] } })]);
  return line.id;
}

/** "Write it yourself": a plan with one empty hook line, ready to type in. */
export async function createEmptyHook(): Promise<string> {
  const line = makePlanLine({ role: "hook", text: "", editedByPerson: true });
  await runPlanActions("Write the script", [planAction("plan/set", { plan: { ...emptyVideoPlan("written"), lines: [line] } })]);
  return line.id;
}

/** A pasted script, read by the plan parser (the same one New video's paste box uses). */
export async function setPastedPlan(plan: import("@openreel/core").VideoPlan): Promise<void> {
  await runPlanActions("Paste a script", [planAction("plan/set", { plan })]);
}

/** The person typed in a line. Does nothing when the words are the same. */
export async function setLineText(lineId: string, text: string): Promise<void> {
  const line = linesNow().find((l) => l.id === lineId);
  if (!line || (line.text === text && line.editedByPerson)) return;
  await runPlanActions("Edit a line", [planAction("plan/updateLine", { lineId, patch: { text, editedByPerson: true } })]);
}

export async function setLineNote(lineId: string, note: string): Promise<void> {
  const line = linesNow().find((l) => l.id === lineId);
  if (!line || (line.shotNote ?? "") === note.trim()) return;
  await runPlanActions("Change a shot note", [planAction("plan/updateLine", { lineId, patch: { shotNote: note.trim() } })]);
}

export async function setLineLayout(lineId: string, layout: LayoutId): Promise<void> {
  const line = linesNow().find((l) => l.id === lineId);
  if (!line || (line.layout === layout && !line.layoutSuggested)) return;
  await runPlanActions("Change a shot", [planAction("plan/setLayout", { lineId, layout })]);
}

/**
 * Enter: a new empty line right below. Below the end line, the new line is the end and the old one becomes a plain line,
 * so the end stays last.
 */
export async function insertBelow(lineId: string, draft?: string): Promise<string | null> {
  const lines = linesNow();
  const index = lines.findIndex((l) => l.id === lineId);
  if (index < 0) return null;
  const current = lines[index];
  const role: PlanRole = current.role === "end" ? "end" : "line";
  // A new line starts as the speaker's face; a screen or B-roll shot belongs to the line it was chosen for.
  const line = makePlanLine({ role, text: "", layout: current.layout === "face-full" ? "face-full" : "face-close", editedByPerson: true });
  const actions = [];
  if (draft !== undefined && draft !== current.text) actions.push(planAction("plan/updateLine", { lineId, patch: { text: draft, editedByPerson: true } }));
  if (current.role === "end") actions.push(planAction("plan/updateLine", { lineId, patch: { role: "line" } }));
  actions.push(planAction("plan/insertLine", { index: index + 1, line }));
  await runPlanActions("Add a line", actions);
  return line.id;
}

/** Backspace on an empty line. Returns the id of the line before it, to move to. */
export async function removeLine(lineId: string): Promise<string | null> {
  const lines = linesNow();
  const index = lines.findIndex((l) => l.id === lineId);
  if (index < 0 || lines.length <= 1) return null;
  await runPlanActions("Remove a line", [planAction("plan/removeLine", { lineId })]);
  return lines[index === 0 ? 1 : index - 1].id;
}

/** A drag: the new order, with roles kept by place (the hook stays first, the end stays last). */
export async function moveLine(lineId: string, toIndex: number): Promise<void> {
  const lines = linesNow();
  const from = lines.findIndex((l) => l.id === lineId);
  if (from < 0) return;
  const to = Math.max(0, Math.min(lines.length - 1, toIndex));
  if (to === from) return;
  const ids = lines.map((l) => l.id);
  ids.splice(from, 1);
  ids.splice(to, 0, lineId);
  const roles = positionalRoles(ids.length, lines.some((l) => l.role === "hook"), lines.some((l) => l.role === "end"));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const actions = [planAction("plan/reorder", { lineIds: ids })];
  ids.forEach((id, i) => {
    if (byId.get(id)!.role !== roles[i]) actions.push(planAction("plan/updateLine", { lineId: id, patch: { role: roles[i] } }));
  });
  await runPlanActions("Move a line", actions);
}

/** The slash menu's Hook, Line and End. A hook moves to the top and an end to the bottom. */
export async function setRole(lineId: string, role: PlanRole): Promise<void> {
  const lines = linesNow();
  const result = assignRole(lines, lineId, role);
  if ("problem" in result) return;
  const actions = [];
  const same = result.ids.every((id, i) => id === lines[i].id);
  if (!same) actions.push(planAction("plan/reorder", { lineIds: result.ids }));
  for (const line of lines) if (result.roles[line.id] !== line.role) actions.push(planAction("plan/updateLine", { lineId: line.id, patch: { role: result.roles[line.id] } }));
  if (actions.length) await runPlanActions("Change a line's role", actions);
}

export async function tickShot(key: string, on: boolean): Promise<void> {
  const state = planState();
  if (!state) return;
  await runPlanActions("Tick a shot", [planAction("plan/setState", { patch: { checklist: { ...(state.checklist ?? {}), [key]: on } } })]);
}

/** Replace a line's words with the agent's suggestion the person accepted. */
export async function acceptSuggestion(lineId: string, text: string): Promise<void> {
  await runPlanActions("Accept a suggestion", [planAction("plan/updateLine", { lineId, patch: { text, editedByPerson: true } })]);
}
