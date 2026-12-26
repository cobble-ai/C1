/** Prompt 31: after a change Cobble looks only at what the change touched. */
import { describe, expect, it } from "vitest";
import type { Finding, Project } from "@openreel/core";
import { bridgeTools } from "../../../../packages/agent-bridge/src/tools";
import { LOOK_EDITS, LOOK_TOOLS } from "../agent-bridge/look-tool-names";
import { aboutWords, causedBy, changedSpans, lookAgain, onlyWords, seenThings } from "./auto-look";

const clip = (id: string, startTime: number, duration: number, more = {}) => ({ id, mediaId: "m", startTime, duration, inPoint: startTime, outPoint: startTime + duration, transform: {}, ...more });
const project = (clips: unknown[], more = {}) => ({ id: "p", timeline: { tracks: [{ id: "v", type: "video", clips }, { id: "a", type: "audio", clips: [clip("music", 0, 60)] }] }, ...more }) as unknown as Project;
const finding = (at: number, end?: number): Finding => ({ id: `f${at}`, lens: "viewer", kind: "taste-x", at, ...(end === undefined ? {} : { end }), text: `At ${at}.` }) as unknown as Finding;

describe("what a change touched", () => {
  const before = project([clip("a", 0, 4), clip("b", 4, 4), clip("c", 8, 4)]);
  it("is nothing when the picture is the same", () => expect(changedSpans(before, project([clip("a", 0, 4), clip("b", 4, 4), clip("c", 8, 4)]))).toEqual([]));
  it("is the clip that was reframed, and the title that was added, joined when they meet", () => {
    const after = project([clip("a", 0, 4), clip("b", 4, 4, { transform: { scale: 2 } }), clip("c", 8, 4)], { codeOverlays: [{ id: "t", start: 7, duration: 3, params: { text: "Day 1" } }] });
    expect(changedSpans(before, after)).toEqual([{ start: 4, end: 10 }]);
  });
  it("is seen when the edit was made in the very same project", () => {
    const same = project([clip("a", 0, 4)]) as unknown as { codeOverlays?: unknown[] };
    const was = seenThings(same as never);
    same.codeOverlays = [{ id: "t", start: 1, duration: 1, params: { text: "Day 1" } }];
    expect(changedSpans(was, same as never)).toEqual([{ start: 1, end: 2 }]);
  });
  it("isn't a clip that only moved along, or the music", () => {
    expect(changedSpans(before, project([clip("b", 0, 4, { inPoint: 4, outPoint: 8 }), clip("c", 4, 4, { inPoint: 8, outPoint: 12 })]))).toEqual([]);
  });
  it("answers for its own stretch, and for the whole only when most of it is new", () => {
    const found = [finding(0), finding(1, 2), finding(5, 6)];
    expect(causedBy(found, [{ start: 4, end: 7 }], 12).map(({ at }) => at)).toEqual([5]);
    expect(causedBy(found, [{ start: 0.5, end: 12 }], 12).map(({ at }) => at)).toEqual([0, 1, 5]);
  });
  it("is only words when a title came or changed, and not when a clip did", () => {
    const title = { codeOverlays: [{ id: "t", start: 1, duration: 2, params: { text: "160" } }] };
    const same = [clip("a", 0, 4), clip("b", 4, 4), clip("c", 8, 4)];
    expect(onlyWords(before, project(same, title))).toBe(true);
    expect(onlyWords(before, project([clip("a", 0, 4, { transform: { scale: 2 } }), clip("b", 4, 4), clip("c", 8, 4)], title))).toBe(false);
    expect(["taste-short", "taste-early", "taste-captions-under", "made-face"].every((kind) => aboutWords({ kind }))).toBe(true);
    expect(["taste-enlarged", "taste-broll-short", "taste-still-shot", "taste-dark", "taste-face-low"].some((kind) => aboutWords({ kind }))).toBe(false);
  });
  it("is told with times, and with leave to say no", () => {
    expect(lookAgain([finding(1, 2)])).toContain("- 1–2 s: At 1.");
    expect(lookAgain([finding(1, 2)])).toContain("leave it as they asked");
  });
});

it("every tool about the look is offered and handled", () => {
  const offered = bridgeTools.filter((tool) => LOOK_TOOLS.has(tool.name));
  expect(offered.map((tool) => tool.name).sort()).toEqual([...LOOK_TOOLS].sort());
  for (const tool of offered) if (LOOK_EDITS.has(tool.name)) expect(tool.readOnly).toBe(false);
});
