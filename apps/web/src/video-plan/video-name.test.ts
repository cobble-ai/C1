import { describe, expect, it } from "vitest";
import { makePlanLine, type VideoPlan } from "@openreel/core";
import { isDefaultName, nameFromPlan, shortName } from "./video-name";

const plan = (brief: Record<string, string> | undefined, hook: string): VideoPlan => ({
  id: "p", version: 1, source: "written", updatedAt: 1,
  ...(brief ? { brief } : {}),
  lines: [makePlanLine({ id: "h", role: "hook", text: hook, layout: "face-close" }), makePlanLine({ id: "e", role: "end", text: "Bye.", layout: "face-close" })],
} as unknown as VideoPlan);

describe("nameFromPlan", () => {
  it("names the video by its angle", () => {
    expect(nameFromPlan(plan({ angle: "Sixteen days from nothing to shipped, and what I skipped" }, "I built it."))).toBe("Sixteen days from nothing");
  });
  it("reads the brief as it is saved, { text, by }", () => {
    expect(nameFromPlan(plan({ angle: { text: "Sixteen days, told as a countdown", by: "person" } } as never, "x"))).toBe("Sixteen days");
  });

  it("falls back to the hook's first sentence, without the full stop", () => {
    expect(nameFromPlan(plan(undefined, "Four months ago, I left school to build an app. Tomorrow, I'll find out."))).toBe("I left school");
  });
  it.each([
    ["A customer emailed at 3 am and it made me rethink refunds", "Customer emailed at 3 am"],
    ["So today I built a tiny app for my flatmate", "I built a tiny app"],
    ["Every single thing I have ever learned", "Every single thing I have"],
    ["my flatmate", "My flatmate"],
    ["Cheesy Carl vs my app", "Cheesy Carl vs my app"],
    ["What broke this week?", "What broke this week?"],
    ["I left my job to [do what?], because it was boring", "I left my job"],
    ["login", "Login"],
    ["…", ""],
  ])("%s", (words, name) => { expect(shortName(words)).toBe(name); });
  it("never more than five words, never ending on a word that hangs", () => {
    for (const words of ["a ".repeat(10) + "really long angle that keeps going", "I went to the shop to buy a new camera for the video", "Every single thing I have ever learned about it"]) {
      const name = shortName(words).split(" ");
      expect(name.length).toBeLessThanOrEqual(5);
      expect(name.at(-1)).not.toMatch(/^(the|to|of|for|about)$/);
    }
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
