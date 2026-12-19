import { describe, expect, it } from "vitest";
import { EMPTY_FACTS, NEXT_ACTION, pathSteps, projectStage, showsPath, stepsDone, STEP_IDS, type StageFacts, type Stage } from "./project-stage";
import type { JourneyStart } from "../services/journey";

const facts = (over: Partial<StageFacts>): StageFacts => ({ ...EMPTY_FACTS, ...over });

/** The rule, written out once more in words, so every combination below is checked against it. */
function expected(f: StageFacts): Stage {
  if (f.exported) return "exported";
  if (f.tagged > 0 || f.timelineClips > 0) return "editing";
  if (f.clips > 0) return "ready-to-cut";
  const start = f.start ?? (f.lines > 0 ? "plan" : "blank");
  if (f.lines > 0 && (f.scriptDone || start !== "plan")) return "needs-clips";
  return start === "blank" ? "editing" : "planning";
}

describe("projectStage", () => {
  it("gives the stage for every combination of what exists", () => {
    const starts: Array<JourneyStart | undefined> = [undefined, "plan", "filmed", "blank", "sample"];
    let checked = 0;
    for (const lines of [0, 3])
      for (const clips of [0, 2])
        for (const matched of [0, 2])
          for (const tagged of [0, 4])
            for (const timelineClips of [0, 4])
              for (const openChecks of [0, 2])
                for (const exported of [false, true])
                  for (const scriptDone of [false, true])
                    for (const start of starts) {
                      const f = facts({ lines, clips, matched, tagged, timelineClips, openChecks, exported, scriptDone, start });
                      expect(projectStage(f), JSON.stringify(f)).toBe(expected(f));
                      checked += 1;
                    }
    expect(checked).toBe(2 ** 8 * starts.length);
  });

  it("walks a plan-first video through every stage and its one button", () => {
    const path: Array<[Partial<StageFacts>, Stage, string]> = [
      [{ start: "plan" }, "planning", "script"],
      [{ start: "plan", lines: 4 }, "planning", "script"],
      [{ start: "plan", lines: 4, scriptDone: true }, "needs-clips", "add-clips"],
      [{ start: "plan", lines: 4, scriptDone: true, clips: 5, matched: 4 }, "ready-to-cut", "make-cut"],
      [{ start: "plan", lines: 4, scriptDone: true, clips: 5, matched: 4, tagged: 6, timelineClips: 8 }, "editing", "open"],
      [{ start: "plan", lines: 4, scriptDone: true, clips: 5, matched: 4, tagged: 6, timelineClips: 8, exported: true }, "exported", "plan-next"],
    ];
    for (const [over, stage, action] of path) {
      expect(projectStage(facts(over))).toBe(stage);
      expect(NEXT_ACTION[stage]).toBe(action);
    }
  });

  it("a plan pasted into a blank editor only needs its clips", () => {
    expect(projectStage(facts({ start: "blank", lines: 3 }))).toBe("needs-clips");
  });

  it("a filmed video with no plan is ready to cut; a blank editor is editing", () => {
    expect(projectStage(facts({ start: "filmed", clips: 3 }))).toBe("ready-to-cut");
    expect(projectStage(facts({ start: "blank" }))).toBe("editing");
    expect(projectStage(facts({}))).toBe("editing");
  });
});

describe("the path bar", () => {
  it("plan-first: every step not done yet is to do, never optional", () => {
    const steps = pathSteps(facts({ start: "plan", lines: 3 }), "plan");
    expect(steps.map((s) => s.id)).toEqual([...STEP_IDS]);
    expect(steps.map((s) => s.state)).toEqual(["current", "todo", "todo", "todo", "todo", "todo", "todo"]);
  });

  it("plan-first after the script: Plan is ticked and can be gone back to", () => {
    const steps = pathSteps(facts({ start: "plan", lines: 3, scriptDone: true }), "film");
    expect(steps.find((s) => s.id === "plan")).toEqual({ id: "plan", state: "done", done: true });
    expect(steps.find((s) => s.id === "film")?.state).toBe("current");
  });

  it("I've filmed it: Plan and Film are optional, not missing", () => {
    const steps = pathSteps(facts({ start: "filmed" }), "clips");
    expect(steps.find((s) => s.id === "plan")?.state).toBe("optional");
    expect(steps.find((s) => s.id === "film")?.state).toBe("optional");
    expect(steps.find((s) => s.id === "check-plan")?.state).toBe("todo");
  });

  it("I've filmed it with clips and a pasted plan: Plan and Film are ticked", () => {
    const steps = pathSteps(facts({ start: "filmed", clips: 4, lines: 3, matched: 3 }), "check-plan");
    expect(steps.filter((s) => s.state === "done").map((s) => s.id)).toEqual(["plan", "film", "clips"]);
  });

  it("the whole way: the cut, its check and the export tick in turn", () => {
    const built = facts({ start: "plan", lines: 3, scriptDone: true, clips: 4, matched: 3, tagged: 3, timelineClips: 3, openChecks: 2 });
    expect(stepsDone(built)["check-cut"]).toBe(false);
    expect(stepsDone({ ...built, openChecks: 0 })["check-cut"]).toBe(true);
    expect(stepsDone({ ...built, exported: true })).toEqual({ plan: true, film: true, clips: true, "check-plan": true, cut: true, "check-cut": true, export: true });
  });

  it("a blank editor shows no path bar until it has a plan", () => {
    expect(showsPath(facts({ start: "blank", timelineClips: 3 }))).toBe(false);
    expect(showsPath(facts({ start: "blank", lines: 2 }))).toBe(true);
    expect(showsPath(facts({ start: "filmed" }))).toBe(true);
    expect(showsPath(facts({ start: "sample" }))).toBe(true);
  });
});
