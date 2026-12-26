/**
 * plan/* actions: every change to the video plan goes through these, so each one is undoable on
 * the same history as a timeline edit, and several from one request group into one undo step
 * (beginHistoryGroup / endHistoryGroup, like any action).
 *
 * Every handler replaces `project.videoPlan` with a new object and never mutates the old one,
 * so the inverse is simply the state before (`plan/restore`).
 *
 *   plan/set          { plan, matches? }                 replace the whole plan (matches for lines that remain are kept unless given)
 *   plan/updateLine   { lineId, patch: { text?, role?, shotNote?, editedByPerson?, layout? } }
 *   plan/insertLine   { index, line }                    index past the end appends
 *   plan/removeLine   { lineId }                         its match and decisions go with it
 *   plan/reorder      { lineIds }                        the new order; must name every line once
 *   plan/setLayout    { lineId, layout, shotNote? }
 *   plan/setMatch     { match } | { matches, replaceAll? }
 *   plan/setDecision  { decision } | { decisions }       upsert by id, or replace all
 *   plan/setState     { patch }                          autoChanges, mediaKinds, mediaDescriptions, checklist, built, checkKept, radio, voiceOver, preview, pacing, made, visuals, easyShots
 *   plan/setBrief     { patch }                          story, angle, format, hook (null clears), stage; makes an empty plan when there is none
 *   plan/clear        {}                                 the project has no plan again
 *   plan/restore      { state }                          the inverse of all of the above
 */
import type { Action, ValidationResult } from "../types/actions";
import type { Project } from "../types/project";
import { registerActionHandler, type ActionHandler } from "../actions/registry";
import { emptyPlanState, emptyVideoPlan, isLayoutId, validateVideoPlan } from "./plan-state";
import { briefPatchProblem, nextBrief, type BriefPatch } from "./plan-brief";
import type { LineMatch, PlanDecision, PlanLine, ProjectVideoPlan, VideoPlan } from "./plan-types";

type MutableProject = { videoPlan?: ProjectVideoPlan };

const ok: ValidationResult = { valid: true, errors: [] };
const bad = (message: string): ValidationResult => ({ valid: false, errors: [{ code: "INVALID_PARAMS", message }] });

const stateOf = (project: Project): ProjectVideoPlan | undefined => (project as MutableProject).videoPlan;

function write(project: Project, next: ProjectVideoPlan | undefined): void {
  const target = project as MutableProject;
  if (next) target.videoPlan = next;
  else delete target.videoPlan;
}

/** The time of the action being applied, so a redo gives exactly the same state. */
let applyingAt = 0;

function withPlan(state: ProjectVideoPlan, lines: readonly PlanLine[], extra: Partial<ProjectVideoPlan> = {}): ProjectVideoPlan {
  const ids = new Set(lines.map((l) => l.id));
  return {
    ...state,
    ...extra,
    plan: { ...state.plan, lines, updatedAt: applyingAt || state.plan.updatedAt },
    matches: (extra.matches ?? state.matches).filter((m) => ids.has(m.lineId)),
    decisions: (extra.decisions ?? state.decisions).filter((d) => ids.has(d.lineId)),
  };
}

function restoreOf(action: Action, before: Project): Action {
  const state = stateOf(before);
  return {
    type: "plan/restore",
    id: `inverse-${action.id}`,
    timestamp: Date.now(),
    params: { state: state ? structuredClone(state) : null },
  };
}

function needsPlan(project: Project): ValidationResult | null {
  return stateOf(project) ? null : bad("This project has no plan yet.");
}

function needsLine(project: Project, lineId: unknown): ValidationResult | null {
  const missing = needsPlan(project);
  if (missing) return missing;
  if (typeof lineId !== "string") return bad("lineId is required.");
  if (!stateOf(project)!.plan.lines.some((l) => l.id === lineId)) return bad(`No plan line ${lineId}.`);
  return null;
}

function validLineShape(line: unknown): string | null {
  const errors = validateVideoPlan({ id: "x", version: 1, source: "written", lines: [line], updatedAt: 0 });
  return errors.length ? errors.join(" ") : null;
}

function handler(
  type: string,
  validate: (params: Record<string, unknown>, project: Project) => ValidationResult | null,
  apply: (params: Record<string, unknown>, state: ProjectVideoPlan | undefined, project: Project) => ProjectVideoPlan | undefined,
): ActionHandler {
  return {
    type,
    validate: (action, project) => validate(action.params, project) ?? ok,
    apply: (action, project) => {
      applyingAt = action.timestamp;
      try {
        write(project, apply(action.params, stateOf(project), project));
      } finally {
        applyingAt = 0;
      }
    },
    invert: (action, before) => restoreOf(action, before),
  };
}

