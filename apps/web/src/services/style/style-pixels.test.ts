import { describe, expect, it } from "vitest";
import { captionIn, readCaptions, readFrame, type FrameReading, type RawFrame } from "./style-pixels";

const W = 320;
const H = 180;

function blank(grey = 90): RawFrame {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = grey; data[i + 1] = grey; data[i + 2] = grey; data[i + 3] = 255; }
  return { width: W, height: H, data };
}

function rect(frame: RawFrame, x: number, y: number, w: number, h: number, [r, g, b]: [number, number, number]) {
  const data = frame.data as Uint8ClampedArray;
  for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) {
    if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
    const i = (yy * W + xx) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b;
  }
}

interface Look { y: number; stem: number; lineH: number; colour: [number, number, number]; edge: "shadow" | "outline" | "box"; from?: number; letters?: number }

/** A caption drawn as a row of upright strokes, with its edge. */
function caption(frame: RawFrame, look: Look): RawFrame {
  const from = look.from ?? 60;
  const letters = look.letters ?? 22;
  const width = letters * (look.stem + 4);
  if (look.edge === "box") rect(frame, from - 6, look.y - 4, width + 12, look.lineH + 8, [10, 10, 10]);
  for (let n = 0; n < letters; n += 1) {
    const x = from + n * (look.stem + 4);
    if (look.edge === "shadow") rect(frame, x + 1, look.y + 1, look.stem, look.lineH, [15, 15, 15]);
    if (look.edge === "outline") rect(frame, x - 1, look.y - 1, look.stem + 2, look.lineH + 2, [15, 15, 15]);
  }
  for (let n = 0; n < letters; n += 1) rect(frame, from + n * (look.stem + 4), look.y, look.stem, look.lineH, look.colour);
  return frame;
}

describe("reading a caption from pixels", () => {
  it("finds a bold white caption with a shadow at the bottom", () => {
    const reading = readCaptions([readFrame(caption(blank(), { y: 140, stem: 4, lineH: 14, colour: [255, 255, 255], edge: "shadow" }), 0)], [], 0.25);
    expect(reading).toMatchObject({ position: "bottom", color: "#ffffff", edge: "shadow", weight: "bold" });
    expect(reading.sizePercent).toBeCloseTo((14 / 180 / 0.85) * 100, 0);
  });
  it("finds a regular yellow caption with an outline at the top", () => {
    const frame = caption(blank(), { y: 20, stem: 1, lineH: 14, colour: [255, 230, 0], edge: "outline" });
    const reading = readCaptions([readFrame(frame, 0)], [], 0.25);
    expect(reading).toMatchObject({ position: "top", edge: "outline", weight: "regular" });
    expect(reading.color).toMatch(/^#ff[def][0-9a-f]00$/);
  });
  it("tells a box from a shadow, and the middle from the ends", () => {
    const reading = readCaptions([readFrame(caption(blank(), { y: 85, stem: 3, lineH: 14, colour: [255, 255, 255], edge: "box" }), 0)], [], 0.25);
    expect(reading).toMatchObject({ position: "center", edge: "box" });
  });
  it("sees nothing in a plain picture, or in a bright shape with no text", () => {
    expect(captionIn(blank())).toBeNull();
    const shape = blank();
    rect(shape, 100, 40, 120, 90, [255, 255, 255]);
    expect(captionIn(shape)).toBeNull();
  });
  it("gives no look when captions are seen in too few frames", () => {
    const readings: FrameReading[] = [readFrame(caption(blank(), { y: 140, stem: 4, lineH: 14, colour: [255, 255, 255], edge: "shadow" }), 0)];
    for (let n = 1; n < 12; n += 1) readings.push(readFrame(blank(), n * 0.25));
    expect(readCaptions(readings, [], 0.25).position).toBeNull();
  });
  it("counts the words in each caption from how often the caption changes", () => {
    const frames: FrameReading[] = [];
    // Four captions, three frames each, each with its own pattern of letters.
    const looks = [{ from: 40, letters: 12 }, { from: 90, letters: 14 }, { from: 60, letters: 8 }, { from: 130, letters: 10 }];
    looks.forEach((letters, index) => {
      for (let n = 0; n < 3; n += 1) {
        frames.push(readFrame(caption(blank(), { y: 140, stem: 4, lineH: 14, colour: [255, 255, 255], edge: "shadow", ...letters }), (index * 3 + n) * 0.5));
      }
    });
    const words = Array.from({ length: 12 }, (_, n) => ({ text: `w${n}`, start: n * 0.5 - 0.1, end: n * 0.5 + 0.2 }));
    const reading = readCaptions(frames, words, 0.5);
    expect(reading.captions).toBe(4);
    expect(reading.wordsPerCaption).toBe(3);
  });
});
