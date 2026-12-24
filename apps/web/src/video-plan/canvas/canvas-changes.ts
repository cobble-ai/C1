/**
 * A checked canvas call, made real: each is an ordinary plan action, one step on the editor's undo (the same undo as
 * the Script and Plan screens), so a change from a canvas undoes like any other. `ask` puts words in the chat box for
 * the person to send; a canvas never talks to Claude by itself.
 */
import { create } from "zustand";
import type { ActionResult } from "@openreel/core";
import { useProjectStore } from "../../stores/project-store";
import { planAction, planState, runPlanActions } from "../plan-commands";
import { reorderLines, setLineLayout } from "../plan-choices";
import { checkCanvasCall, lineDoneKey, type CanvasChange } from "./canvas-validate";
import type { CanvasReply } from "./canvas-types";

/** Words a canvas asked to put in the chat box (the box shows them; the person sends). */
export const useCanvasAsk = create<{ fill: { text: string; n: number } | null; put: (text: string) => void }>((set, get) => ({
  fill: null,
  put: (text) => set({ fill: { text, n: (get().fill?.n ?? 0) + 1 } }),
}));

const done = (result: ActionResult): CanvasReply => (result.success ? { ok: true } : { ok: false, error: result.error?.message ?? "That did not change." });

export async function applyCanvasChange(change: CanvasChange): Promise<CanvasReply> {
  if (change.call === "ask") {
    useCanvasAsk.getState().put(change.text);
    return { ok: true };
  }
  if (change.call === "playBeside") {
    // The cut plays in the editor, so that is where the two play together. Lazy: the player reaches the editor.
    const { useBeside } = await import("../../components/video-plan/check/BesideLast");
    useBeside.getState().show();
    window.location.hash = `#/project/${encodeURIComponent(useProjectStore.getState().project.id)}`;
    return { ok: true };
  }
  if (change.call === "reorder") return done(await reorderLines(change.ids));
  if (change.call === "updateLine") {
    const { text, shotNote, role } = change.patch;
    const line = planState()?.plan.lines.find((l) => l.id === change.lineId);
    const patch: Record<string, unknown> = {};
    if (text !== undefined && text !== line?.text) Object.assign(patch, { text, editedByPerson: true });
    if (shotNote !== undefined && shotNote !== (line?.shotNote ?? "")) patch.shotNote = shotNote;
    if (role !== undefined && role !== line?.role) patch.role = role;
    if (!Object.keys(patch).length) return { ok: true };
    return done(await runPlanActions("Change a line in a view", [planAction("plan/updateLine", { lineId: change.lineId, patch })]));
  }
  const { layout, shotNote, done: tick } = change.shot;
  const line = planState()?.plan.lines.find((l) => l.id === change.lineId);
  if (layout !== undefined && layout !== line?.layout) {
    const result = await setLineLayout(change.lineId, layout);
    if (!result.success) return done(result);
  }
  if (shotNote !== undefined && shotNote !== (line?.shotNote ?? "")) {
    const result = await runPlanActions("Change a shot note in a view", [planAction("plan/updateLine", { lineId: change.lineId, patch: { shotNote } })]);
    if (!result.success) return done(result);
  }
  if (tick !== undefined) {
    const checklist = { ...(planState()?.checklist ?? {}) };
    if (tick) checklist[lineDoneKey(change.lineId)] = true;
    else delete checklist[lineDoneKey(change.lineId)];
    return done(await runPlanActions(tick ? "Tick a line as filmed" : "Untick a line", [planAction("plan/setState", { patch: { checklist } })]));
  }
  return { ok: true };
}

/**
 * The whole door: check, then (only with a person's recent click or key in the page, for a change to the plan) apply.
 * A canvas's script cannot fake that: the browser sets it, and only for a real gesture.
 */
export async function handleCanvasCall(type: unknown, payload: unknown, gesture: boolean): Promise<CanvasReply> {
  const checked = checkCanvasCall(type, payload, planState());
  if (!checked.ok) return { ok: false, error: checked.error };
  if (!gesture) return { ok: false, error: "A view changes the plan only when you click or type in it." };
  return applyCanvasChange(checked.change);
}
