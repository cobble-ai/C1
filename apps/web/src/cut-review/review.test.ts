import { beforeEach, describe, expect, it } from "vitest";
import type { Clip, Finding, Project } from "@openreel/core";
import { anchorsOf, cutStamp, placed } from "./anchors";
import { ignoreFinding, openOf, openReview, planFindings, runReview, useReview } from "./review-store";
import { useProjectStore } from "../stores/project-store";

const clip = (id: string, startTime: number, duration: number, inPoint: number, mediaId = "m1"): Clip =>
  ({ id, mediaId, trackId: "t1", startTime, duration, inPoint, outPoint: inPoint + duration, volume: 1, speed: 1, audioEffects: [], effects: [], keyframes: [], transform: {} }) as unknown as Clip;
const project = (...clips: Clip[]): Project => ({ ...useProjectStore.getState().project, timeline: { ...useProjectStore.getState().project.timeline, tracks: [{ id: "t1", type: "video", name: "Main", clips, hidden: false, muted: false, solo: false, locked: false, transitions: [] }], subtitles: [] } }) as unknown as Project;
const silence: Finding = { id: "sound:silence:m1:4", lens: "sound", kind: "silence", at: 4, end: 6, text: "There is a silence of 2 seconds at 0:04.", number: { value: 2, unit: "s", target: 0.3 }, fix: { kind: "trim", start: 4.15, end: 5.85 } };

describe("a finding follows its moment of the footage", () => {
  const before = project(clip("a", 0, 10, 20));
  const anchors = anchorsOf(before, silence);

  it("moves with the cut when something before it is shortened", () => {
    const now = placed(project(clip("b", 0, 8.5, 21.5)), silence, anchors)!;
    expect(now.at).toBeCloseTo(2.5, 3);
    expect(now.end).toBeCloseTo(4.5, 3);
    expect(now.fix).toEqual({ kind: "trim", start: expect.closeTo(2.65, 3), end: expect.closeTo(4.35, 3) });
  });

  it("is gone when its moment was cut out, or when something was put in the middle of it", () => {
    expect(placed(project(clip("a", 0, 3, 20)), silence, anchors)).toBeNull();
    expect(placed(project(clip("a", 0, 5, 20), clip("x", 5, 3, 0, "m2"), clip("c", 8, 5, 25)), silence, anchors)).toBeNull();
  });

  it("the stamp changes with an edit, and only then", () => {
    expect(cutStamp(project(clip("other-id", 0, 10, 20)), "sound")).toBe(cutStamp(before, "sound"));
    // Louder or quieter is a new cut for the sound, and the same one for the viewer and the comparison.
    const louder = project({ ...clip("a", 0, 10, 20), volume: 0.5 });
    expect(cutStamp(louder, "sound")).not.toBe(cutStamp(before, "sound"));
    expect(cutStamp(louder, "viewer")).toBe(cutStamp(before, "viewer"));
    expect(cutStamp(project(clip("a", 0, 10, 18)), "viewer")).not.toBe(cutStamp(before, "viewer"));
  });
});

describe("what the review remembers", () => {
  beforeEach(() => { localStorage.clear(); useReview.setState({ key: "" }); });

  it("Ignore hides a finding from the count and is remembered for this cut", () => {
    openReview();
    useReview.setState((s) => ({ lenses: { ...s.lenses, sound: { status: "done", findings: [silence], anchors: {}, stamp: "x" } } }));
    expect(openOf("sound")).toHaveLength(1);
    ignoreFinding(silence.id);
    expect(openOf("sound")).toHaveLength(0);
    // Another cut, then back.
    useReview.setState({ key: "another", ignored: {} });
    openReview();
    expect(useReview.getState().ignored).toEqual({ [silence.id]: true });
    expect(openOf("sound")).toHaveLength(0);
    ignoreFinding(silence.id, false);
    expect(openOf("sound")).toHaveLength(1);
  });

  it("nothing on the timeline: nothing runs, and there is nothing from the plan", async () => {
    expect(await runReview()).toBe(false);
    expect(planFindings([])).toEqual([]);
  });
});
