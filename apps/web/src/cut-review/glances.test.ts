import { describe, expect, it } from "vitest";
import { GLANCE, type Glance } from "../services/faces/face-protocol";
import { differs, moved, shake, SHAKY } from "./glances";

/** A drawn scene seen through a small window, moved by a few shares of the frame. */
function scene(seed: number, dx = 0, dy = 0, light = 0): Glance {
  const at = (x: number, y: number) => 128 + light + 60 * Math.sin((x + dx) * 9 + seed) + 50 * Math.cos((y + dy) * 7 + seed * 2.3);
  const grid = Uint8Array.from({ length: GLANCE * GLANCE }, (_, i) => Math.max(0, Math.min(255, at((i % GLANCE) / GLANCE, Math.floor(i / GLANCE) / GLANCE))));
  const N = 90;
  return { light: 0.5, grid, columns: Float32Array.from({ length: N }, (_, i) => at(i / N, 0.5)), rows: Float32Array.from({ length: N }, (_, i) => at(0.5, i / N)) } as Glance;
}
describe("glances", () => {
  it("sees a cut, and doesn't take a cloud or a small move for one", () => {
    expect(differs(scene(1), scene(3))).toBe(true);
    expect(differs(scene(1), scene(1, 0, 0, 20))).toBe(false);
    expect(differs(scene(1), scene(1, 0.02, 0.01))).toBe(false);
  });
  it("sees that the camera went somewhere", () => {
    expect(moved(scene(1), scene(1, 0.3))).toBe(true);
    expect(moved(scene(1), scene(1, 0.01))).toBe(false);
  });
  it("tells a held camera from a shaking one", () => {
    const still = Array.from({ length: 6 }, () => [scene(1), scene(1)] as const);
    const shaking = Array.from({ length: 6 }, (_, i) => [scene(1), scene(1, i % 2 ? 0.05 : -0.05, 0.04)] as const);
    expect(shake(still)).toBeLessThan(SHAKY);
    expect(shake(shaking)).toBeGreaterThan(SHAKY);
  });
});
