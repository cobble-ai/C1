import { describe, expect, it } from "vitest";
import { makePlanLine, type VideoPlan } from "@openreel/core";
import { isDefaultName, nameFromPlan } from "./video-name";

const plan = (brief: Record<string, string> | undefined, hook: string): VideoPlan => ({
  id: "p", version: 1, source: "written", updatedAt: 1,
  ...(brief ? { brief } : {}),
  lines: [makePlanLine({ id: "h", role: "hook", text: hook, layout: "face-close" }), makePlanLine({ id: "e", role: "end", text: "Bye.", layout: "face-close" })],
} as unknown as VideoPlan);

describe("nameFromPlan", () => {
  it("names the video by its angle", () => {
    expect(nameFromPlan(plan({ angle: "Sixteen days from nothing to shipped, and what I skipped" }, "I built it."))).toBe("Sixteen days from nothing to shipped, and what I skipped");
  });
  it("reads the brief as it is saved, { text, by }", () => {
    expect(nameFromPlan(plan({ angle: { text: "Sixteen days, told as a countdown", by: "person" } } as never, "x"))).toBe("Sixteen days, told as a countdown");
  });

  it("falls back to the hook's first sentence, without the full stop", () => {
    expect(nameFromPlan(plan(undefined, "Four months ago, I left school to build an app. Tomorrow, I'll find out."))).toBe("Four months ago, I left school to build an app");
  });
  it("shortens a long name at a word", () => {
    const name = nameFromPlan(plan({ angle: "a ".repeat(10) + "really long angle that keeps going well past what fits on a card" }, "x"));
    expect(name.length).toBeLessThanOrEqual(61);
    expect(name.endsWith("…")).toBe(true);
  });
  it("has nothing for an empty plan", () => {
    expect(nameFromPlan(undefined)).toBe("");
    expect(nameFromPlan(plan(undefined, ""))).toBe("");
  });
  it("knows a default name", () => {
    expect(isDefaultName("Untitled video", ["Untitled video"])).toBe(true);
    expect(isDefaultName("My launch", ["Untitled video"])).toBe(false);
  });
});
