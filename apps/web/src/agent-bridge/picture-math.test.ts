import { describe, expect, it } from "vitest";
import {
  centerOf,
  chooseFont,
  colorWithOpacity,
  frameSpan,
  fittedSize,
  lookOf,
  planKeyframes,
  planTransform,
  sizeForWidthShare,
  volumeLane,
  type KeyframeRecord,
  type TransformLike,
} from "./picture-math";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { EFFECT_NAMES } from "./effect-names";

const canvas = { width: 1440, height: 1080 };
const portrait = { width: 2160, height: 3840 };
const base: TransformLike = { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1, fitMode: "contain" };

const planned = (request: Parameters<typeof planTransform>[0], current: TransformLike = base, source = portrait) => {
  const plan = planTransform(request, { current, source, canvas });
  if ("error" in plan) throw new Error(plan.error);
  return plan.transform;
};

describe("a portrait source on a 4:3 canvas", () => {
  it("fits whole by default: tall, with bars at the sides", () => {
    const fitted = fittedSize("contain", portrait, canvas);
    expect(fitted.height).toBe(1080);
    expect(fitted.width).toBeCloseTo(607.5, 1);
  });

  it("crop top and bottom 0.2891 with fill covers the canvas exactly", () => {
    const transform = planned({ crop: { left: 0, right: 0, top: 0.2891, bottom: 0.2891 }, fit: "fill" });
    expect(transform.fitMode).toBe("cover");
    expect(transform.crop).toEqual({ x: 0, y: 0.2891, width: 1, height: 0.4218 });
    const look = lookOf(transform, portrait, canvas);
    expect(look.coversCanvas).toBe(true);
    // The drawn picture is the canvas to within a pixel (0.4219 of 3840 is 1620 tall: 2160 x 1620 is 4:3).
    expect(Math.abs(look.drawn.width - canvas.width)).toBeLessThan(1);
    expect(Math.abs(look.drawn.height - canvas.height)).toBeLessThan(1);
    expect(look.window.width).toBeCloseTo(1, 3);
    expect(look.window.height).toBeCloseTo(0.4218, 3);
    expect(transform.scale).toEqual({ x: 1, y: 1 });
    expect(transform.position).toEqual({ x: 0, y: 0 });
  });

  it("fill with no crop covers the canvas and shows a 4:3 window of the whole source", () => {
    const transform = planned({ fit: "fill", zoom: 1, center: { x: 0.5, y: 0.5 } });
    const look = lookOf(transform, portrait, canvas);
    expect(look.coversCanvas).toBe(true);
    expect(look.window.width).toBeCloseTo(1, 4);
    expect(look.window.height).toBeCloseTo(0.4219, 3);
    expect(transform.crop).toBeUndefined();
  });

  it("a window at zoom z is 1/z of the width and 0.4219/z of the height, centred", () => {
    for (const z of [1, 1.15, 1.5, 2]) {
      const transform = planned({ fit: "fill", zoom: z, center: { x: 0.5, y: 0.4 } });
      const look = lookOf(transform, portrait, canvas);
      expect(look.window.width).toBeCloseTo(1 / z, 3);
      expect(look.window.height).toBeCloseTo(0.4219 / z, 3);
      const c = centerOf(transform, portrait, canvas);
      expect(c.x).toBeCloseTo(0.5, 3);
      expect(c.y).toBeCloseTo(0.4, 2);
      expect(look.coversCanvas).toBe(true);
    }
  });

  it("moves the centre inside the footage and says so", () => {
    const plan = planTransform({ fit: "fill", zoom: 1, center: { x: 0.5, y: 0.02 } }, { current: base, source: portrait, canvas });
    if ("error" in plan) throw new Error(plan.error);
    const look = lookOf(plan.transform, portrait, canvas);
    expect(look.window.y).toBeGreaterThanOrEqual(-1e-3);
    expect(look.coversCanvas).toBe(true);
    expect(plan.notes.join(" ")).toMatch(/inside the footage/);
  });

  it("replaces an earlier crop when only zoom and centre are asked with fill", () => {
    const cropped = planned({ crop: { left: 0, right: 0, top: 0.2891, bottom: 0.2891 }, fit: "fill" });
    const plan = planTransform({ zoom: 1.2, center: { x: 0.5, y: 0.45 } }, { current: cropped, source: portrait, canvas });
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.transform.crop).toBeUndefined();
    expect(plan.notes.join(" ")).toMatch(/earlier crop was replaced/);
  });

  it("widthShare sizes the clip from the canvas width", () => {
    const small = { width: 800, height: 800 };
    const transform = planned({ widthShare: 0.3, position: { x: 0.8, y: 0.2 } }, base, small);
    const look = lookOf(transform, small, canvas);
    expect(look.drawn.width / canvas.width).toBeCloseTo(0.3, 3);
    expect(transform.position.x).toBeCloseTo(0.3 * canvas.width, 1);
    expect(transform.position.y).toBeCloseTo(-0.3 * canvas.height, 1);
  });

  it("reads center as a canvas place with widthShare", () => {
    const transform = planned({ widthShare: 0.25, center: { x: 0.9, y: 0.1 } }, base, { width: 400, height: 400 });
    expect(transform.position.x).toBeCloseTo(0.4 * canvas.width, 1);
  });

  it("a crop alone leaves scale and position as they were", () => {
    const moved = { ...base, scale: { x: 1.3, y: 1.3 }, position: { x: 12, y: -8 } };
    const transform = planned({ crop: { left: 0.1, right: 0.1, top: 0, bottom: 0 } }, moved);
    expect(transform.scale).toEqual({ x: 1.3, y: 1.3 });
    expect(transform.position).toEqual({ x: 12, y: -8 });
  });

  it("removes the crop when every inset is 0", () => {
    const cropped = planned({ crop: { left: 0.1, right: 0.1, top: 0, bottom: 0 } });
    expect(planned({ crop: { left: 0, right: 0, top: 0, bottom: 0 } }, cropped).crop).toBeUndefined();
  });

  it("refuses what makes no sense, in words", () => {
    const bad = (request: Parameters<typeof planTransform>[0]) => {
      const plan = planTransform(request, { current: base, source: portrait, canvas });
      return "error" in plan ? plan.error : "";
    };
    expect(bad({})).toMatch(/at least one/);
    expect(bad({ crop: { left: 0.6, right: 0.6, top: 0, bottom: 0 } })).toMatch(/leaves nothing/);
    expect(bad({ zoom: 0 })).toMatch(/zoom/);
    expect(bad({ zoom: 2, widthShare: 0.5 })).toMatch(/widthShare or zoom/);
    expect(bad({ opacity: 2 })).toMatch(/opacity/);
    expect(bad({ center: { x: 2, y: 0.5 } })).toMatch(/center/);
    expect(planTransform({ zoom: 1.2 }, { current: base, source: null, canvas })).toHaveProperty("error");
  });

  it("sets rotation, opacity and position without touching the window", () => {
    const transform = planned({ rotation: 5, opacity: 0.5, position: { x: 0.5, y: 0.25 } });
    expect(transform.rotation).toBe(5);
    expect(transform.opacity).toBe(0.5);
    expect(transform.position).toEqual({ x: 0, y: -270 });
  });
});

