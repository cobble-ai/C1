import { describe, expect, it } from "vitest";
import {
  checkCaptionsMaxThree,
  checkCountingNumber,
  checkExportAll,
  checkThreeHooks,
  checkTighterPauses,
  checkUndoLast,
  type FollowUpSnap,
} from "../../../../eval/follow-ups";

function snap(patch: Partial<FollowUpSnap> = {}): FollowUpSnap {
  return {
    versions: [
      { id: "v1", opening: "one", tail: "rest", captions: "2", broll: "none" },
      { id: "v2", opening: "two", tail: "rest", captions: "2", broll: "none" },
      { id: "v3", opening: "three", tail: "rest", captions: "2", broll: "none" },
    ],
    captionWords: [2, 3],
    silenceSeconds: 1,
    order: ["a", "b"],
    chosen: { a: "a-2" },
    overlays: [{ start: 1, end: 3, code: "function (t) { return 9 }" }],
    exportNames: ["cut-v1.mp4", "cut-v2.mp4", "cut-v3.mp4"],
    ...patch,
  };
}

describe("follow-up checks", () => {
  it("accepts three different openings and rejects a shared one or an extra change", () => {
    expect(checkThreeHooks(snap()).pass).toBe(true);
    expect(checkThreeHooks(snap({ versions: snap().versions.slice(0, 2) })).pass).toBe(false);
    const shared = snap();
    shared.versions[2] = { ...shared.versions[2], opening: "one" };
    expect(checkThreeHooks(shared).pass).toBe(false);
    const extra = snap();
    extra.versions[1] = { ...extra.versions[1], broll: "street" };
    expect(checkThreeHooks(extra).pass).toBe(false);
  });

  it("accepts the spoken number only when the overlay covers that moment", () => {
    expect(checkCountingNumber(snap(), 9, 2).pass).toBe(true);
    expect(checkCountingNumber(snap(), 9, 8).pass).toBe(false);
    expect(checkCountingNumber(snap(), 4, 2).pass).toBe(false);
  });

  it("accepts shorter silence only when the cut itself is unchanged", () => {
    expect(checkTighterPauses(snap({ silenceSeconds: 2 }), snap({ silenceSeconds: 1 })).pass).toBe(true);
    expect(checkTighterPauses(snap({ silenceSeconds: 1 }), snap({ silenceSeconds: 1 })).pass).toBe(false);
    expect(checkTighterPauses(snap(), snap({ order: ["b", "a"] })).pass).toBe(false);
  });

  it("accepts captions of at most three words", () => {
    expect(checkCaptionsMaxThree(snap()).pass).toBe(true);
    expect(checkCaptionsMaxThree(snap({ captionWords: [2, 4] })).pass).toBe(false);
    expect(checkCaptionsMaxThree(snap({ captionWords: [] })).pass).toBe(false);
  });

  it("accepts an undo that restores the earlier snapshot", () => {
    const before = snap();
    expect(checkUndoLast(before, snap()).pass).toBe(true);
    expect(checkUndoLast(before, snap({ captionWords: [1] })).pass).toBe(false);
  });

  it("accepts an export named for every version", () => {
    expect(checkExportAll(snap()).pass).toBe(true);
    expect(checkExportAll(snap({ exportNames: ["cut-v1.mp4"] })).pass).toBe(false);
  });
});
