import { describe, expect, it } from "vitest";
import type { Project } from "@openreel/core";
import { isReferenceOnly, referencePlan, settingsPatch, sourceRange } from "./media-tools";

const project = (bins: unknown[] = [], binId?: string) => ({
  bins,
  mediaLibrary: { items: [{ id: "ref", name: "reference.mp4", type: "video", metadata: { duration: 30 }, ...(binId ? { binId } : {}) }] },
  timeline: { tracks: [] },
}) as unknown as Project;

describe("media and project tools", () => {
  it("makes the Reference folder once and puts the file in it, and takes it back out", () => {
    const first = referencePlan(project(), "ref", true, () => "bin-1");
    expect(first).toEqual({ label: "Reference only", bins: [{ id: "bin-1", name: "Reference" }], itemPatches: { ref: { binId: "bin-1" } } });
    const inside = project([{ id: "bin-1", name: "Reference" }], "bin-1");
    expect(isReferenceOnly(inside, inside.mediaLibrary.items[0])).toBe(true);
    expect(referencePlan(inside, "ref", true, () => "x")).toBeNull();
    expect(referencePlan(inside, "ref", false, () => "x")).toEqual({ label: "Usable again", itemPatches: { ref: { binId: null } } });
    const reuse = referencePlan(project([{ id: "bin-1", name: "Reference" }]), "ref", true, () => "x");
    expect(reuse).toEqual({ label: "Reference only", itemPatches: { ref: { binId: "bin-1" } } });
  });

  it("checks frame sizes and changes only what differs", () => {
    const now = { width: 1080, height: 1920, frameRate: 30 };
    expect(settingsPatch(now, { width: 1440, height: 2560, fps: 25 })).toEqual({ patch: { width: 1440, height: 2560, frameRate: 25 } });
    expect(settingsPatch(now, { fps: 30 })).toEqual({ patch: {} });
    expect(settingsPatch(now, { width: 1081 })).toMatchObject({ error: expect.stringContaining("even") });
    expect(settingsPatch(now, { height: 8192 })).toMatchObject({ error: expect.stringContaining("4096") });
  });

  it("reads a part of a file and refuses times past its end", () => {
    expect(sourceRange(30, undefined, undefined)).toBeNull();
    expect(sourceRange(30, 5, 15)).toEqual({ inPoint: 5, outPoint: 15 });
    expect(sourceRange(30, 12, undefined)).toEqual({ inPoint: 12, outPoint: 30 });
    expect(sourceRange(5.2, 10, 20)).toMatchObject({ error: expect.stringContaining("only 5.2s long") });
    expect(sourceRange(30, 8, 8)).toMatchObject({ error: expect.stringContaining("after sourceIn") });
    expect(sourceRange(undefined, 2, undefined)).toMatchObject({ error: expect.stringContaining("not known") });
  });
});
