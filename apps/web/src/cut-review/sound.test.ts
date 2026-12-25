import { describe, expect, it } from "vitest";
import type { Clip } from "@openreel/core";
import { louder } from "./sound";

const clip = (volume: number, audioEffects: unknown[] = []): Clip => ({ id: "a", volume, audioEffects }) as unknown as Clip;
const db = (value: number) => 20 * Math.log10(value);
const applied = (before: Clip, gain: number): Clip => ({ ...before, ...louder(before, gain) }) as Clip;
const total = (now: Clip) => db(now.volume * now.audioEffects.filter((e) => e.type === "gain").reduce((x, e) => x * Number(e.params.value), 1));

describe("turning a voice up", () => {
  it("up to 12 dB is the clip's own volume, and nothing else", () => {
    const now = applied(clip(1), 9);
    expect(db(now.volume)).toBeCloseTo(9);
    expect(now.audioEffects).toEqual([]);
  });
  it("a voice filmed from across the room gets the rest from a gain before the limiter", () => {
    const limiter = { id: "l", type: "brickwallLimiter", params: { ceiling: -13 }, enabled: true };
    const now = applied(clip(1, [limiter]), 20);
    expect(now.volume).toBeCloseTo(4);
    expect(total(now)).toBeCloseTo(20);
    expect(now.audioEffects.map((e) => e.type)).toEqual(["gain", "brickwallLimiter"]);
    // Turned up again by a second pass: one gain, not two. Turned back down: none.
    const more = applied(now, 2);
    expect(more.audioEffects.filter((e) => e.type === "gain")).toHaveLength(1);
    expect(total(more)).toBeCloseTo(22);
    const less = applied(more, -14);
    expect(less.audioEffects.map((e) => e.type)).toEqual(["brickwallLimiter"]);
    expect(total(less)).toBeCloseTo(8);
  });
  it("stops at 24 dB: past that it is mostly noise", () => {
    expect(total(applied(clip(1), 60))).toBeCloseTo(db(16));
  });
  it("a gain the person added is theirs", () => {
    const theirs = { id: "x", type: "gain", params: { value: 2 }, enabled: true };
    expect(applied(clip(1, [theirs]), 18).audioEffects).toContain(theirs);
  });
});
