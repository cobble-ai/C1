import { describe, expect, it } from "vitest";
import { useAgentActivity } from "./agent-activity-store";

describe("agent activity", () => {
  it("shows the work, then the end, without keeping the highlight", () => {
    useAgentActivity.getState().start("edit_volume", { clipId: "c1" });
    expect(useAgentActivity.getState().current?.summary).toMatch(/edit volume/);
    expect(useAgentActivity.getState().highlight).toEqual(["c1"]);
    useAgentActivity.getState().finish("Done. Volume is 0.4.", false);
    expect(useAgentActivity.getState().current).toBeNull();
    expect(useAgentActivity.getState().last?.state).toBe("done");
    expect(useAgentActivity.getState().highlight).toEqual([]);
  });
});
