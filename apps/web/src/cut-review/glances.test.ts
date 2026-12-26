import { describe, expect, it } from "vitest";
import { GLANCE, type Glance } from "../services/faces/face-protocol";
import { calmStart, differs, litBoxOf, litOf, moved, shake, SHAKY } from "./glances";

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
  it("starts a picture where it stays calm, near where it was asked for", () => {
    // Somebody jumps up at 4 to 5, and sits still from 6 on.
    const steps = Array.from({ length: 40 }, (_, i) => ({ at: i * 0.25, changed: i * 0.25 >= 4 && i * 0.25 < 5 ? 0.12 : 0.005 }));
    expect(calmStart(steps, 1, 2, 0, 10)).toBe(1);
    expect(calmStart(steps, 3.5, 2, 0, 10)).toBeCloseTo(2, 0);
    // Calm, but the hands that were described only come at 6.
    const hands = steps.map((step) => ({ ...step, changed: 0, unlike: step.at < 6 ? 0.055 : 0 }));
    expect(calmStart(hands, 1, 2, 0, 10)).toBe(6);
    // Restless all the way through: nowhere is better, so it stays where it was asked for.
    expect(calmStart(steps.map((step) => ({ ...step, changed: 0.1 })), 3.5, 2, 0, 10)).toBe(3.5);
    expect(calmStart([], 3.5, 2, 0, 10)).toBe(3.5);
  });
  it("tells one lamp in a dark room from a dark room", () => {
    const lamp = { grid: Uint8Array.from({ length: GLANCE * GLANCE }, (_, i) => (i % 5 === 0 ? 90 : 5)) }, dark = { grid: new Uint8Array(GLANCE * GLANCE).fill(20) };
    expect(litOf(lamp)).toBeGreaterThan(0.3);
    expect(litOf(dark)).toBeLessThan(0.1);
    // A desk across the middle, and one stray light in the corner.
    const desk = { grid: Uint8Array.from({ length: GLANCE * GLANCE }, (_, i) => (i === 3 || (i >= 8 * GLANCE && i < 16 * GLANCE) ? 100 : 4)) };
    expect(litBoxOf(desk).y).toBeCloseTo(8 / GLANCE, 1);
    expect(litBoxOf(desk).h).toBeCloseTo(8 / GLANCE, 1);
  });
});