describe("keyframes", () => {
  const ids = (() => {
    let n = 0;
    return () => `k${(n += 1)}`;
  })();
  const filled = planned({ fit: "fill", zoom: 1, center: { x: 0.5, y: 0.5 } });
  const context = (keyframes: KeyframeRecord[] = []) => ({ current: filled, keyframes, duration: 4, source: portrait, canvas, newId: ids });
  const ok = (property: Parameters<typeof planKeyframes>[0], points: Array<{ time: number; value: unknown }>, keyframes: KeyframeRecord[] = []) => {
    const plan = planKeyframes(property, points, "linear", context(keyframes));
    if ("error" in plan) throw new Error(plan.error);
    return plan;
  };

  it("opacity becomes opacity keyframes and keeps the others", () => {
    const other: KeyframeRecord = { id: "o", time: 0, property: "rotation", value: 3, easing: "linear" };
    const plan = ok("opacity", [{ time: 0, value: 0 }, { time: 1, value: 1 }], [other, { id: "p", time: 0, property: "opacity", value: 0.2, easing: "linear" }]);
    expect(plan.keyframes.filter((key) => key.property === "opacity").map((key) => key.value)).toEqual([0, 1]);
    expect(plan.keyframes).toContainEqual(other);
  });

  it("position is a share of the canvas, stored as pixels from its centre", () => {
    const plan = ok("position", [{ time: 0, value: { x: 0.5, y: 0.5 } }, { time: 2, value: { x: 1, y: 0 } }]);
    const x = plan.keyframes.filter((key) => key.property === "position.x");
    const y = plan.keyframes.filter((key) => key.property === "position.y");
    expect(x.map((key) => key.value)).toEqual([0, 720]);
    expect(y.map((key) => key.value)).toEqual([0, -540]);
  });

  it("zoom keeps the picture centred and covering the canvas at every point", () => {
    const plan = ok("zoom", [{ time: 0, value: 1 }, { time: 3, value: 1.5 }]);
    const scales = plan.keyframes.filter((key) => key.property === "scale.x");
    expect(scales.map((key) => key.value)).toEqual([1, 1.5]);
    for (const key of plan.keyframes.filter((item) => item.property === "position.x" || item.property === "position.y")) expect(Math.abs(key.value as number)).toBeLessThan(0.01);
  });

  it("center moves the window: the position keyframes follow it", () => {
    const zoomed = planned({ fit: "fill", zoom: 1.5, center: { x: 0.5, y: 0.5 } });
    const plan = planKeyframes("center", [{ time: 0, value: { x: 0.4, y: 0.5 } }, { time: 2, value: { x: 0.6, y: 0.5 } }], "linear", { ...context(), current: zoomed });
    if ("error" in plan) throw new Error(plan.error);
    const x = plan.keyframes.filter((key) => key.property === "position.x").map((key) => key.value as number);
    expect(x).toHaveLength(2);
    expect(x[0]).toBeGreaterThan(0);
    expect(x[1]).toBeLessThan(0);
  });

  it("refuses a point past the end, two at one time, and a wrong value", () => {
    const err = (property: Parameters<typeof planKeyframes>[0], points: Array<{ time: number; value: unknown }>) => {
      const plan = planKeyframes(property, points, "linear", context());
      return "error" in plan ? plan.error : "";
    };
    expect(err("opacity", [{ time: 9, value: 1 }])).toMatch(/past the end/);
    expect(err("opacity", [{ time: 1, value: 1 }, { time: 1, value: 0 }])).toMatch(/share the time/);
    expect(err("opacity", [{ time: 1, value: 3 }])).toMatch(/0 to 1/);
    expect(err("position", [{ time: 1, value: 3 }])).toMatch(/\{x, y\}/);
  });

  it("names the easing the editor knows", () => {
    const plan = planKeyframes("rotation", [{ time: 0, value: 0 }, { time: 1, value: 10 }], "ease", context());
    if ("error" in plan) throw new Error(plan.error);
    expect(new Set(plan.keyframes.map((key) => key.easing))).toEqual(new Set(["ease-in-out"]));
  });
});

