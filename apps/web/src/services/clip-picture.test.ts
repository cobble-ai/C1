import { describe, expect, it } from "vitest";
import { livelyStart, pictureMoment, pictureNow } from "./clip-picture";

const strip = [0, 5, 10, 15, 20].map((timestamp) => ({ timestamp, url: `f${timestamp}` }));
const media = { id: "m", type: "video", metadata: { duration: 20 }, thumbnailUrl: "first", filmstripThumbnails: strip } as unknown as Parameters<typeof pictureNow>[0];

describe("the picture a clip is shown by", () => {
  it("is from the clip's middle, not its first frame, and from the part asked for", () => {
    expect(pictureNow(media, pictureMoment(media)).url).toBe("f10");
    expect(pictureNow(media, pictureMoment(media, { sourceIn: 14, sourceOut: 17 }))).toEqual({ url: "f15", near: true });
    // Two parts of one clip between two frames: the nearest for now, and the exact one is read.
    expect(pictureNow(media, pictureMoment(media, { sourceIn: 11, sourceOut: 13 }))).toEqual({ url: "f10", near: false });
  });
  it("falls back to the one thumbnail there is", () => {
    expect(pictureNow({ ...media, filmstripThumbnails: undefined }, 10)).toEqual({ url: "first", near: false });
  });
});

describe("where something happens in a clip", () => {
  const every = (change: number[]) => livelyStart(change.map((_, i) => i), change, change.length + 1);
  it("starts just before it, skipping the phone being put down and picked up", () => {
    const quiet = [25, 22, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 12, 9, 8, 1, 0, 1, 1, 0, 1, 1, 30, 26];
    expect(every(quiet)).toBeCloseTo(11.7, 3);
  });
  it("a clip that is the same all through, or short, starts at its start", () => {
    // All alike: after the camera is put down.
    expect(every(Array(30).fill(1))).toBeCloseTo(4.65);
    expect(every(Array(200).fill(9))).toBe(8);
    expect(livelyStart([0, 1, 2, 3, 4], [0, 0, 12, 12, 0], 6)).toBe(0);
  });
});
