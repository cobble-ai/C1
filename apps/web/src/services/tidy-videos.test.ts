import { describe, expect, it } from "vitest";
import type { SavedProject } from "./projects";
import { isEmptyDraft, lookOf, lookScore, unnamed } from "./tidy-videos";

const video = (over: Partial<SavedProject> = {}): SavedProject => ({ id: "a", saveId: "s", name: "Untitled video", editedAt: 1, planLines: 0, clipCount: 0, ...over });
const flat = (value: number) => new Uint8ClampedArray(Array.from({ length: 64 }, () => [value, value, value, 255]).flat());

describe("tidying Your videos", () => {
  it("knows a name nobody typed", () => {
    for (const name of ["Untitled video", "New video", "New Project"]) expect(unnamed({ name }), name).toBe(true);
    expect(unnamed({ name: "160 downloads" })).toBe(false);
  });
  it("an empty draft has nothing at all in it", () => {
    expect(isEmptyDraft(video())).toBe(true);
    for (const over of [{ planLines: 3 }, { clipCount: 1 }, { timelineClips: 1 }, { duration: 4 }, { words: "My app got banned" }, { name: "The bug that ate my weekend" }]) expect(isEmptyDraft(video(over)), JSON.stringify(over)).toBe(false);
    // Saved before Cobble noted what is in a save: never hidden on a guess.
    expect(isEmptyDraft(video({ planLines: undefined, clipCount: undefined }))).toBe(false);
  });
  it("prefers a picture with something in it to a black or white one", () => {
    const busy = new Uint8ClampedArray(Array.from({ length: 64 }, (_, i) => { const v = i % 2 ? 190 : 40; return [v, v, v, 255]; }).flat());
    expect(lookScore(lookOf(busy))).toBeGreaterThan(0.8);
    expect(lookScore(lookOf(flat(0)))).toBe(0);
    expect(lookScore(lookOf(flat(255)))).toBe(0);
  });
});
