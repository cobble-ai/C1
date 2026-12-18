import { describe, expect, it } from "vitest";
import type { Project } from "@openreel/core";
import { edgeCuts, rippleMoves, searchWords, splitsAt } from "./edit-plans";

const clip = (id: string, startTime: number, duration: number) => ({ id, startTime, duration });
const project = {
  timeline: { tracks: [{ id: "main", clips: [clip("a", 0, 4), clip("b", 4, 3)] }, { id: "music", clips: [clip("m", 0, 10)] }] },
  textClips: [{ id: "t1", startTime: 5 }, { id: "t0", startTime: 1 }],
} as unknown as Project;

describe("edit plans", () => {
  it("splits what spans the insert point and moves everything after it, latest first", () => {
    expect(splitsAt(project, 2)).toEqual([{ type: "clip/split", params: { clipId: "a", time: 2 } }, { type: "clip/split", params: { clipId: "m", time: 2 } }]);
    expect(splitsAt(project, 4)).toEqual([{ type: "clip/split", params: { clipId: "m", time: 4 } }]);
    expect(rippleMoves(project, 4, 2.5)).toEqual([
      { type: "clip/move", params: { clipId: "b", startTime: 6.5 } },
      { type: "text/update", params: { clipId: "t1", updates: { startTime: 7.5 } } },
    ]);
  });

  it("finds a phrase in every file, ignoring case and punctuation, with its sentence", () => {
    const words = "So. Caravan is the app, honestly. It helps founders.".split(" ").map((text, index) => ({ text, start: index, end: index + 0.8 }));
    const found = searchWords([{ mediaId: "m1", name: "C276.MP4", words }], "caravan IS");
    expect(found).toEqual([{ mediaId: "m1", name: "C276.MP4", start: 1, end: 2.8, context: "Caravan is the app, honestly." }]);
    expect(searchWords([{ mediaId: "m1", name: "x", words }], "found")).toHaveLength(1);
    expect(searchWords([{ mediaId: "m1", name: "x", words }], "nothing here")).toEqual([]);
  });

  it("cuts dead air at the ends and keeps a little", () => {
    expect(edgeCuts([{ start: 1.2, end: 2 }, { start: 2.5, end: 4 }], 7, 0.15)).toEqual([{ start: 0, end: 1.05 }, { start: 4.15, end: 7 }]);
    expect(edgeCuts([{ start: 0.1, end: 4 }], 4.1, 0.15)).toEqual([]);
  });
});
