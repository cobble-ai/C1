import { describe, expect, it } from "vitest";
import { canvasForClip, canvasForRatio, clampCanvas, parseRatio, ratioOf } from "./canvas";

describe("canvas", () => {
  it("follows a clip, even sides", () => {
    expect(canvasForClip(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(canvasForClip(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(canvasForClip(641, 361)).toEqual({ width: 642, height: 362 });
  });
  it("caps the long side at 4K and keeps the ratio", () => {
    expect(canvasForClip(7680, 4320)).toEqual({ width: 3840, height: 2160 });
    expect(canvasForClip(4320, 7680)).toEqual({ width: 2160, height: 3840 });
  });
  it("refuses sizes it cannot use", () => {
    expect(canvasForClip(0, 100)).toBeNull();
    expect(clampCanvas(NaN, 4)).toBeNull();
  });
  it("turns a ratio into a size on the same short side", () => {
    const hd = { width: 1920, height: 1080 };
    expect(canvasForRatio("9:16", hd, hd)).toEqual({ width: 1080, height: 1920 });
    expect(canvasForRatio("1:1", hd, hd)).toEqual({ width: 1080, height: 1080 });
    expect(canvasForRatio("4:5", hd, hd)).toEqual({ width: 1080, height: 1350 });
    expect(canvasForRatio("4:3", hd, hd)).toEqual({ width: 1440, height: 1080 });
    expect(canvasForRatio("16:9", { width: 1080, height: 1920 }, null)).toEqual({ width: 1920, height: 1080 });
    expect(canvasForRatio("original", hd, { width: 3000, height: 2000 })).toEqual({ width: 3000, height: 2000 });
    expect(canvasForRatio("original", hd, null)).toBeNull();
  });
  it("caps a ratio at 4K", () => {
    expect(canvasForRatio("9:16", { width: 3840, height: 2160 }, null)).toEqual({ width: 2160, height: 3840 });
    expect(canvasForRatio("16:9", { width: 2160, height: 3840 }, null)).toEqual({ width: 3840, height: 2160 });
  });
  it("names a canvas", () => {
    expect(ratioOf({ width: 1080, height: 1920 }, null)).toBe("9:16");
    expect(ratioOf({ width: 1920, height: 1080 }, null)).toBe("16:9");
    expect(ratioOf({ width: 1080, height: 1350 }, null)).toBe("4:5");
    expect(ratioOf({ width: 1200, height: 800 }, { width: 3000, height: 2000 })).toBe("original");
    expect(ratioOf({ width: 1200, height: 800 }, null)).toBe("custom");
  });
  it("reads a typed ratio", () => {
    expect(parseRatio("21:9")).toBeCloseTo(21 / 9);
    expect(parseRatio("2.35")).toBe(2.35);
    expect(parseRatio("nope")).toBeNull();
  });
});
