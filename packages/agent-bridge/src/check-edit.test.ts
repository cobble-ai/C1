import { describe, expect, it } from "vitest";
import { checkEdit, type EditorView } from "./check-edit";

function view(patch: Partial<EditorView> = {}): EditorView {
  return {
    duration: 10,
    clips: [
      { id: "clip-a", trackId: "v1", mediaId: "media-1", startTime: 0, duration: 10, inPoint: 0, outPoint: 10, volume: 1, speed: 1 },
    ],
    textClips: [],
    shapeClips: [],
    subtitles: [],
    ...patch,
  };
}

describe("done / not done checker", () => {
  it("says done only when the new volume matches", () => {
    const before = view();
    const after = view({
      clips: [{ ...before.clips[0], volume: 0.4 }],
    });
    const check = checkEdit([{ kind: "volume", clipId: "clip-a", volume: 0.4 }], before, after);
    expect(check.status).toBe("done");
    expect(check.summary).toMatch(/^Done\./);
  });

  it("says not done and names the volume that is actually there", () => {
    const before = view();
    const check = checkEdit([{ kind: "volume", clipId: "clip-a", volume: 0.4 }], before, before);
    expect(check.status).toBe("not_done");
    expect(check.summary).toContain("volume 1");
    expect(check.summary).toContain("not 0.4");
  });

  it("says done for fades only when both fade lengths are on the clip", () => {
    const before = view();
    const after = view({ clips: [{ ...before.clips[0], fadeIn: 0.5, fadeOut: 1 }] });
    expect(checkEdit([{ kind: "fades", clipId: "clip-a", fadeIn: 0.5, fadeOut: 1 }], before, after).status).toBe("done");
    const wrong = checkEdit([{ kind: "fades", clipId: "clip-a", fadeIn: 2 }], before, after);
    expect(wrong.status).toBe("not_done");
    expect(wrong.summary).toContain("fades in over 0.5s, not 2s");
    expect(checkEdit([{ kind: "fades", clipId: "gone", fadeOut: 1 }], before, after).summary).toContain("not on the timeline");
  });

  it("says can't tell when the project cannot be read afterwards", () => {
    const check = checkEdit([{ kind: "volume", clipId: "clip-a", volume: 0.4 }], view(), null);
    expect(check.status).toBe("cant_tell");
    expect(check.summary).toMatch(/^Can't tell\./);
    expect(check.summary.toLowerCase()).not.toContain("done. clip");
  });

  it("says not done when a deleted clip is still on the timeline", () => {
    const before = view();
    const check = checkEdit([{ kind: "deleted", clipIds: ["clip-a"] }], before, before);
    expect(check.status).toBe("not_done");
    expect(check.summary).toContain("clip-a");
    expect(check.summary).toContain("still");
  });

  it("says done when the deleted clip is gone", () => {
    const before = view();
    const after = view({ clips: [], duration: 0 });
    const check = checkEdit([{ kind: "deleted", clipIds: ["clip-a"] }], before, after);
    expect(check.status).toBe("done");
  });

  it("names a caption that still has too many words", () => {
    const before = view({
      subtitles: [{ id: "s1", text: "one two three four", startTime: 0, endTime: 2, wordCount: 4 }],
    });
    const after = view({
      subtitles: [{ id: "s1", text: "one two three four", startTime: 0, endTime: 2, wordCount: 4 }],
    });
    const check = checkEdit([{ kind: "words-per-caption", maxWords: 2 }], before, after);
    expect(check.status).toBe("not_done");
    expect(check.summary).toContain("4 words");
    expect(check.summary).toContain("one two three four");
  });

  it("names a clip the timeline edit left in the wrong place", () => {
    const before = view();
    const check = checkEdit(
      [{
        kind: "timeline",
        label: "Cutting 2s.",
        clips: [{ id: "clip-a", trackId: "v1", startTime: 0, duration: 8 }],
      }],
      before,
      before,
    );
    expect(check.status).toBe("not_done");
    expect(check.summary).toContain("clip-a");
    expect(check.summary).toContain("10s");
    expect(check.summary).toContain("8s");
  });

  it("does not report done when a later check fails", () => {
    const before = view();
    const after = view({ clips: [{ ...before.clips[0], volume: 0.4 }] });
    const check = checkEdit(
      [
        { kind: "volume", clipId: "clip-a", volume: 0.4 },
        { kind: "speed", clipId: "clip-a", speed: 2 },
      ],
      before,
      after,
    );
    expect(check.status).toBe("not_done");
    expect(check.summary).toContain("speed");
  });
});
