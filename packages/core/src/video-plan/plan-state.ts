import { gapListProblem } from "./plan-gaps";
import { briefProblem } from "./plan-brief";
/**
 * Pure helpers for the project's video plan state: empty values, ids, validation, migration.
 */
import {
  LAYOUT_IDS,
  VIDEO_PLAN_SCHEMA_VERSION,
  type LayoutId,
  type LineMatch,
  type PlanLine,
  type PlanRole,
  type ProjectVideoPlan,
  type VideoPlan,
} from "./plan-types";

let counter = 0;
/** A short unique id; random enough for one project, stable once stored. */
export function newPlanId(prefix = "pl"): string {
  counter = (counter + 1) % 1_000_000;
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rand}${counter.toString(36)}`;
}

export function emptyVideoPlan(source: VideoPlan["source"] = "written", now = Date.now()): VideoPlan {
  return { id: newPlanId("plan"), version: 1, source, lines: [], updatedAt: now };
}

export function emptyPlanState(plan: VideoPlan): ProjectVideoPlan {
  return { schemaVersion: VIDEO_PLAN_SCHEMA_VERSION, plan, matches: [], decisions: [], autoChanges: [] };
}

export function makePlanLine(
  partial: Partial<PlanLine> & { text?: string },
  id = newPlanId("line"),
): PlanLine {
  return {
    id: partial.id ?? id,
    role: partial.role ?? "line",
    text: partial.text ?? "",
    layout: partial.layout ?? "face-close",
    ...(partial.shotNote ? { shotNote: partial.shotNote } : {}),
    editedByPerson: partial.editedByPerson ?? false,
    ...(partial.layoutSuggested ? { layoutSuggested: true } : {}),
    ...(partial.gaps?.length ? { gaps: partial.gaps } : {}),
  };
}

const ROLES: readonly PlanRole[] = ["hook", "line", "end"];

export function isLayoutId(value: unknown): value is LayoutId {
  return typeof value === "string" && (LAYOUT_IDS as readonly string[]).includes(value);
}

/** Validates a plan; returns the problems in plain words (empty = valid). */
export function validateVideoPlan(value: unknown): string[] {
  const errors: string[] = [];
  if (!value || typeof value !== "object") return ["The plan must be an object."];
  const plan = value as Partial<VideoPlan>;
  if (typeof plan.id !== "string" || !plan.id) errors.push("The plan needs an id.");
  if (plan.version !== 1) errors.push("The plan's version must be 1.");
  if (!["pasted", "written", "drafted-from-clips", "agent"].includes(plan.source as string))
    errors.push("The plan's source must be pasted, written, drafted-from-clips or agent.");
  const brief = briefProblem((plan as { brief?: unknown }).brief);
  if (brief) errors.push(brief);
  if (!Array.isArray(plan.lines)) {
    errors.push("The plan needs a list of lines.");
    return errors;
  }
  const ids = new Set<string>();
  plan.lines.forEach((line, index) => {
    const where = `Line ${index + 1}`;
    if (!line || typeof line !== "object") {
      errors.push(`${where} must be an object.`);
      return;
    }
    if (typeof line.id !== "string" || !line.id) errors.push(`${where} needs an id.`);
    else if (ids.has(line.id)) errors.push(`${where} repeats the id ${line.id}.`);
    else ids.add(line.id);
    if (!ROLES.includes(line.role)) errors.push(`${where}: role must be hook, line or end.`);
    if (typeof line.text !== "string") errors.push(`${where}: text must be a string.`);
    if (!isLayoutId(line.layout)) errors.push(`${where}: layout must be one of ${LAYOUT_IDS.join(", ")}.`);
    if (line.shotNote !== undefined && typeof line.shotNote !== "string") errors.push(`${where}: shotNote must be a string.`);
    if (typeof line.editedByPerson !== "boolean") errors.push(`${where}: editedByPerson must be true or false.`);
    const gapProblem = gapListProblem((line as { gaps?: unknown }).gaps);
    if (gapProblem) errors.push(`${where}: ${gapProblem}`);
  });
  return errors;
}

/**
 * Reads whatever a saved project holds under `videoPlan` and returns the current shape, or
 * undefined. A project saved before video plans existed has nothing there and opens with no plan.
 * A shape it cannot read is dropped rather than crashing the project open.
 */
export function migrateVideoPlanState(raw: unknown): ProjectVideoPlan | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const state = raw as Partial<ProjectVideoPlan> & { schemaVersion?: number };
  // Future versions migrate step by step here: if (state.schemaVersion === 1) state = v1ToV2(state) ...
  if (state.schemaVersion !== VIDEO_PLAN_SCHEMA_VERSION) return undefined;
  if (validateVideoPlan(state.plan).length > 0) return undefined;
  const lineIds = new Set(state.plan!.lines.map((l) => l.id));
  return {
    ...(state as ProjectVideoPlan),
    matches: Array.isArray(state.matches) ? state.matches.filter((m) => lineIds.has(m.lineId)) : [],
    decisions: Array.isArray(state.decisions) ? state.decisions : [],
    autoChanges: Array.isArray(state.autoChanges) ? state.autoChanges : [],
  };
}

/** What a line looks like for "Re-cut changed lines": its text, layout and shot note. */
export function lineSignature(line: PlanLine): string {
  return JSON.stringify([line.text.trim(), line.layout, line.shotNote?.trim() ?? ""]);
}

/** Lines whose text, layout or shot note changed since the cut was built (new lines included). */
export function linesChangedSinceBuild(state: ProjectVideoPlan | undefined): string[] {
  if (!state?.built) return [];
  return state.plan.lines.filter((line) => state.built!.lines[line.id] !== lineSignature(line)).map((l) => l.id);
}

export function matchFor(state: ProjectVideoPlan | undefined, lineId: string): LineMatch | undefined {
  return state?.matches.find((m) => m.lineId === lineId);
}

/** Labels lines as people read them: Hook, 1, 2, …, End. */
export function lineLabels(lines: readonly PlanLine[]): string[] {
  let n = 0;
  return lines.map((line) => (line.role === "hook" ? "Hook" : line.role === "end" ? "End" : String(++n)));
}
