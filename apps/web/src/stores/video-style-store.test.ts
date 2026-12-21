import { beforeEach, describe, expect, it } from "vitest";
import { useStyleStore } from "./style-store";
import { NO_STYLE, resetVideoStyle, styleChangeContext, syncVideoStyle, useVideoStyle, videoStyle, videoStyleId } from "./video-style-store";

describe("styles per video (prompt 20, part 5)", () => {
  let calm = "";
  let loud = "";
  beforeEach(() => {
    localStorage.clear();
    resetVideoStyle();
    useStyleStore.setState({ styles: [], activeId: null });
    calm = useStyleStore.getState().create("Calm").id;
    loud = useStyleStore.getState().create("Loud").id;
    useStyleStore.getState().setActive(calm);
  });

  it("a new video starts with the active style until anything is picked", () => {
    expect(videoStyleId("v1")).toBe(calm);
    expect(videoStyle("v1")?.name).toBe("Calm");
  });

  it("a pick applies to that video only, and the last pick is remembered for new videos", () => {
    useVideoStyle.getState().pick("v1", loud);
    expect(videoStyleId("v1")).toBe(loud);
    useVideoStyle.getState().pick("v2", NO_STYLE);
    expect(videoStyle("v2")).toBeNull();
    // v1 keeps its own; a brand-new video gets the last pick.
    expect(videoStyleId("v1")).toBe(loud);
    expect(videoStyleId("v3")).toBe(NO_STYLE);
    // Opening v1 again makes its style the active one (what the first cut and script rules read).
    syncVideoStyle("v1");
    expect(useStyleStore.getState().activeId).toBe(loud);
    syncVideoStyle("v2");
    expect(useStyleStore.getState().activeId).toBeNull();
  });

  it("the agent is told once per change", () => {
    expect(styleChangeContext("v1")).toBeNull();
    useVideoStyle.getState().pick("v1", loud);
    expect(styleChangeContext("v1")).toContain("“Loud”");
    expect(styleChangeContext("v2")).toBeNull();
    useVideoStyle.getState().told("v1");
    expect(styleChangeContext("v1")).toBeNull();
    useVideoStyle.getState().pick("v1", NO_STYLE);
    expect(styleChangeContext("v1")).toContain("No style");
  });

  it("a deleted style falls back to the last pick, then the active style", () => {
    useVideoStyle.getState().pick("v1", loud);
    useStyleStore.getState().remove(loud);
    useStyleStore.getState().setActive(calm);
    useVideoStyle.setState({ last: null });
    expect(videoStyleId("v1")).toBe(calm);
  });
});
