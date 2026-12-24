/**
 * Every message a canvas posts is checked here before anything changes. A canvas's script can post anything at all,
 * so this is the only door from a canvas to the plan: four calls, each with a fixed shape, about lines that exist.
 * Pure: no store, no DOM, so the tests can throw anything at it.
 */
import { LAYOUT_IDS, type LayoutId, type PlanRole, type ProjectVideoPlan } from "@openreel/core";
import type { CanvasCall } from "./canvas-types";

export const MAX_LINE_TEXT = 600;
export const MAX_SHOT_NOTE = 200;
export const MAX_ASK = 500;

export type CanvasChange =
  | { readonly call: "updateLine"; readonly lineId: string; readonly patch: { readonly text?: string; readonly shotNote?: string; readonly role?: PlanRole } }
  | { readonly call: "setShot"; readonly lineId: string; readonly shot: { readonly layout?: LayoutId; readonly shotNote?: string; readonly done?: boolean } }
  | { readonly call: "reorder"; readonly ids: readonly string[] }
  | { readonly call: "ask"; readonly text: string }
  | { readonly call: "playBeside" };

export type Checked = { readonly ok: true; readonly change: CanvasChange } | { readonly ok: false; readonly error: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const no = (error: string): Checked => ({ ok: false, error });
const ROLES: readonly PlanRole[] = ["hook", "line", "end"];

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  return extra === undefined ? null : extra;
}

function lineExists(state: ProjectVideoPlan | undefined, id: unknown): id is string {
  return typeof id === "string" && Boolean(state?.plan.lines.some((line) => line.id === id));
}

/** Is this one of the four calls, well formed, about this plan? */
export function checkCanvasCall(type: unknown, payload: unknown, state: ProjectVideoPlan | undefined): Checked {
  if (typeof type !== "string" || !(["updateLine", "setShot", "reorder", "ask", "playBeside"] as readonly string[]).includes(type)) return no("A canvas can only call updateLine, setShot, reorder, ask or playBeside.");
  if (!isRecord(payload)) return no("That call has no details.");
  const call = type as CanvasCall;
  if (call === "ask") {
    const extra = onlyKeys(payload, ["text"]);
    if (extra !== null) return no(`ask takes only text, not ${extra}.`);
    if (typeof payload.text !== "string" || !payload.text.trim()) return no("ask needs some words.");
    if (payload.text.length > MAX_ASK) return no(`ask takes at most ${MAX_ASK} characters.`);
    return { ok: true, change: { call, text: payload.text.trim() } };
  }
  if (call === "playBeside") return onlyKeys(payload, []) === null ? { ok: true, change: { call } } : no("playBeside takes nothing.");
  if (!state || !state.plan.lines.length) return no("This video has no lines yet.");
  if (call === "reorder") {
    const extra = onlyKeys(payload, ["ids"]);
    if (extra !== null) return no(`reorder takes only ids, not ${extra}.`);
    const ids = payload.ids;
    const have = state.plan.lines.map((line) => line.id);
    if (!Array.isArray(ids) || ids.length !== have.length || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length || !have.every((id) => ids.includes(id))) {
      return no(`reorder needs every one of the ${have.length} line ids once.`);
    }
    return { ok: true, change: { call, ids: ids as string[] } };
  }
  if (call === "updateLine") {
    const extra = onlyKeys(payload, ["id", "patch"]);
    if (extra !== null) return no(`updateLine takes an id and a patch, not ${extra}.`);
    if (!lineExists(state, payload.id)) return no("There is no line with that id.");
    const patch = payload.patch;
    if (!isRecord(patch) || !Object.keys(patch).length) return no("updateLine needs a patch with text, shotNote or role.");
    const bad = onlyKeys(patch, ["text", "shotNote", "role"]);
    if (bad !== null) return no(`A line has no field ${bad} a canvas can change.`);
    if (patch.text !== undefined && (typeof patch.text !== "string" || patch.text.length > MAX_LINE_TEXT)) return no(`text must be words, at most ${MAX_LINE_TEXT} characters.`);
    if (patch.shotNote !== undefined && (typeof patch.shotNote !== "string" || patch.shotNote.length > MAX_SHOT_NOTE)) return no(`shotNote must be words, at most ${MAX_SHOT_NOTE} characters.`);
    if (patch.role !== undefined && !ROLES.includes(patch.role as PlanRole)) return no("role must be hook, line or end.");
    return { ok: true, change: { call, lineId: payload.id, patch: patch as CanvasChange & object } as CanvasChange };
  }
  const extra = onlyKeys(payload, ["lineId", "shot"]);
  if (extra !== null) return no(`setShot takes a lineId and a shot, not ${extra}.`);
  if (!lineExists(state, payload.lineId)) return no("There is no line with that id.");
  const shot = payload.shot;
  if (!isRecord(shot) || !Object.keys(shot).length) return no("setShot needs a shot with layout, shotNote or done.");
  const bad = onlyKeys(shot, ["layout", "shotNote", "done"]);
  if (bad !== null) return no(`A shot has no field ${bad}.`);
  if (shot.layout !== undefined && !LAYOUT_IDS.includes(shot.layout as LayoutId)) return no(`layout must be one of ${LAYOUT_IDS.join(", ")}.`);
  if (shot.shotNote !== undefined && (typeof shot.shotNote !== "string" || shot.shotNote.length > MAX_SHOT_NOTE)) return no(`shotNote must be words, at most ${MAX_SHOT_NOTE} characters.`);
  if (shot.done !== undefined && typeof shot.done !== "boolean") return no("done must be true or false.");
  return { ok: true, change: { call, lineId: payload.lineId, shot: shot as CanvasChange & object } as CanvasChange };
}

/** The checklist key a line's own done tick is kept under (the shot list's ticks are by shot, these by line). */
export const lineDoneKey = (lineId: string) => `line:${lineId}`;
