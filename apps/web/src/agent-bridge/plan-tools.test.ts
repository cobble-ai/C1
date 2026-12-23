import { PLAN_MATCH_TOOLS } from "./plan-match-tools";
import { CHECK_TOOLS } from "./check-tools";
import { describe, expect, it } from "vitest";
import { bridgeTools } from "../../../../packages/agent-bridge/src/tools";
import { PLAN_LAYOUTS } from "../../../../packages/agent-bridge/src/tools-plan";
import { LAYOUT_IDS, emptyPlanState, emptyVideoPlan, makePlanLine, type ProjectVideoPlan } from "@openreel/core";
import { describePlan, PLAN_EDIT_TOOLS, PLAN_TOOLS } from "./plan-tools";

describe("the plan tools agree with the editor", () => {
  it("offer exactly the layouts the plan has", () => {
    expect([...PLAN_LAYOUTS]).toEqual([...LAYOUT_IDS]);
  });

  it("are all handled by the page, and every tool the page handles here is offered", () => {
    const offered = bridgeTools.map((t) => t.name).filter((name) => (/^(plan_|script_)/.test(name) || name === "read_past_videos" || name === "ask_tiny_question" || name === "set_brief" || name === "offer_angles" || name === "offer_formats" || name === "standing_asks") && !PLAN_MATCH_TOOLS.has(name) && !CHECK_TOOLS.has(name));
    expect([...PLAN_TOOLS].sort()).toEqual([...offered].sort());
  });

  it("plan_check is offered read-only and handled by the check module", () => {
    const tool = bridgeTools.find((t) => t.name === "plan_check");
    expect(tool?.readOnly).toBe(true);
    expect(CHECK_TOOLS.has("plan_check")).toBe(true);
  });

  it("agree about which tools change the plan", () => {
    const writes = bridgeTools.filter((t) => PLAN_TOOLS.has(t.name) && !t.readOnly).map((t) => t.name);
    expect([...PLAN_EDIT_TOOLS].sort()).toEqual(writes.sort());
  });
});

describe("plan_read", () => {
  const withLines = (): ProjectVideoPlan => ({
    ...emptyPlanState({
      ...emptyVideoPlan("written"),
      lines: [
        makePlanLine({ role: "hook", text: "Hello there", editedByPerson: true }, "a"),
        makePlanLine({ text: "Second", layout: "screen-only", shotNote: "the timeline" }, "b"),
        makePlanLine({ role: "end", text: "Bye" }, "c"),
      ],
    }),
  });

  it("says there is no plan, and what to do", () => {
    expect(describePlan(undefined)).toContain("no plan yet");
    expect(describePlan(emptyPlanState(emptyVideoPlan()))).toContain("plan_set");
  });

  it("lists each line with its label, id, layout and note, and marks the person's own", () => {
    const text = describePlan(withLines());
    expect(text).toContain("3 lines");
    expect(text).toMatch(/Hook \[a\] face-close \| “Hello there” \| .*editedByPerson true/);
    expect(text).toMatch(/1 \[b\] screen-only \| “Second” \| shot: the timeline/);
    expect(text).toMatch(/End \[c\] face-close \| “Bye”$/m);
    expect(text).toContain("No clips are matched");
    expect(text).toContain("No open decisions.");
  });
});
