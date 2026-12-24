import { beforeEach, describe, expect, it } from "vitest";
import { emptyPlanState, emptyVideoPlan, makePlanLine } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { planAction, planState, runPlanActions } from "../video-plan/plan-commands";
import { canvasesNow, createCanvas, resetCanvasSteps } from "../video-plan/canvas/canvas-store";
import { useStandingAsks } from "../video-plan/standing-asks";
import { checkpointOf, handEditsSince, resetCheckpoints, restoreCheckpoint, saveCheckpoint, snapshotNow } from "./checkpoints";

/** Prompt 24: a message's checkpoint is everything the agent can change, and it comes back whole. */
const lines = (...texts: string[]) => emptyPlanState({ ...emptyVideoPlan("written"), lines: texts.map((text, i) => makePlanLine({ role: i === 0 ? "hook" : "line", text }, `l${i}`)) }).plan;
const words = () => planState()?.plan.lines.map((line) => line.text);

beforeEach(async () => {
  localStorage.clear();
  resetCheckpoints();
  resetCanvasSteps();
  useProjectStore.setState({ hasOpenProject: true });
  const { planCanvases: _c, videoPlan: _p, ...project } = useProjectStore.getState().project;
  useProjectStore.setState({ project });
  useProjectStore.getState().actionExecutor.getHistory().replaceStacks([], []);
  useStandingAsks.setState({ byProject: {} });
  await runPlanActions("Test plan", [planAction("plan/set", { plan: lines("Carl told me to fix it", "So I did"), matches: [] })]);
});

describe("chat checkpoints", () => {
  it("save the plan, the views and the standing asks, and put them back", async () => {
    const projectId = useProjectStore.getState().project.id;
    useStandingAsks.getState().add(projectId, "storyboards in a view", "shots");
    saveCheckpoint("run-1");
    // The agent's turn: a new script, a view, the ask done.
    await runPlanActions("Agent", [planAction("plan/set", { plan: lines("A new hook", "A new line", "An end"), matches: [] })]);
    createCanvas({ template: "storyboard" });
    useStandingAsks.getState().done(projectId, useStandingAsks.getState().byProject[projectId][0].id);
    expect(words()).toEqual(["A new hook", "A new line", "An end"]);
    expect(canvasesNow()).toHaveLength(1);

    restoreCheckpoint(checkpointOf("run-1")!);
    expect(words()).toEqual(["Carl told me to fix it", "So I did"]);
    expect(canvasesNow()).toHaveLength(0);
    expect(useStandingAsks.getState().byProject[projectId].map((ask) => ask.done ?? false)).toEqual([false]);
  });

  it("restore the cut's undo steps with it, so undo after going back is the undo from then", async () => {
    const before = useProjectStore.getState().actionExecutor.getHistory().getHistoryEntries().length;
    saveCheckpoint("run-2");
    await runPlanActions("Agent", [planAction("plan/updateLine", { lineId: "l1", patch: { text: "Changed" } })]);
    expect(useProjectStore.getState().actionExecutor.getHistory().getHistoryEntries().length).toBe(before + 1);
    restoreCheckpoint(checkpointOf("run-2")!);
    expect(useProjectStore.getState().actionExecutor.getHistory().getHistoryEntries().length).toBe(before);
    expect(words()).toEqual(["Carl told me to fix it", "So I did"]);
  });

  it("outlive a reload for the plan (without the cut), and count the person's own edits since", async () => {
    saveCheckpoint("run-3");
    resetCheckpoints();
    const kept = checkpointOf("run-3")!;
    expect(kept.cut).toBeUndefined();
    expect(kept.plan?.plan.lines.map((line) => line.text)).toEqual(["Carl told me to fix it", "So I did"]);
    // Two edits by hand and one by the agent (its calls are grouped as agent-<run>).
    await runPlanActions("Type a line", [planAction("plan/updateLine", { lineId: "l0", patch: { text: "Mine" } })]);
    await runPlanActions("Type a line", [planAction("plan/updateLine", { lineId: "l1", patch: { text: "Mine too" } })]);
    const store = useProjectStore.getState();
    store.beginHistoryGroup("Agent request", "agent-run-9");
    await store.executeAction(planAction("plan/updateLine", { lineId: "l1", patch: { text: "The agent's" } }));
    useProjectStore.getState().endHistoryGroup();
    expect(handEditsSince(kept)).toBe(2);
    expect(snapshotNow(false).undoDepth).toBeGreaterThan(kept.undoDepth);
  });
});
