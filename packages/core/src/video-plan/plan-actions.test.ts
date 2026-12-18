import { describe, expect, it } from "vitest";
import { ActionExecutor } from "../actions/action-executor";
import { ActionHistory } from "../actions/action-history";
import type { Action } from "../types/actions";
import type { Project } from "../types/project";
import type { Clip } from "../types/timeline";
import { normalizeProjectStoredFields } from "../storage/project-serializer";
import { lineLabels, linesChangedSinceBuild, lineSignature, makePlanLine, migrateVideoPlanState } from "./plan-state";
import { PLAN_LINE_META_KEY, type LineMatch, type PlanDecision, type ProjectVideoPlan, type VideoPlan } from "./plan-types";

const tagged = (id: string, start: number, lineId: string): Clip =>
  ({
    id, mediaId: "m1", trackId: "t1", startTime: start, duration: 4, inPoint: start, outPoint: start + 4,
    effects: [], audioEffects: [], keyframes: [], volume: 1,
    transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 }, rotation: 0, opacity: 1 },
    metadata: { [PLAN_LINE_META_KEY]: lineId },
  }) as unknown as Clip;

function makeProject(): Project {
  return {
    id: "p1", name: "Plan", createdAt: 0, modifiedAt: 0,
    settings: { width: 1080, height: 1920, frameRate: 30, sampleRate: 48000, channels: 2 },
    timeline: {
      duration: 8, subtitles: [], markers: [],
      tracks: [
        { id: "t1", type: "video", name: "Main", clips: [tagged("c1", 0, "L1"), tagged("c2", 4, "L2")], transitions: [], locked: false, hidden: false, muted: false, solo: false },
        { id: "t2", type: "video", name: "B-roll", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false },
      ],
    },
    mediaLibrary: { items: [{ id: "m1", name: "a.mov", type: "video", metadata: { duration: 30, width: 1080, height: 1920 } }] },
  } as unknown as Project;
}

const plan = (): VideoPlan => ({
  id: "plan-1",
  version: 1,
  source: "pasted",
  updatedAt: 1,
  lines: [
    makePlanLine({ id: "L1", role: "hook", text: "I tried to edit this video with AI." }),
    makePlanLine({ id: "L2", text: "It got three things wrong.", layout: "face-top-screen-bottom", shotNote: "screen: the editor timeline" }),
    makePlanLine({ id: "L3", role: "end", text: "Link in bio." }),
  ],
});

let n = 0;
const act = (type: string, params: Record<string, unknown>): Action => ({ type, id: `a${++n}`, timestamp: 1000 + n, params });
const state = (p: Project) => p.videoPlan as ProjectVideoPlan | undefined;
const match = (lineId: string): LineMatch => ({
  lineId, status: "matched", speech: { mediaId: "m1", sourceIn: 0, sourceOut: 2 }, candidates: [{ mediaId: "m1", sourceIn: 0, sourceOut: 2 }], confidence: 0.9, chosenBy: "cobble",
});
const decision: PlanDecision = {
  id: "d1", lineId: "L2", kind: "picture-length", question: "The screen clip is 9 s and the line is 4 s.",
  options: [{ id: "first", label: "Use the first 4 s", recommended: true }, { id: "speed", label: "Speed it up" }],
};

async function withPlan() {
  const executor = new ActionExecutor(new ActionHistory());
  const project = makeProject();
  expect((await executor.execute(act("plan/set", { plan: plan() }), project)).success).toBe(true);
  return { executor, project };
}