describe("volume lane", () => {
  const lane = (points: Array<{ time: number; value: number }>, easing: "linear" | "ease" | "hold" = "linear", easeFrames?: number) => {
    const result = volumeLane(points, easing, easeFrames, 30, 10);
    if ("error" in result) throw new Error(result.error);
    return result;
  };

  it("turns dB into gain: 0 dB is 1, -6 dB is about 0.5, and the lane stops at 4", () => {
    const { points } = lane([{ time: 0, value: 0 }, { time: 1, value: -6 }, { time: 2, value: 12 }]);
    expect(points.map((point) => point.value)).toEqual([1, 0.50119, 3.98107]);
  });

  it("holds the old level until easeFrames before the new point", () => {
    const { points } = lane([{ time: 0, value: 0 }, { time: 2, value: -12 }], "linear", 15);
    expect(points).toEqual([
      { time: 0, value: 1 },
      { time: 1.5, value: 1 },
      { time: 2, value: 0.25119 },
    ]);
  });

  it("hold is a step just before the new point", () => {
    const { points } = lane([{ time: 0, value: 0 }, { time: 2, value: -12 }], "hold");
    expect(points[1].time).toBeCloseTo(1.999, 4);
    expect(points[1].value).toBe(1);
  });

  it("refuses a time outside the clip and a level that is too loud", () => {
    expect(volumeLane([{ time: 11, value: 0 }], "linear", undefined, 30, 10)).toHaveProperty("error");
    expect(volumeLane([{ time: 1, value: 20 }], "linear", undefined, 30, 10)).toHaveProperty("error");
  });
});

