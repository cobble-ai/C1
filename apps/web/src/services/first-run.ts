import type { AgentRequest } from "../stores/agent-activity-store";

/** The setup screen: shown under `pnpm cobble` until its three steps are done once, then never again. */
const KEY = "cobble-first-run-done";

export function firstRunDone(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function finishFirstRun(): void {
  try { localStorage.setItem(KEY, "1"); } catch { /* shown again next time */ }
}

/** Started by `pnpm cobble` (or a test that asks for it), and not done yet. */
export function firstRunDue(): boolean {
  const wanted = import.meta.env?.VITE_COBBLE === "1" || new URLSearchParams(window.location.search).has("firstRun");
  return wanted && !firstRunDone();
}

export type FirstRunStep = "agent" | "sample" | "cut";
export const FIRST_RUN_STEPS: readonly FirstRunStep[] = ["agent", "sample", "cut"];

/** What the screen has seen so far. Each step is done once its fact has been seen, and stays done. */
export interface FirstRunSeen {
  /** An agent was connected to the bridge. */
  agent: boolean;
  /** A project with footage in it (the sample shoot, or the person's own clips) is open. */
  footage: boolean;
  /** The agent's first cut is on the timeline. */
  cut: boolean;
}

export function firstRunSteps(seen: FirstRunSeen): Record<FirstRunStep, boolean> {
  return { agent: seen.agent, sample: seen.footage, cut: seen.cut };
}

export function allStepsDone(seen: FirstRunSeen): boolean {
  const steps = firstRunSteps(seen);
  return FIRST_RUN_STEPS.every((step) => steps[step]);
}

/**
 * Whether an agent call put a first cut on the timeline: the agent said the first cut is done
 * (mark_first_cut, or apply_style, which remembers it), or a call that worked moved or removed
 * pieces of footage on the cut that is on screen.
 */
export function isFirstCut(request: AgentRequest | null | undefined): boolean {
  if (!request || request.state !== "done") return false;
  if (request.tool === "mark_first_cut" || request.tool === "apply_style") return true;
  const change = request.change;
  return Boolean(change && (change.removed.length > 0 || change.moved.length > 0));
}

/** A first cut remembered for this project (by mark_first_cut or apply_style), from this or an earlier visit. */
export function hasRememberedCut(baselines: Record<string, unknown>, projectId: string): boolean {
  return Boolean(projectId) && Object.keys(baselines).some((key) => key.startsWith(`${projectId}:`));
}
