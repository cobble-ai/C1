import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridgeTools } from "../../../../packages/agent-bridge/src/tools";
import { wordsFor } from "../agent-bridge/agent-work";
import { QUIET_MS, useAgentActivity } from "./agent-activity-store";

describe("agent activity", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useAgentActivity.setState({ current: null, last: null, byVersion: {}, working: {} });
  });
  afterEach(() => { vi.useRealTimers(); });
  const store = () => useAgentActivity.getState();

  it("says what a call is doing, then what it did, and which clip", () => {
    store().start("edit_trim", { clipId: "clip-1" }, "v1");
    expect(store().current).toMatchObject({ summary: "Trimming a clip", item: "clip-1", state: "running" });
    store().finish("Done. Clip clip-1 now starts at 1.00 s.", false, { moved: [{ id: "clip-2", from: 3 }], added: [], removed: [], captions: false, picture: false });
    expect(store().last).toMatchObject({ summary: "Trimmed a clip", item: "clip-2", state: "done" });
  });

  it("says why a call was not done", () => {
    store().start("edit_keep", {}, "v1");
    store().finish("Not done. Pass ranges.", true);
    expect(store().last).toMatchObject({ state: "not-done", reason: "Not done. Pass ranges." });
  });

  it("keeps each version's work apart, and forgets a version that has gone quiet", () => {
    store().start("edit_pace", {}, "v2");
    store().finish("Done.", false);
    vi.advanceTimersByTime(QUIET_MS - 1000);
    store().start("edit_captions", {}, "v3");
    expect(Object.keys(store().byVersion)).toEqual(["v2", "v3"]);
    vi.advanceTimersByTime(QUIET_MS);
    expect(store().working).toEqual({ v3: "Working on the captions…" });
  });

  it("remembers the off switch", () => {
    store().setAnimate(false);
    expect(localStorage.getItem("cobble-agent-animations")).toBe("off");
    store().setAnimate(true);
  });

  it("has plain words for every tool", () => {
    for (const tool of bridgeTools) expect(wordsFor(tool.name).doing, tool.name).not.toBe("Working");
  });
});
