import { describe, expect, it } from "vitest";
import { ActionExecutor } from "../actions/action-executor";
import { ActionHistory } from "../actions/action-history";
import type { Action } from "../types/actions";
import type { Project } from "../types/project";
import { briefAllowsLines, briefPatchProblem, briefProblem, describeBrief, naturalStage, nextBrief, stageDone, type PlanBrief } from "./plan-brief";
import { compareCutToPlan } from "./plan-check";
import { formatCobblePlan, parseCobbleRows, findCobblePlanBlock } from "./plan-format";
import { parsePlanText } from "./plan-parse";
import { makePlanLine, migrateVideoPlanState, validateVideoPlan } from "./plan-state";
import { VIDEO_PLAN_SCHEMA_VERSION, type ProjectVideoPlan, type VideoPlan } from "./plan-types";
import "./plan-actions";

const person = (text: string) => ({ text, by: "person" as const });
const claude = (text: string) => ({ text, by: "claude" as const });

const STORY = "i just launched and there's this guy called cheesy carl who messaged me saying my app makes boring edits.";

describe("nextBrief: the stage follows the choices", () => {
  it("starts at Angle with the story, moves to Format once an angle is picked, then to Script", () => {
    const a = nextBrief(undefined, { story: person(STORY) }, 0);
    expect(a).toMatchObject({ stage: "angle", reached: "angle", story: { text: STORY, by: "person" } });
    const b = nextBrief(a, { angle: person("Call Carl out, then demo the fix") }, 0);
    expect(b.stage).toBe("format");
    const c = nextBrief(b, { format: person("Time-lapse build-along"), hook: person("This guy just messaged me. Come build with me.") }, 0);
    expect(c).toMatchObject({ stage: "script", reached: "script" });
    expect(briefAllowsLines(b)).toBe(false);
    expect(briefAllowsLines(c)).toBe(true);
  });

  it("a stage set by hand wins, and the furthest stage reached stays", () => {
    const full = nextBrief(undefined, { story: person(STORY), angle: person("A"), format: person("F"), hook: person("H") }, 0);
    const shots = nextBrief(full, { stage: "shots" }, 5);
    const back = nextBrief(shots, { stage: "angle" }, 5);
    expect(back).toMatchObject({ stage: "angle", reached: "shots" });
    expect(stageDone(back, "angle")).toBe(true);
    expect(stageDone(back, "script")).toBe(true);
    // Picking a new angle with a draft written goes back to the furthest stage, not an empty script.
    const picked = nextBrief(back, { angle: person("B") }, 5);
    expect(picked).toMatchObject({ stage: "shots", angle: { text: "B" } });
  });

  it("a change with nothing in it keeps the stage; clearing a line goes back to its stage", () => {
    const b = nextBrief(undefined, { angle: person("A") }, 0);
    expect(nextBrief(b, {}, 0).stage).toBe("format");
    expect(nextBrief(b, { angle: null }, 0).stage).toBe("angle");
    expect(naturalStage(undefined)).toBe("angle");
  });

  it("says which lines were Claude's pick", () => {
    const brief = nextBrief(undefined, { story: person(STORY), angle: claude("Prove Carl wrong"), format: claude("Storytime"), hook: claude("4 days ago I launched…") }, 0);
    const text = describeBrief(brief);
    expect(text).toContain("Angle: “Prove Carl wrong” (Claude's pick)");
    expect(text).toContain(`Story: “${STORY}”`);
    expect(text).not.toContain(`${STORY}” (Claude's pick)`);
    expect(describeBrief(undefined)).toMatch(/No brief/);
  });
});

describe("brief validation", () => {
  it("accepts a good brief and none at all", () => {
    expect(briefProblem(undefined)).toBeNull();
    expect(briefProblem(nextBrief(undefined, { story: person("x") }, 0))).toBeNull();
  });
  it("names what is wrong", () => {
    expect(briefProblem({ stage: "later", reached: "angle" })).toMatch(/stage/);
    expect(briefProblem({ stage: "angle", reached: "angle", angle: { text: "", by: "person" } })).toMatch(/needs some words/);
    expect(briefProblem({ stage: "angle", reached: "angle", angle: { text: "x", by: "robot" } })).toMatch(/by must be/);
    expect(briefPatchProblem({ mood: person("x") })).toMatch(/no field mood/);
    expect(briefPatchProblem({ angle: null, stage: "shots" })).toBeNull();
    expect(briefPatchProblem({ hook: { text: "x".repeat(401), by: "person" } })).toMatch(/over 400/);
  });
  it("a plan with a broken brief is not valid, and a saved project with one opens without a plan", () => {
    const plan = { id: "p", version: 1, source: "agent", updatedAt: 0, lines: [], brief: { stage: "nope" } };
    expect(validateVideoPlan(plan).join(" ")).toMatch(/stage/);
    expect(migrateVideoPlanState({ schemaVersion: VIDEO_PLAN_SCHEMA_VERSION, plan, matches: [], decisions: [], autoChanges: [] })).toBeUndefined();
  });
});

