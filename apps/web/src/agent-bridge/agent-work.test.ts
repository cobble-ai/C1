import { describe, expect, it } from "vitest";
import type { Project } from "@openreel/core";
import { changeBetween, workOf } from "./agent-work";

const clip = (id: string, start: number, inPoint: number, outPoint: number) => ({ id, mediaId: "m", startTime: start, duration: outPoint - inPoint, inPoint, outPoint, speed: 1 });
const project = (clips: unknown[], extra: object = {}, subtitles: unknown[] = []) => ({ timeline: { tracks: [{ id: "t", clips }], subtitles }, ...extra }) as unknown as Project;
const change = (a: Project, b: Project) => changeBetween(workOf(a), workOf(b));

describe("what an edit changed on screen", () => {
  it("is nothing when nothing changed", () => {
    const same = project([clip("a", 0, 0, 4)]);
    expect(change(same, same)).toEqual({ moved: [], added: [], removed: [], captions: false, picture: false });
  });
  it("is a move when a clip starts somewhere else", () => {
    expect(change(project([clip("a", 4, 0, 4)]), project([clip("a", 1, 0, 4)])).moved).toEqual([{ id: "a", from: 4 }]);
  });
  it("brings a piece of a cut clip from where it was inside that clip", () => {
    const result = change(project([clip("a", 0, 0, 10)]), project([clip("a1", 0, 2, 4), clip("a2", 2, 8, 10)]));
    expect(result.moved).toEqual([{ id: "a1", from: 2 }, { id: "a2", from: 8 }]);
    expect(result.removed).toEqual(["a"]);
  });
  it("is new when the footage was not on the timeline", () => {
    const b = { ...clip("b", 3, 0, 1), mediaId: "other" };
    const result = change(project([clip("a", 0, 0, 4)]), project([clip("a", 0, 0, 4), b]));
    expect(result).toMatchObject({ added: ["b"], moved: [], picture: false });
  });
  it("counts titles, overlays and captions as new over the picture", () => {
    const before = project([]);
    expect(change(before, project([], { textClips: [{ id: "t1", startTime: 0, duration: 2, trackId: "x" }] }))).toMatchObject({ added: ["t1"], picture: true });
    expect(change(before, project([], { codeOverlays: [{ id: "o", start: 1, duration: 2 }] }))).toMatchObject({ added: ["o"], picture: true });
    expect(change(before, project([], {}, [{ text: "hi", startTime: 0 }]))).toMatchObject({ captions: true, picture: true });
  });
});