const PATCH_KEYS = new Set(["text", "role", "shotNote", "editedByPerson", "layout", "layoutSuggested", "gaps"]);

export const PLAN_ACTION_HANDLERS: readonly ActionHandler[] = [
  handler(
    "plan/set",
    (p) => {
      const errors = validateVideoPlan(p.plan);
      return errors.length ? bad(errors.join(" ")) : null;
    },
    (p, state) => {
      const given = p.plan as VideoPlan;
      // A new set of lines keeps the brief unless it brings its own.
      const plan = given.brief || !state?.plan.brief ? given : { ...given, brief: state.plan.brief };
      const base = state ? { ...state, plan } : emptyPlanState(plan);
      const matches = Array.isArray(p.matches) ? (p.matches as LineMatch[]) : base.matches;
      return withPlan(base, plan.lines, { matches });
    },
  ),
  handler(
    "plan/updateLine",
    (p, project) => {
      const missing = needsLine(project, p.lineId);
      if (missing) return missing;
      const patch = p.patch as Record<string, unknown> | undefined;
      if (!patch || typeof patch !== "object") return bad("patch is required.");
      const unknownKey = Object.keys(patch).find((k) => !PATCH_KEYS.has(k));
      if (unknownKey) return bad(`A line has no field ${unknownKey}.`);
      const line = stateOf(project)!.plan.lines.find((l) => l.id === p.lineId)!;
      const problem = validLineShape({ ...line, ...patch });
      return problem ? bad(problem) : null;
    },
    (p, state) => {
      const patch = p.patch as Partial<PlanLine>;
      const lines = state!.plan.lines.map((line) => {
        if (line.id !== p.lineId) return line;
        const next = { ...line, ...patch } as PlanLine & { shotNote?: string };
        if (!next.shotNote) delete next.shotNote;
        if (!next.layoutSuggested) delete (next as { layoutSuggested?: boolean }).layoutSuggested;
        return next;
      });
      return withPlan(state!, lines);
    },
  ),
  handler(
    "plan/insertLine",
    (p, project) => {
      const missing = needsPlan(project);
      if (missing) return missing;
      if (typeof p.index !== "number" || p.index < 0) return bad("index must be 0 or more.");
      const problem = validLineShape(p.line);
      if (problem) return bad(problem);
      if (stateOf(project)!.plan.lines.some((l) => l.id === (p.line as PlanLine).id)) return bad("That line id is taken.");
      return null;
    },
    (p, state) => {
      const lines = [...state!.plan.lines];
      lines.splice(Math.min(p.index as number, lines.length), 0, p.line as PlanLine);
      return withPlan(state!, lines);
    },
  ),
  handler(
    "plan/removeLine",
    (p, project) => needsLine(project, p.lineId),
    (p, state) => withPlan(state!, state!.plan.lines.filter((l) => l.id !== p.lineId)),
  ),
  handler(
    "plan/reorder",
    (p, project) => {
      const missing = needsPlan(project);
      if (missing) return missing;
      const ids = p.lineIds;
      const lines = stateOf(project)!.plan.lines;
      if (!Array.isArray(ids) || ids.length !== lines.length || new Set(ids).size !== ids.length || !lines.every((l) => ids.includes(l.id)))
        return bad("lineIds must name every line once.");
      return null;
    },
    (p, state) => {
      const byId = new Map(state!.plan.lines.map((l) => [l.id, l]));
      return withPlan(state!, (p.lineIds as string[]).map((id) => byId.get(id)!));
    },
  ),
  handler(
    "plan/setLayout",
    (p, project) => {
      const missing = needsLine(project, p.lineId);
      if (missing) return missing;
      if (!isLayoutId(p.layout)) return bad("Unknown layout.");
      if (p.shotNote !== undefined && typeof p.shotNote !== "string") return bad("shotNote must be text.");
      return null;
    },
    (p, state) =>
      withPlan(
        state!,
        state!.plan.lines.map((line) => {
          if (line.id !== p.lineId) return line;
          const { layoutSuggested: _s, ...rest } = line;
          const next: PlanLine = { ...rest, layout: p.layout as PlanLine["layout"] };
          if (typeof p.shotNote === "string") {
            const note = p.shotNote.trim();
            return note ? { ...next, shotNote: note } : (({ shotNote: _n, ...r }) => r)(next);
          }
          return next;
        }),
      ),
  ),
  handler(
    "plan/setMatch",
    (p, project) => {
      const missing = needsPlan(project);
      if (missing) return missing;
      const list = p.match ? [p.match] : p.matches;
      if (!Array.isArray(list)) return bad("match or matches is required.");
      const ids = new Set(stateOf(project)!.plan.lines.map((l) => l.id));
      for (const m of list as LineMatch[]) {
        if (!m || !ids.has(m.lineId)) return bad("Each match must name a plan line.");
        if (!["matched", "choose", "missing"].includes(m.status)) return bad("status must be matched, choose or missing.");
        if (!Array.isArray(m.candidates)) return bad("candidates must be a list.");
      }
      return null;
    },
    (p, state) => {
      const list = (p.match ? [p.match] : p.matches) as LineMatch[];
      const byLine = new Map(list.map((m) => [m.lineId, m]));
      const kept = p.replaceAll ? [] : state!.matches.filter((m) => !byLine.has(m.lineId));
      const order = new Map(state!.plan.lines.map((l, i) => [l.id, i]));
      const matches = [...kept, ...list].sort((a, b) => (order.get(a.lineId) ?? 0) - (order.get(b.lineId) ?? 0));
      return { ...state!, matches };
    },
  ),
  handler(
    "plan/setDecision",
    (p, project) => {
      const missing = needsPlan(project);
      if (missing) return missing;
      const list = p.decision ? [p.decision] : p.decisions;
      if (!Array.isArray(list)) return bad("decision or decisions is required.");
      for (const d of list as PlanDecision[]) {
        if (!d || typeof d.id !== "string" || typeof d.question !== "string" || !Array.isArray(d.options))
          return bad("Each decision needs an id, a question and options.");
        if (d.answer !== undefined && !d.options.some((o) => o.id === d.answer)) return bad(`"${d.answer}" is not one of the options.`);
      }
      return null;
    },
    (p, state) => {
      if (p.decisions) return { ...state!, decisions: p.decisions as PlanDecision[] };
      const decision = p.decision as PlanDecision;
      const exists = state!.decisions.some((d) => d.id === decision.id);
      return {
        ...state!,
        decisions: exists ? state!.decisions.map((d) => (d.id === decision.id ? decision : d)) : [...state!.decisions, decision],
      };
    },
  ),
  handler(
    "plan/setState",
    (p, project) => {
      const missing = needsPlan(project);
      if (missing) return missing;
      const patch = p.patch as Record<string, unknown> | undefined;
      if (!patch || typeof patch !== "object") return bad("patch is required.");
      const allowed = new Set(["autoChanges", "mediaKinds", "mediaDescriptions", "checklist", "built", "checkKept", "radio", "voiceOver", "preview", "pacing", "made", "visuals", "easyShots"]);
      const unknownKey = Object.keys(patch).find((k) => !allowed.has(k));
      return unknownKey ? bad(`The plan state has no field ${unknownKey}.`) : null;
    },
    (p, state) => {
      const next = { ...state!, ...(p.patch as Partial<ProjectVideoPlan>) } as Record<string, unknown>;
      for (const [k, v] of Object.entries(p.patch as object)) if (v === undefined || v === null) delete next[k];
      return next as unknown as ProjectVideoPlan;
    },
  ),
  handler(
    "plan/setBrief",
    (p) => {
      const problem = briefPatchProblem(p.patch);
      return problem ? bad(problem) : null;
    },
    (p, state) => {
      const base = state ?? emptyPlanState(emptyVideoPlan("written", applyingAt || Date.now()));
      const brief = nextBrief(base.plan.brief, p.patch as BriefPatch, base.plan.lines.length);
      return { ...base, plan: { ...base.plan, brief, updatedAt: applyingAt || base.plan.updatedAt } };
    },
  ),
  handler(
    "plan/clear",
    () => null,
    () => undefined,
  ),
  handler(
    "plan/restore",
    (p) => (p.state === null || (p.state && typeof p.state === "object") ? null : bad("state is required.")),
    (p) => (p.state ? structuredClone(p.state as ProjectVideoPlan) : undefined),
  ),
];

for (const h of PLAN_ACTION_HANDLERS) registerActionHandler(h);

/** Action types whose inverse reads only `project.videoPlan` (no deep copy of the project needed). */
export const PLAN_ACTION_TYPES: ReadonlySet<string> = new Set(PLAN_ACTION_HANDLERS.map((h) => h.type));
