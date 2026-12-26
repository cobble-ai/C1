import { describe, expect, it } from "vitest";
import type { Clip } from "@openreel/core";
import { coveredLayers, fillsCanvas } from "./covered-layers";

const clip = (over: Record<string, unknown> = {}): Clip =>
  ({ id: "a", effects: [], keyframes: [], transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1, fitMode: "contain" }, ...over }) as unknown as Clip;
const moved = (over: Record<string, unknown>) => clip({ transform: { ...(clip().transform as object), ...over } });
const media = (width = 2160, height = 3840, codec = "hevc") => ({ type: "video", metadata: { width, height, codec } });
const fills = (c: Clip, m: Parameters<typeof fillsCanvas>[1] = media(), mask = false) => fillsCanvas(c, m, 1080, 1920, mask);

describe("fillsCanvas", () => {
  it("is true for a full-frame clip, cropped in or not", () => {
    expect(fills(clip())).toBe(true);
    expect(fills(moved({ crop: { x: 0.13, y: 0, width: 0.74, height: 0.74 } }))).toBe(true);
    expect(fills(moved({ fitMode: "cover" }), media(3840, 2160))).toBe(true);
  });

  it("is false when anything under it can show", () => {
    expect(fills(clip(), media(3840, 2160))).toBe(false);
    expect(fills(moved({ scale: { x: 0.4, y: 0.4 } }))).toBe(false);
    expect(fills(moved({ position: { x: 200, y: 0 } }))).toBe(false);
    expect(fills(moved({ opacity: 0.9 }))).toBe(false);
    expect(fills(moved({ rotation: 5 }))).toBe(false);
    expect(fills(moved({ borderRadius: 20 }))).toBe(false);
    expect(fills(clip({ keyframes: [{}] }))).toBe(false);
    expect(fills(clip({ blendMode: "screen" }))).toBe(false);
    expect(fills(clip({ chromaKey: {} }))).toBe(false);
    expect(fills(clip(), media(), true)).toBe(false);
    expect(fills(clip(), media(1080, 1920, "vp9"))).toBe(false);
    expect(fills(clip(), { type: "image", metadata: { width: 1080, height: 1920 } })).toBe(false);
    expect(fillsCanvas(clip(), undefined, 1080, 1920)).toBe(false);
  });
});

describe("coveredLayers", () => {
  const layers = [{ clip: { id: "main" }, trackIndex: 2 }, { clip: { id: "broll" }, trackIndex: 1 }, { clip: { id: "pip" }, trackIndex: 0 }];
  it("hides what is under the topmost full layer, never what is over it", () => {
    expect([...coveredLayers(layers, (l) => l.clip.id === "broll")]).toEqual(["main"]);
    expect(coveredLayers(layers, () => false).size).toBe(0);
    expect(coveredLayers(layers, (l) => l.clip.id === "main").size).toBe(0);
  });
});
