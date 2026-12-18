/**
 * The web side of the video plan: read it from the open project, and change it only through
 * plan/* actions, grouped so one request is one undo step on the shared history.
 */
import { useProjectStore } from "../stores/project-store";
import type { Action, ActionResult, ProjectVideoPlan } from "@openreel/core";

export function planState(): ProjectVideoPlan | undefined {
  return useProjectStore.getState().project.videoPlan;
}

/** The open project's video plan state (re-renders when it changes). */
export function useVideoPlan(): ProjectVideoPlan | undefined {
  return useProjectStore((s) => s.project.videoPlan);
}

let seq = 0;
export function planAction(type: string, params: Record<string, unknown>): Action {
  return { type, id: `plan-${Date.now().toString(36)}-${(++seq).toString(36)}`, timestamp: Date.now(), params };
}

/**
 * Runs actions in order as one undo step. Stops at the first that fails and returns its result;
 * the ones before it stay applied (and undo together).
 */
export async function runPlanActions(description: string, actions: readonly Action[]): Promise<ActionResult> {
  const store = useProjectStore.getState();
  if (actions.length === 0) return { success: true, actionId: "" };
  store.beginHistoryGroup(description);
  try {
    let last: ActionResult = { success: true, actionId: "" };
    for (const action of actions) {
      last = await useProjectStore.getState().executeAction(action);
      if (!last.success) return last;
    }
    return last;
  } finally {
    useProjectStore.getState().endHistoryGroup();
  }
}

export const runPlanAction = (description: string, type: string, params: Record<string, unknown>) =>
  runPlanActions(description, [planAction(type, params)]);