describe("plan actions: every one undoes and redoes exactly", () => {
  const cases: Array<[string, () => Action, (s: ProjectVideoPlan) => void]> = [
    ["plan/updateLine", () => act("plan/updateLine", { lineId: "L2", patch: { text: "It got four things wrong.", editedByPerson: true } }), (s) => expect(s.plan.lines[1]).toMatchObject({ text: "It got four things wrong.", editedByPerson: true })],
    ["plan/insertLine", () => act("plan/insertLine", { index: 1, line: makePlanLine({ id: "L9", text: "New." }) }), (s) => expect(s.plan.lines.map((l) => l.id)).toEqual(["L1", "L9", "L2", "L3"])],
    ["plan/removeLine", () => act("plan/removeLine", { lineId: "L2" }), (s) => expect(s.plan.lines.map((l) => l.id)).toEqual(["L1", "L3"])],
    ["plan/reorder", () => act("plan/reorder", { lineIds: ["L2", "L1", "L3"] }), (s) => expect(s.plan.lines.map((l) => l.id)).toEqual(["L2", "L1", "L3"])],
    ["plan/setLayout", () => act("plan/setLayout", { lineId: "L1", layout: "screen-only", shotNote: "the app" }), (s) => expect(s.plan.lines[0]).toMatchObject({ layout: "screen-only", shotNote: "the app" })],
    ["plan/setMatch", () => act("plan/setMatch", { match: match("L2") }), (s) => expect(s.matches.map((m) => m.lineId)).toEqual(["L2"])],
    ["plan/setDecision", () => act("plan/setDecision", { decision }), (s) => expect(s.decisions).toHaveLength(1)],
    ["plan/setState", () => act("plan/setState", { patch: { checklist: { "face-close": true }, mediaKinds: { m1: { kind: "talking", chosenBy: "cobble" } } } }), (s) => expect(s.checklist).toEqual({ "face-close": true })],
    ["plan/set", () => act("plan/set", { plan: { ...plan(), lines: [makePlanLine({ id: "X", text: "Only line" })] } }), (s) => expect(s.plan.lines.map((l) => l.id)).toEqual(["X"])],
  ];

  for (const [name, make, check] of cases) {
    it(name, async () => {
      const { executor, project } = await withPlan();
      const before = structuredClone(state(project));
      const result = await executor.execute(make(), project);
      expect(result.success, result.error?.message).toBe(true);
      const after = structuredClone(state(project)!);
      check(after);
      expect((await executor.undo(project)).success).toBe(true);
      expect(state(project)).toEqual(before);
      expect((await executor.redo(project)).success).toBe(true);
      expect(state(project)).toEqual(after);
    });
  }

  it("plan/clear removes the plan and undo brings it back", async () => {
    const { executor, project } = await withPlan();
    const before = structuredClone(state(project));
    await executor.execute(act("plan/clear", {}), project);
    expect(project.videoPlan).toBeUndefined();
    await executor.undo(project);
    expect(state(project)).toEqual(before);
  });

  it("the first plan/set undoes to no plan at all", async () => {
    const { executor, project } = await withPlan();
    await executor.undo(project);
    expect("videoPlan" in project).toBe(false);
  });

  it("several plan edits from one request are one undo step, shared with timeline edits", async () => {
    const { executor, project } = await withPlan();
    const before = structuredClone(state(project));
    const history = executor.getHistory();
    history.beginGroup("Agent request");
    await executor.execute(act("plan/updateLine", { lineId: "L1", patch: { text: "Changed." } }), project);
    await executor.execute(act("plan/setLayout", { lineId: "L3", layout: "face-full" }), project);
    await executor.execute(act("clip/move", { clipId: "c1", startTime: 10 }), project);
    history.endGroup();
    await executor.undo(project);
    expect(state(project)).toEqual(before);
    expect(project.timeline.tracks[0].clips.find((c) => c.id === "c1")!.startTime).toBe(0);
  });

  it("removing a line drops its match and decisions", async () => {
    const { executor, project } = await withPlan();
    await executor.execute(act("plan/setMatch", { matches: [match("L1"), match("L2")] }), project);
    await executor.execute(act("plan/setDecision", { decision }), project);
    await executor.execute(act("plan/removeLine", { lineId: "L2" }), project);
    expect(state(project)!.matches.map((m) => m.lineId)).toEqual(["L1"]);
    expect(state(project)!.decisions).toEqual([]);
  });

  it("refuses bad input with a reason and changes nothing", async () => {
    const { executor, project } = await withPlan();
    const before = structuredClone(state(project));
    for (const bad of [
      act("plan/updateLine", { lineId: "nope", patch: { text: "x" } }),
      act("plan/updateLine", { lineId: "L1", patch: { colour: "red" } }),
      act("plan/setLayout", { lineId: "L1", layout: "pip" }),
      act("plan/reorder", { lineIds: ["L1", "L2"] }),
      act("plan/insertLine", { index: 0, line: makePlanLine({ id: "L1" }) }),
      act("plan/set", { plan: { ...plan(), lines: [{ id: "a", role: "middle", text: "", layout: "face-close", editedByPerson: false }] } }),
      act("plan/setDecision", { decision: { ...decision, answer: "nope" } }),
      act("plan/setState", { patch: { plan: null } }),
    ]) {
      const result = await executor.execute(bad, project);
      expect(result.success, bad.type).toBe(false);
      expect(result.error?.message).toBeTruthy();
    }
    expect(state(project)).toEqual(before);
  });

  it("edits other than plan/set need a plan", async () => {
    const result = await new ActionExecutor().execute(act("plan/updateLine", { lineId: "L1", patch: { text: "x" } }), makeProject());
    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/no plan/);
  });
});

