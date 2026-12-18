import { describe, expect, it } from "vitest";
import { MAJOR_MIN_PX, MINOR_MIN_PX, rulerLabel, rulerScale, rulerTicks } from "./ruler-ticks";

describe("ruler ticks", () => {
  it("spaces labelled ticks at least 90 px apart and minor ticks at least 8 px", () => {
    for (const pps of [2, 5, 14, 40, 100, 300, 900]) {
      const { major, minor } = rulerScale(pps, 30);
      expect(major * pps).toBeGreaterThanOrEqual(MAJOR_MIN_PX);
      expect(minor * pps).toBeGreaterThanOrEqual(MINOR_MIN_PX);
      expect(Math.abs(major / minor - Math.round(major / minor))).toBeLessThan(1e-6);
    }
  });

  it("gets finer as the timeline zooms in", () => {
    expect(rulerScale(10).major).toBe(10);
    expect(rulerScale(100).major).toBe(1);
    expect(rulerScale(100).minor).toBeCloseTo(5 / 30);
    expect(rulerScale(400).major).toBeCloseTo(10 / 30);
    expect(rulerScale(2).major).toBe(60);
  });

  it("marks the major ticks among the minor ones, from the visible start", () => {
    const { ticks, major, minor } = rulerTicks(10, 12, 40);
    expect(major).toBe(10);
    expect(minor).toBe(1);
    expect(ticks[0]).toEqual({ time: 12, major: false });
    expect(ticks.filter((tick) => tick.major).map((tick) => tick.time)).toEqual([20, 30, 40]);
  });

  it("labels minutes and seconds, with frames below a second", () => {
    expect(rulerLabel(65, 5)).toBe("1:05");
    expect(rulerLabel(3725, 60)).toBe("1:02:05");
    expect(rulerLabel(1 + 10 / 30, 10 / 30)).toBe("0:01:10");
  });
});
