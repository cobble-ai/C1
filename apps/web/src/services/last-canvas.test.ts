import { beforeEach, describe, expect, it } from "vitest";
import { nextCanvas, REEL_CANVAS, rememberCanvas } from "./last-canvas";

describe("last canvas", () => {
  beforeEach(() => localStorage.clear());
  it("starts a new video as a vertical reel", () => {
    expect(nextCanvas()).toEqual(REEL_CANVAS);
  });
  it("starts the next video in the last export's frame", () => {
    rememberCanvas({ width: 1440, height: 1080, frameRate: 25 });
    expect(nextCanvas()).toEqual({ width: 1440, height: 1080, frameRate: 25 });
  });
  it("ignores a broken value", () => {
    localStorage.setItem("cobble-last-canvas", "{\"width\":-1}");
    expect(nextCanvas()).toEqual(REEL_CANVAS);
    rememberCanvas({ width: Number.NaN, height: 10, frameRate: 30 });
    expect(nextCanvas()).toEqual(REEL_CANVAS);
  });
});
