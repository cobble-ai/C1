import { describe, expect, it } from "vitest";
import type { AgentRequest } from "../stores/agent-activity-store";
import { allStepsDone, firstRunSteps, hasRememberedCut, isFirstCut } from "./first-run";

const call = (tool: string, state: AgentRequest["state"], change?: Partial<NonNullable<AgentRequest["change"]>>): AgentRequest => ({
  tool, state, versionId: "v1", summary: "", area: "timeline",
  change: change ? { moved: [], added: [], removed: [], captions: false, picture: false, ...change } : undefined,
});

describe("first-run steps", () => {
  it("maps what was seen to the three steps", () => {
    expect(firstRunSteps({ agent: true, footage: false, cut: false })).toEqual({ agent: true, sample: false, cut: false });
    expect(allStepsDone({ agent: true, footage: true, cut: false })).toBe(false);
    expect(allStepsDone({ agent: true, footage: true, cut: true })).toBe(true);
  });

  it("knows a first cut when it sees one", () => {
    expect(isFirstCut(null)).toBe(false);
    expect(isFirstCut(call("mark_first_cut", "done"))).toBe(true);
    expect(isFirstCut(call("apply_style", "done"))).toBe(true);
    expect(isFirstCut(call("mark_first_cut", "not-done"))).toBe(false);
    expect(isFirstCut(call("edit_keep", "running", { removed: ["a"] }))).toBe(false);
    expect(isFirstCut(call("edit_keep", "done", { removed: ["a"] }))).toBe(true);
    expect(isFirstCut(call("edit_cut", "done", { moved: [{ id: "a", from: 2 }] }))).toBe(true);
    // Only captions or a title: the footage is not cut yet.
    expect(isFirstCut(call("edit_captions", "done", { captions: true, picture: true }))).toBe(false);
    expect(isFirstCut(call("read_timeline", "done"))).toBe(false);
  });

  it("finds a remembered first cut for the project only", () => {
    const baselines = { "p1:v1": {}, "p10:v1": {} };
    expect(hasRememberedCut(baselines, "p1")).toBe(true);
    expect(hasRememberedCut({ "p10:v1": {} }, "p1")).toBe(false);
    expect(hasRememberedCut(baselines, "")).toBe(false);
  });
});
