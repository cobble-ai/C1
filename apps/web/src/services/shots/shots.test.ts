/** Prompt 31: how clips are split into moments, what is believed about a face over a stretch, and what is read from the answer. */
import { describe, expect, it } from "vitest";
import type { ShotLog } from "@openreel/core";
import type { Head } from "../faces/face-boxes";
import { GLANCE, type Glance } from "../faces/face-protocol";
import type { Look } from "../faces/face-reader";
import { headOver, wholeHead } from "../faces/head-over";
import { startOf } from "./add-footage";
import { picturesOf, readShown, splitMoments, type KeptLog } from "./shot-log";

/** A picture that is one pattern: another seed is another place. */
const glance = (seed: number, light = 0.4): Glance => {
  const grid = Uint8Array.from({ length: GLANCE * GLANCE }, (_, i) => (Math.sin(i * 0.37 * seed + seed * 11) + 1) * 127);
  const sum = (at: (i: number) => number, count: number) => Float32Array.from({ length: count }, (_, i) => at(i));
  return { light, grid, columns: sum((i) => (Math.sin(i * 0.1 * seed + seed) + 1) * 127, 96), rows: sum((i) => (Math.cos(i * 0.13 * seed + seed) + 1) * 127, 96) };
};
const look = (seed: number, heads: Head[] | null = []): Look => ({ heads, glance: glance(seed) });
const HEAD: Head = { x: 0.3, y: 0.2, w: 0.3, h: 0.25, light: 0.4 };

describe("the moments of a clip", () => {
  const over = (seeds: number[]) => seeds.map((seed, i) => ({ time: i * 0.5 + 0.25, look: look(seed) }));
  it("is one moment when nothing changes, and two when the camera goes somewhere else", () => {
    expect(splitMoments(over([1, 1, 1, 1, 1, 1, 1, 1]), 4)).toEqual([{ start: 0, end: 4 }]);
    const two = splitMoments(over([1, 1, 1, 1, 1, 7, 7, 7, 7, 7]), 5);
    expect(two).toHaveLength(2);
    expect(two[0].end).toBeCloseTo(2.75);
    expect(two[1]).toEqual({ start: two[0].end, end: 5 });
  });
  it("sees somebody sit down in front of a camera that stays where it is", () => {
    const sat = (time: number): { time: number; look: Look } => {
      const empty = glance(1);
      // A tenth of the picture is somebody now; the rest of it is a little darker.
      const grid = Uint8Array.from(empty.grid, (value, i) => (time > 4 && i < empty.grid.length / 10 ? (value + 128) % 256 : value));
      return { time, look: { heads: [], glance: { ...empty, grid } } };
    };
    const moments = splitMoments(Array.from({ length: 9 }, (_, i) => sat(i + 0.2)), 9);
    expect(moments).toHaveLength(2);
    expect(moments[1].start).toBeCloseTo(4.2);
  });
  it("doesn't split off a second at the end", () => expect(splitMoments(over([1, 1, 1, 1, 1, 7]), 3)).toHaveLength(1));
  it("looks more than once at a long moment", () => {
    const long = splitMoments(Array.from({ length: 60 }, (_, i) => ({ time: i, look: look(1) })), 60);
    expect(long).toEqual(Array.from({ length: 6 }, (_, i) => ({ start: i * 10, end: i * 10 + 10 })));
    expect(splitMoments(Array.from({ length: 60 }, (_, i) => ({ time: i * 5, look: look(1) })), 300)).toHaveLength(6);
  });
  it("looks at one picture of somebody talking, and at every moment of the rest", () => {
    const log = { still: false, seconds: 60, moments: Array.from({ length: 6 }, (_, i) => ({ start: i * 10, end: i * 10 + (i === 2 ? 2 : 10), light: 0.4, shake: 0 })) } as unknown as KeptLog;
    expect(picturesOf(log, true)).toHaveLength(1);
    // Of somebody talking: where the cut uses it.
    expect(picturesOf(log, true, [34, 36, 55])).toEqual([{ moment: 3, time: 36 }, { moment: 5, time: 55 }]);
    expect(picturesOf(log, false).map(({ moment }) => moment)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("the head over a stretch", () => {
  const at = (...looks: Look[]) => looks.map((one, i) => [i * 0.5, one] as const);
  it("is the usual place and size, not the odd one", () => {
    const seen = headOver(at(look(1, [HEAD]), look(1, [HEAD]), look(1, [HEAD]), look(1, [{ ...HEAD, x: 0.8 }]), look(1, [HEAD])))!;
    expect(seen.head).toEqual({ x: 0.3, y: 0.2, w: 0.3, h: 0.25 });
    expect(seen.faceLight).toBe(0.4);
  });
  it("takes the larger of two people", () => {
    const seen = headOver(at(...[0, 1, 2].map(() => look(1, [{ ...HEAD, x: 0.65, w: 0.12, h: 0.1 }, HEAD]))))!;
    expect(seen.head!.x).toBe(0.3);
  });
  it("tells nobody there from nobody looked", () => {
    expect(headOver(at(look(1), look(1)))).toMatchObject({ head: null });
    expect(headOver(at(look(1, null)))).toBeUndefined();
  });
  it("puts back what the footage's own edge cut off", () => {
    expect(wholeHead({ x: 0.3, y: 0, w: 0.3, h: 0.2, above: 0.5 })).toEqual({ x: 0.3, y: -0.2, w: 0.3, h: 0.4 });
    expect(headOver(at(...[0, 1, 2].map(() => look(1, [{ ...HEAD, y: 0, above: 0.4 }]))))!.cut).toBe(0.4);
  });
});

describe("what Claude said about the pictures", () => {
  it("is taken when it makes sense, and left out when it doesn't", () => {
    const shown = readShown('Sure: {"pictures": [{"id": "1A", "shows": " a red door ", "size": "wide", "speaker": false, "words": "OPEN", "x": 0.4, "y": 0.5, "part": 0.3, "head": "good"}, {"id": "2a", "shows": "a cat", "size": "huge", "x": 7, "y": 0.5}, {"id": "3a"}]}');
    expect(shown.get("1a")).toEqual({ shows: "a red door", size: "wide", speaker: false, words: "OPEN", focus: { x: 0.4, y: 0.5 }, part: 0.3, said: "good" });
    expect(shown.get("2a")).toEqual({ shows: "a cat", speaker: false });
    expect(readShown('{"pictures": [{"id": "4a", "shows": "1000 in chalk", "head": "none"}]}').get("4a")?.said).toBe("none");
    expect(readShown('{"pictures": [{"id": "5a", "shows": "a hand over the lens", "setup": true}]}').get("5a")?.setup).toBe(true);
    expect(shown.size).toBe(2);
    expect(readShown("nothing").size).toBe(0);
  });
  it("starts an added recording where it can be seen and something happens", () => {
    const moments = [{ start: 0, end: 3, light: 0.02, shake: 0, trouble: ["dark"] }, { start: 3, end: 6, light: 0.4, shake: 0 }, { start: 6, end: 9, light: 0.4, shake: 0, moves: true }];
    expect(startOf({ moments } as unknown as ShotLog)).toBe(6);
    expect(startOf({ moments: moments.slice(0, 2) } as unknown as ShotLog)).toBe(3);
    expect(startOf(undefined)).toBe(0);
  });
});
