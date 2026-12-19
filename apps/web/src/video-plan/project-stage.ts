/**
 * Where a video is on its way through Cobble: the single source of truth for Home's stage label and button, the path
 * bar, and the end screen. Worked out only from what exists (the plan's lines, clips, matches, a cut built from the
 * plan, the check's open items, an export) plus how the video started.
 */
import type { JourneyStart } from "../services/journey";

export type Stage = "planning" | "needs-clips" | "ready-to-cut" | "editing" | "exported";

export interface StageFacts {
  /** Lines in the plan. */
  lines: number;
  /** Clips in the library. */
  clips: number;
  /** Plan lines that have a clip saying them. */
  matched: number;
  /** Clips on the timeline that carry a plan line (a cut built from the plan). */
  tagged: number;
  /** Clips on the timeline. */
  timelineClips: number;
  /** Open plan check items (0 when unknown). */
  openChecks: number;
  /** An export finished. */
  exported: boolean;
  /** The person said the script is done and went to Film. */
  scriptDone: boolean;
  /** How it started; unknown for videos made before prompt 13. */
  start?: JourneyStart;
}

export const EMPTY_FACTS: StageFacts = { lines: 0, clips: 0, matched: 0, tagged: 0, timelineClips: 0, openChecks: 0, exported: false, scriptDone: false };

/** How a video started, guessed for the ones made before this was recorded. */
export function startOf(facts: StageFacts): JourneyStart {
  if (facts.start) return facts.start;
  if (facts.lines > 0 && facts.clips === 0) return "plan";
  if (facts.lines > 0) return "filmed";
  return "blank";
}

export function projectStage(facts: StageFacts): Stage {
  if (facts.exported) return "exported";
  if (facts.tagged > 0 || facts.timelineClips > 0) return "editing";
  if (facts.clips > 0) return "ready-to-cut";
  // A plan-first video is still being planned until the person says the script is ready; a plan made anywhere else
  // (pasted in a blank editor, written by the agent there) is ready, so it only needs its clips.
  if (facts.lines > 0 && (facts.scriptDone || startOf(facts) !== "plan")) return "needs-clips";
  if (startOf(facts) === "blank") return "editing";
  return "planning";
}

/** The stage's label, in English (screens translate it). */
export const STAGE_LABEL: Record<Stage, string> = {
  planning: "Planning",
  "needs-clips": "Needs clips",
  "ready-to-cut": "Ready to cut",
  editing: "Editing",
  exported: "Exported",
};

/** Where the one next-step button goes. */
export type NextAction = "script" | "add-clips" | "make-cut" | "open" | "plan-next";

export const NEXT_ACTION: Record<Stage, NextAction> = {
  planning: "script",
  "needs-clips": "add-clips",
  "ready-to-cut": "make-cut",
  editing: "open",
  exported: "plan-next",
};

export const NEXT_LABEL: Record<NextAction, string> = {
  script: "Continue the script",
  "add-clips": "Add clips",
  "make-cut": "Make the cut",
  open: "Open",
  "plan-next": "Plan the next video",
};

export type StepId = "plan" | "film" | "clips" | "check-plan" | "cut" | "check-cut" | "export";
export const STEP_IDS: readonly StepId[] = ["plan", "film", "clips", "check-plan", "cut", "check-cut", "export"];

export const STEP_LABEL: Record<StepId, string> = {
  plan: "Plan",
  film: "Film",
  clips: "Clips",
  "check-plan": "Check the plan",
  cut: "Cut",
  "check-cut": "Check the cut",
  export: "Export",
};

export type StepState = "done" | "current" | "todo" | "optional";

export interface PathStep {
  id: StepId;
  state: StepState;
  /** Finished steps can be gone back to. */
  done: boolean;
}

/** Whether each step is finished, from what exists. */
export function stepsDone(facts: StageFacts): Record<StepId, boolean> {
  const cut = facts.tagged > 0;
  return {
    plan: facts.lines > 0 && (facts.scriptDone || facts.clips > 0),
    film: facts.clips > 0,
    clips: facts.clips > 0 && facts.lines > 0 && (facts.matched > 0 || cut),
    "check-plan": cut,
    cut: cut || facts.timelineClips > 0,
    "check-cut": facts.exported || (cut && facts.openChecks === 0),
    export: facts.exported,
  };
}

/** No path bar for a blank editor until it has a plan. */
export function showsPath(facts: StageFacts): boolean {
  return startOf(facts) !== "blank" || facts.lines > 0;
}

/**
 * The path bar's steps. The current step is the screen the person is on. A video that started with "I've filmed it"
 * (or the sample) shows Plan and Film as optional, never as missing.
 */
export function pathSteps(facts: StageFacts, current: StepId): PathStep[] {
  const done = stepsDone(facts);
  const filmedFirst = startOf(facts) === "filmed" || startOf(facts) === "sample";
  return STEP_IDS.map((id) => {
    if (id === current) return { id, state: "current", done: done[id] };
    if (done[id]) return { id, state: "done", done: true };
    if (filmedFirst && (id === "plan" || id === "film")) return { id, state: "optional", done: false };
    return { id, state: "todo", done: false };
  });
}