const blankProject = () => ({
  id: "p1", name: "Brief", createdAt: 0, modifiedAt: 0,
  settings: { width: 1080, height: 1920, frameRate: 30, sampleRate: 48000, channels: 2 },
  timeline: { duration: 0, subtitles: [], markers: [], tracks: [{ id: "t1", type: "video", name: "Main", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false }] },
  mediaLibrary: { items: [] },
}) as unknown as Project;

let n = 0;
const act = (type: string, params: Record<string, unknown>): Action => ({ type, id: `b${++n}`, timestamp: 5000 + n, params });
const stateOf = (p: Project) => p.videoPlan as ProjectVideoPlan | undefined;

describe("plan/setBrief", () => {
  it("makes an empty plan to hold the brief, and undo takes it away again", async () => {
    const executor = new ActionExecutor(new ActionHistory());
    const project = blankProject();
    const result = await executor.execute(act("plan/setBrief", { patch: { story: person(STORY) } }), project);
    expect(result.success, result.error?.message).toBe(true);
    expect(stateOf(project)!.plan.lines).toEqual([]);
    expect(stateOf(project)!.plan.brief).toMatchObject({ stage: "angle", story: { text: STORY } });
    await executor.undo(project);
    expect(project.videoPlan).toBeUndefined();
    await executor.redo(project);
    expect(stateOf(project)!.plan.brief?.story?.text).toBe(STORY);
  });

  it("refuses a bad change", async () => {
    const executor = new ActionExecutor(new ActionHistory());
    const result = await executor.execute(act("plan/setBrief", { patch: { angle: { text: "x", by: "someone" } } }), blankProject());
    expect(result.success).toBe(false);
  });

  it("plan/set keeps the brief when the new lines bring none", async () => {
    const executor = new ActionExecutor(new ActionHistory());
    const project = blankProject();
    await executor.execute(act("plan/setBrief", { patch: { angle: person("A"), format: person("F"), hook: person("H") } }), project);
    const plan: VideoPlan = { id: "plan-x", version: 1, source: "agent", updatedAt: 1, lines: [makePlanLine({ id: "L1", role: "hook", text: "H" })] };
    expect((await executor.execute(act("plan/set", { plan }), project)).success).toBe(true);
    expect(stateOf(project)!.plan.brief?.angle?.text).toBe("A");
    expect(stateOf(project)!.plan.lines).toHaveLength(1);
  });
});

describe("the parser and the plan check ignore the brief", () => {
  const brief: PlanBrief = nextBrief(undefined, { story: person(STORY), angle: person("Call Carl out"), format: person("Storytime"), hook: person("4 days ago I launched my startup and…") }, 2);
  const lines = [makePlanLine({ id: "L1", role: "hook", text: "4 days ago I launched my startup and…" }), makePlanLine({ id: "L2", role: "end", text: "Link in bio." })];

  it("the Cobble plan text has the lines only, and reads back the same", () => {
    const withBrief = formatCobblePlan({ lines, brief } as Pick<VideoPlan, "lines">);
    expect(withBrief).toBe(formatCobblePlan({ lines }));
    expect(withBrief).not.toContain("Storytime");
    const rows = parseCobbleRows(findCobblePlanBlock(withBrief)!).rows;
    expect(rows.map((r) => r.text)).toEqual(lines.map((l) => l.text));
  });

  it("pasting the brief's words as a script gives lines, not a brief", () => {
    const parsed = parsePlanText("Hook: 4 days ago I launched my startup and…\nCarl said my edits were boring.\nLink in bio.");
    expect((parsed as { plan: VideoPlan }).plan.brief).toBeUndefined();
  });

  it("the cut check is the same with and without a brief", () => {
    const project = blankProject();
    const plain: VideoPlan = { id: "p", version: 1, source: "agent", updatedAt: 0, lines };
    const a = compareCutToPlan(project, plain, [], [], [], {});
    const b = compareCutToPlan(project, { ...plain, brief }, [], [], [], {});
    expect(b).toEqual(a);
  });
});

describe("Script: yours (prompt 20)", () => {
  it("is kept across changes, allows lines without a format, and tells the agent not to rewrite", () => {
    const pasted = nextBrief(undefined, { stage: "script", yours: true }, 5);
    expect(pasted).toMatchObject({ stage: "script", yours: true });
    expect(briefAllowsLines(pasted)).toBe(true);
    const later = nextBrief(pasted, { format: { text: "Storytime", by: "person" } }, 5);
    expect(later.yours).toBe(true);
    expect(describeBrief(later)).toMatch(/Never rewrite, reorder or shorten their lines unless they ask/);
    expect(briefPatchProblem({ yours: true })).toBeNull();
    expect(briefPatchProblem({ yours: "yes" })).toMatch(/true or false/);
    expect(briefProblem({ ...pasted, yours: 1 })).toMatch(/true or false/);
  });
});