describe("saving and loading", () => {
  it("round-trips through JSON and the load normaliser unchanged", async () => {
    const { executor, project } = await withPlan();
    await executor.execute(act("plan/setMatch", { match: match("L1") }), project);
    await executor.execute(act("plan/setDecision", { decision: { ...decision, answer: "first", answeredBy: "person" } }), project);
    const loaded = normalizeProjectStoredFields(JSON.parse(JSON.stringify(project)) as Project);
    expect(loaded.videoPlan).toEqual(project.videoPlan);
  });

  it("a project saved before plans existed opens with no plan", () => {
    const loaded = normalizeProjectStoredFields(JSON.parse(JSON.stringify(makeProject())) as Project);
    expect(loaded.videoPlan).toBeUndefined();
    expect("videoPlan" in loaded).toBe(false);
  });

  it("an unreadable or future plan is dropped rather than breaking the project", () => {
    expect(migrateVideoPlanState({ schemaVersion: 2, plan: plan() })).toBeUndefined();
    expect(migrateVideoPlanState({ schemaVersion: 1, plan: { lines: "x" } })).toBeUndefined();
    expect(migrateVideoPlanState("junk")).toBeUndefined();
    const loaded = normalizeProjectStoredFields({ ...makeProject(), videoPlan: { schemaVersion: 1 } } as unknown as Project);
    expect("videoPlan" in loaded).toBe(false);
  });

  it("migration fills missing lists and drops matches for lines that are gone", () => {
    const migrated = migrateVideoPlanState({ schemaVersion: 1, plan: plan(), matches: [match("L1"), match("gone")] });
    expect(migrated!.matches.map((m) => m.lineId)).toEqual(["L1"]);
    expect(migrated!.decisions).toEqual([]);
    expect(migrated!.autoChanges).toEqual([]);
  });
});

describe("the plan line tag on clips", () => {
  const tagOf = (project: Project, clipId: string) =>
    project.timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)?.metadata?.[PLAN_LINE_META_KEY];

  it("survives move, trim, split, duplicate, copy and paste, and undo of each", async () => {
    const executor = new ActionExecutor(new ActionHistory());
    const project = makeProject();
    const steps: Array<[string, Action, () => void]> = [
      ["move", act("clip/move", { clipId: "c1", startTime: 10, trackId: "t2" }), () => expect(tagOf(project, "c1")).toBe("L1")],
      ["trim", act("clip/trim", { clipId: "c1", inPoint: 1 }), () => expect(tagOf(project, "c1")).toBe("L1")],
      ["split", act("clip/split", { clipId: "c2", time: 6 }), () => {
        const halves = project.timeline.tracks[0].clips.filter((c) => c.mediaId === "m1" && c.startTime >= 4);
        expect(halves).toHaveLength(2);
        for (const half of halves) expect(half.metadata?.[PLAN_LINE_META_KEY]).toBe("L2");
      }],
      ["duplicate (agent: sourceClip)", act("clip/add", { trackId: "t2", mediaId: "m1", startTime: 30, clipId: "dup", sourceClip: { ...tagged("c2", 4, "L2"), id: "dup" } }), () => expect(tagOf(project, "dup")).toBe("L2")],
      ["duplicate (editor: fields)", act("clip/add", { trackId: "t2", mediaId: "m1", startTime: 40, clipId: "dup2", duration: 2, inPoint: 0, outPoint: 2, metadata: { [PLAN_LINE_META_KEY]: "L3" } }), () => expect(tagOf(project, "dup2")).toBe("L3")],
      ["paste", act("clip/addBatch", { clips: [{ clipId: "pasted", trackId: "t2", startTime: 50, sourceClip: tagged("c1", 0, "L1") }] }), () => expect(tagOf(project, "pasted")).toBe("L1")],
    ];
    for (const [name, step, check] of steps) {
      const result = await executor.execute(step, project);
      expect(result.success, `${name}: ${result.error?.message}`).toBe(true);
      check();
    }
    // Undo everything back to the start: the original clips keep their tags at every step.
    for (let i = 0; i < steps.length; i++) {
      expect((await executor.undo(project)).success).toBe(true);
      expect(tagOf(project, "c1")).toBe("L1");
    }
    expect(tagOf(project, "c2")).toBe("L2");
    expect(project.timeline.tracks[0].clips.find((c) => c.id === "c1")!.startTime).toBe(0);
  });
});

describe("helpers", () => {
  it("labels lines Hook, 1, 2, End", () => {
    expect(lineLabels(plan().lines)).toEqual(["Hook", "1", "End"]);
  });

  it("knows which lines changed since the cut was built", () => {
    const p = plan();
    const s: ProjectVideoPlan = {
      schemaVersion: 1, plan: p, matches: [], decisions: [], autoChanges: [],
      built: { at: 1, lines: Object.fromEntries(p.lines.map((l) => [l.id, lineSignature(l)])) },
    };
    expect(linesChangedSinceBuild(s)).toEqual([]);
    const changed = { ...s, plan: { ...p, lines: p.lines.map((l) => (l.id === "L2" ? { ...l, layout: "screen-only" as const } : l)) } };
    expect(linesChangedSinceBuild(changed)).toEqual(["L2"]);
  });
});