describe("text on frames", () => {
  it("keeps exact frames and says when it rounded", () => {
    const exact = frameSpan(1, 2.5, 30);
    if ("error" in exact) throw new Error(exact.error);
    expect(exact).toMatchObject({ start: 1, duration: 1.5, startFrame: 30, endFrame: 75, changed: false });
    const rounded = frameSpan(1.01, 2.52, 30);
    if ("error" in rounded) throw new Error(rounded.error);
    expect(rounded.startFrame).toBe(30);
    expect(rounded.endFrame).toBe(76);
    expect(rounded.changed).toBe(true);
  });

  it("is at least one frame long and refuses an end before the start", () => {
    const tiny = frameSpan(1, 1.001, 30);
    if ("error" in tiny) throw new Error(tiny.error);
    expect(tiny.endFrame - tiny.startFrame).toBe(1);
    expect(frameSpan(2, 1, 30)).toHaveProperty("error");
  });

  it("sizes a text so its widest line is the share of the canvas width", () => {
    const measure = (line: string) => line.length * 50; // 50px per character at 100px
    expect(sizeForWidthShare("hello", 0.5, 1000, measure)).toBe(200);
    expect(sizeForWidthShare("hi\nhello world", 0.8, 1000, measure)).toBe(Math.round((0.8 * 1000) / 5.5));
  });

  it("builds an rgba shadow colour from hex and opacity", () => {
    expect(colorWithOpacity("#000000", 0.5)).toBe("rgba(0, 0, 0, 0.5)");
    expect(colorWithOpacity("#fff", 1)).toBe("rgba(255, 255, 255, 1)");
    expect(colorWithOpacity("nope!", 1)).toHaveProperty("error");
  });
});

describe("font choice", () => {
  const has = (...families: string[]) => (family: string) => families.includes(family);

  it("uses the font asked for when it is there", () => {
    expect(chooseFont("Playfair Display", ["Georgia"], has("Playfair Display"), "Inter")).toEqual({ family: "Playfair Display", note: "" });
  });

  it("walks the fallbacks in order and says which one was used", () => {
    const choice = chooseFont("Cooper Black", ["Nope", "Georgia", "Times"], has("Georgia", "Times"), "Inter");
    expect(choice.family).toBe("Georgia");
    expect(choice.note).toMatch(/Cooper Black is not installed/);
  });

  it("ends on a serif for a serif name and a sans otherwise", () => {
    expect(chooseFont("Garamond Pro", [], has(), "Inter").family).toBe("serif");
    expect(chooseFont("Helvetica Neue Ultra", [], has(), "Inter").family).toBe("sans-serif");
  });
});

describe("the tools offered", () => {
  // The tool package cannot import the editor's lists, so its text must carry every effect the editor has.
  const source = readFileSync(resolve(process.cwd(), "../../packages/agent-bridge/src/tools-picture.ts"), "utf8");

  it("names every editor effect, and drop shadow, in apply_effect's list", () => {
    for (const name of EFFECT_NAMES) expect(source, name).toContain(`"${name}"`);
    expect(source).toContain("drop-shadow");
  });
});
