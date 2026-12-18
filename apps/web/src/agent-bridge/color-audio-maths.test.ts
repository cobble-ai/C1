import { describe, expect, it } from "vitest";
import { BeatDetectionEngine } from "@openreel/core";
import {
  contrastToTone,
  describeGrade,
  exportProblem,
  exposureToTone,
  gainToTarget,
  gradeFrom,
  hueSaturationCurve,
  onsetStrengths,
  pictureStats,
  saturationScaleAt,
  strongestHits,
  temperatureToEditor,
  tintToWheel,
  toneToContrast,
  within,
} from "./color-audio-maths";

describe("grading units", () => {
  it("maps a Kelvin-like shift onto the editor's -100 to 100 white balance", () => {
    expect(temperatureToEditor(300)).toBe(5);
    expect(temperatureToEditor(-2400)).toBe(-40);
    expect(temperatureToEditor(99999)).toBe(100);
  });
  it("maps exposure stops and a contrast multiplier onto the tone sliders and back", () => {
    expect(exposureToTone(0.1)).toBe(0.05);
    expect(exposureToTone(9)).toBe(1);
    expect(contrastToTone(1)).toBe(0);
    expect(contrastToTone(1.1)).toBeCloseTo(0.0916, 3);
    expect(toneToContrast(contrastToTone(1.1))).toBeCloseTo(1.1, 2);
    expect(contrastToTone(100)).toBe(1);
    expect(contrastToTone(0)).toBe(-1);
  });
  it("turns a tint into a wheel offset that adds colour without brightness", () => {
    const warm = tintToWheel({ hue: 30, amount: 1 });
    expect(warm.r).toBeGreaterThan(warm.b);
    expect(warm.r + warm.g + warm.b).toBeCloseTo(0, 2);
    expect(tintToWheel({ hue: 30, amount: 0 })).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe("hue ranges", () => {
  it("lowers saturation at the hue asked for and leaves distant hues alone", () => {
    const curve = hueSaturationCurve([{ hue: 210, satScale: 0.65 }]);
    expect(saturationScaleAt(curve, 210)).toBeCloseTo(0.65, 1);
    expect(saturationScaleAt(curve, 30)).toBeCloseTo(1, 1);
    expect(saturationScaleAt(curve, 120)).toBeCloseTo(1, 1);
  });
  it("raises it, wraps across red, and adds overlapping ranges", () => {
    const red = hueSaturationCurve([{ hue: 0, satScale: 1.5, width: 40 }]);
    expect(saturationScaleAt(red, 0)).toBeCloseTo(1.5, 1);
    expect(saturationScaleAt(red, 350)).toBeGreaterThan(1.1);
    expect(saturationScaleAt(red, 180)).toBeCloseTo(1, 1);
    const both = hueSaturationCurve([{ hue: 100, satScale: 0, width: 30 }, { hue: 200, satScale: 2, width: 30 }]);
    expect(saturationScaleAt(both, 100)).toBeCloseTo(0, 1);
    expect(saturationScaleAt(both, 200)).toBeCloseTo(2, 1);
  });
  it("is flat when nothing changes", () => {
    expect(hueSaturationCurve([{ hue: 30, satScale: 1 }])).toEqual([{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }]);
  });
});

describe("a grade built from a request", () => {
  it("keeps what the request leaves out and uses the new pipeline for a first grade", () => {
    const first = gradeFrom(undefined, { temperature: 300, tint: 4, exposure: 0.1, contrast: 1.1, highlights: -0.4, saturation: 0.85 });
    expect(first.grading).toMatchObject({ temperature: 5, tint: 4, pipelineVersion: 2 });
    expect(first.grading.tone).toMatchObject({ exposure: 0.05, highlights: -0.4, shadows: 0 });
    expect(first.grading.hueCurves?.lumaVsSat[0].y).toBeCloseTo(0.425, 3);
    const second = gradeFrom(first.grading, { shadows: -0.1 });
    expect(second.grading.temperature).toBe(5);
    expect(second.grading.tone).toMatchObject({ highlights: -0.4, shadows: -0.1 });
    expect(second.grading.hueCurves?.lumaVsSat[0].y).toBeCloseTo(0.425, 3);
  });
  it("tints the shadows and the highlights on the colour wheels", () => {
    const { grading } = gradeFrom(undefined, { shadowsTint: { hue: 210, amount: 0.5 }, highlightsTint: { hue: 40, amount: 0.3 } });
    expect(grading.colorWheels?.shadows.b).toBeGreaterThan(0);
    expect(grading.colorWheels?.highlights.r).toBeGreaterThan(0);
  });
  it("reset clears the whole grade before anything new is applied", () => {
    const first = gradeFrom(undefined, { temperature: 300 });
    expect(gradeFrom(first.grading, { reset: true }).grading).toEqual({});
    expect(gradeFrom(first.grading, { reset: true, tint: 2 }).grading.temperature).toBeUndefined();
  });
  it("says so when an older classic-order grade moves to the new pipeline", () => {
    const old = { temperature: 10 };
    const result = gradeFrom(old, { saturation: 0.8 });
    expect(result.grading.pipelineVersion).toBe(2);
    expect(result.notes.join(" ")).toMatch(/classic order/);
  });
  it("reads a grade back in the words it was asked in", () => {
    const { grading } = gradeFrom(undefined, { temperature: 300, exposure: 0.2, contrast: 1.2, saturation: 0.8 });
    const text = describeGrade(grading);
    expect(text).toMatch(/temperature 5/);
    expect(text).toMatch(/exposure 0.2 stops/);
    expect(text).toMatch(/contrast 1.2/);
    expect(text).toMatch(/saturation 0.8/);
  });
});

function solid(width: number, height: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([r, g, b, 255], i * 4);
  return data;
}

describe("the numbers of a picture", () => {
  it("measures a grey card", () => {
    const stats = pictureStats(solid(20, 20, 128, 128, 128), 20, 20);
    expect(stats.meanLuma).toBeCloseTo(50.2, 0);
    expect(stats.meanRgb).toEqual({ r: 128, g: 128, b: 128 });
    expect(stats.saturation).toBe(0);
    expect(stats.skin).toBeNull();
    expect(stats.clippedHighlights).toBe(0);
  });
  it("finds clipped whites, crushed blacks and the black and white levels", () => {
    const data = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i += 1) data.set(i < 10 ? [255, 255, 255, 255] : i < 20 ? [0, 0, 0, 255] : [100, 100, 100, 255], i * 4);
    const stats = pictureStats(data, 10, 10);
    expect(stats.clippedHighlights).toBe(10);
    expect(stats.crushedBlacks).toBe(10);
    expect(stats.blackLevel).toBe(0);
    expect(stats.whiteLevel).toBe(100);
  });
  it("estimates skin tone from pixels in the skin hue range", () => {
    const stats = pictureStats(solid(20, 20, 224, 172, 140), 20, 20);
    expect(stats.skin).not.toBeNull();
    expect(stats.skin!.share).toBe(100);
    expect(stats.skin!.hue).toBeGreaterThan(15);
    expect(stats.skin!.hue).toBeLessThan(30);
    const blue = pictureStats(solid(20, 20, 40, 80, 220), 20, 20);
    expect(blue.skin).toBeNull();
  });
});

describe("beats", () => {
  it("scales each hit by the level of the sound around it", () => {
    const rate = 1000;
    const samples = new Float32Array(3000);
    samples[500] = 1;
    samples[1500] = 0.5;
    samples[2500] = 0.2;
    const hits = onsetStrengths(samples, rate, [0.5, 1.5, 2.5]);
    expect(hits.map((hit) => hit.strength)).toEqual([1, 0.5, 0.2]);
  });
  it("marks the strongest hits and keeps time order", () => {
    const hits = [{ time: 3, strength: 0.9 }, { time: 1, strength: 1 }, { time: 2, strength: 0.2 }];
    expect(strongestHits(hits).map((hit) => hit.time)).toEqual([1, 3]);
    expect(strongestHits(hits, 0.1, 2).map((hit) => hit.time)).toEqual([1, 3]);
  });
  it("cuts beats to a window of the file", () => {
    expect(within([{ time: 1 }, { time: 5 }, { time: 9 }], 2, 8)).toEqual([{ time: 5 }]);
  });
});

describe("the beat detector on a click track", () => {
  it("finds 120 BPM and puts its strongest hits on the half seconds", () => {
    const rate = 16_000;
    const samples = new Float32Array(rate * 12);
    for (let beat = 0; beat < 24; beat += 1) {
      const from = Math.round(beat * 0.5 * rate);
      for (let i = 0; i < 0.03 * rate; i += 1) samples[from + i] = 0.9 * Math.sin((2 * Math.PI * 2000 * i) / rate);
    }
    const analysis = new BeatDetectionEngine({ windowSize: 1024, hopSize: 256 }).analyzeSamples(samples, rate);
    expect(Math.abs(analysis.bpm - 120)).toBeLessThanOrEqual(2);
    const hits = onsetStrengths(samples, rate, analysis.onsets);
    const strong = strongestHits(hits);
    expect(strong.length).toBeGreaterThan(15);
    for (const hit of strong) expect(Math.abs(hit.time / 0.5 - Math.round(hit.time / 0.5))).toBeLessThan(0.2);
  });
});

describe("loudness gain", () => {
  it("lifts a quiet clip to the target and holds to the +12 dB ceiling", () => {
    expect(gainToTarget(-22, -16, 1)).toMatchObject({ requestedDb: 6, appliedDb: 6, clamped: false });
    expect(gainToTarget(-22, -16, 1).volume).toBeCloseTo(1.9953, 3);
    const loud = gainToTarget(-40, -16, 1);
    expect(loud).toMatchObject({ volume: 4, clamped: true });
    expect(loud.appliedDb).toBeCloseTo(12.04, 1);
  });
  it("takes a loud clip down", () => {
    expect(gainToTarget(-10, -16, 1).volume).toBeCloseTo(0.5012, 3);
  });
});

describe("export settings", () => {
  it("accepts a full request and refuses nonsense", () => {
    expect(exportProblem({ width: 1440, height: 1080, fps: 25, videoBitrateMbps: 20, audioBitrateKbps: 320, loudnessLufs: -14, peakDb: -1 })).toBeUndefined();
    expect(exportProblem({ width: 1440 })).toMatch(/together/);
    expect(exportProblem({ fps: 500 })).toMatch(/fps/);
    expect(exportProblem({ loudnessLufs: 3 })).toMatch(/-40 to -5/);
    expect(exportProblem({ peakDb: -1 })).toMatch(/loudnessLufs/);
  });
});
