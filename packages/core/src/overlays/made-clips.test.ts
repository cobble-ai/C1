import { describe, expect, it } from "vitest";
import { renderOverlay, type OverlayParam } from "./code-overlay";
import { PLAIN_MADE_INFO } from "./made-kit";
import { isGraphicShot, madeFindings, secondsToReadTwice } from "./made-review";
import { figuresIn, MADE_FONTS, MADE_LOOK_FIELDS, MADE_TEMPLATES, madeTemplate } from "./made-templates";

const TALL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const draw = (id: string, t: number, params: Record<string, OverlayParam> = {}, size = TALL, info = {}) => {
  const template = madeTemplate(id)!;
  const frame = renderOverlay(template.code, t, "auto", { ...template.params, ...params }, size, { ...PLAIN_MADE_INFO, duration: template.seconds, ...info });
  if ("error" in frame) throw new Error(`${id}: ${frame.error}`);
  return frame.svg;
};
const words = (svg: string) => [...svg.matchAll(/<(?:text|tspan)[^>]*>([^<]*)</g)].map((match) => match[1]).join(" ");
const GOOD: Record<string, Record<string, OverlayParam>> = {
  "title-card": { text: "Day 1", subtitle: "From zero" }, "lower-third": { name: "Ada", role: "Founder" }, "big-number": { value: 1160, label: "downloads" },
  "bar-chart": { points: ["Mon: 3", "Tue: 7"] }, "line-chart": { points: ["Start: 200", "3 months: 1,000"] }, "building-list": { items: ["One", "Two"] },
  quote: { text: "It works" }, "highlight-box": { label: "Here" }, progress: {}, "end-card": { text: "Follow along" },
};

describe("made clip templates", () => {
  it("are the ten, each with named settings, a default for every one, and no brand colour", () => {
    expect(MADE_TEMPLATES.map((item) => item.id)).toEqual(["title-card", "lower-third", "big-number", "bar-chart", "line-chart", "building-list", "quote", "highlight-box", "progress", "end-card"]);
    for (const item of MADE_TEMPLATES) {
      for (const field of item.fields) expect(field.label, `${item.id}.${field.key}`).toMatch(/^[A-Z]/);
      for (const key of Object.keys(item.params)) expect(item.fields.some((field) => field.key === key) || (item.id !== "highlight-box" && ["x", "y", "w", "h"].includes(key)), `${item.id}.${key}`).toBe(true);
      for (const field of MADE_LOOK_FIELDS) expect(item.fields).toContainEqual(field);
      expect(item.params.color).toBe("#FFFFFF");
      expect(item.code).not.toMatch(/FF5C00|orange|var\(--/i);
    }
    expect(new Set(MADE_FONTS).size).toBe(MADE_FONTS.length);
  });

  it("draw the same frame for the same settings, at both shapes, with nothing but the drawing on a clear canvas", () => {
    for (const { id, seconds } of MADE_TEMPLATES) for (const size of [TALL, WIDE]) {
      const at = seconds / 2;
      const svg = draw(id, at, GOOD[id], size);
      expect(svg, id).toBe(draw(id, at, GOOD[id], size));
      expect(svg).toContain(`viewBox="0 0 ${size.width} ${size.height}"`);
      expect(svg, id).not.toMatch(/NaN|undefined|Infinity/);
      // Transparent unless it is a full card: no rectangle the size of the frame.
      if (id !== "end-card" && id !== "highlight-box") expect(svg, id).not.toMatch(new RegExp(`<rect[^>]*width="${size.width}"[^>]*height="${size.height}"`));
    }
    expect(draw("title-card", 1.5, { ...GOOD["title-card"], background: "solid", place: "full" })).toMatch(/<rect[^>]*width="1080"[^>]*height="1920"/);
  });

  it("move on the clip's own clock: the same second is the same frame at 24, 30 and 60 frames a second", () => {
    for (const { id } of MADE_TEMPLATES) for (const second of [0, 0.5, 1, 2]) {
      const at = [24, 30, 60].map((fps) => draw(id, Math.floor(second * fps + 1e-6) / fps, GOOD[id], TALL, { fps }));
      expect(at[1], `${id} at ${second}`).toBe(at[0]);
      expect(at[2], `${id} at ${second}`).toBe(at[0]);
    }
    // Slower is the same movement later.
    const counting = { ...GOOD["big-number"], countSeconds: 1.2 };
    expect(draw("big-number", 1, { ...counting, speed: 0.5 })).not.toBe(draw("big-number", 1, counting));
  });

  it("are quiet: half a second to come in, then still, with nothing behind the words, and no accent bar", () => {
    for (const { id, params } of MADE_TEMPLATES) {
      expect(params.font, id).toBe("Geist");
      if (id !== "end-card") expect(params.background, id).toBe("none");
    }
    // What there is to read doesn't move once it is in; only what was asked to move does.
    for (const id of ["title-card", "lower-third", "big-number", "quote", "highlight-box"]) {
      expect(draw(id, 0.25, GOOD[id]), id).not.toBe(draw(id, 0.5, GOOD[id]));
      expect(draw(id, 0.5, GOOD[id]), id).toBe(draw(id, 2, GOOD[id]));
    }
    expect(words(draw("big-number", 0.1, GOOD["big-number"]))).toMatch(/1,160/);
    expect(draw("lower-third", 1, GOOD["lower-third"])).not.toMatch(/<rect/);
    // Bars, lines, lists, quotes and progress are only made when somebody asks.
    expect(MADE_TEMPLATES.filter((item) => item.asked).map((item) => item.id)).toEqual(["bar-chart", "line-chart", "building-list", "quote", "progress"]);
  });

  it("stand odd input: very long text, nothing, zero, below zero, markup, and ten points", () => {
    const long = "Supercalifragilistic ".repeat(20);
    for (const { id, fields, seconds } of MADE_TEMPLATES) {
      const text = Object.fromEntries(fields.filter((field) => field.type === "text").map((field) => [field.key, long]));
      const empty = Object.fromEntries(fields.filter((field) => field.type === "text").map((field) => [field.key, ""]));
      const lines = Object.fromEntries(fields.filter((field) => field.type === "lines" && field.key !== "moveTo").map((field) => [field.key, Array.from({ length: 10 }, (_, i) => `Week ${i + 1} of it: ${i * 40 - 120}`)]));
      const none = Object.fromEntries(fields.filter((field) => field.type === "lines").map((field) => [field.key, []]));
      const markup = Object.fromEntries(fields.filter((field) => field.type === "text").map((field) => [field.key, `<script>&"'`]));
      for (const params of [{ ...text, ...lines }, { ...empty, ...none }, { ...GOOD[id], ...markup }, { ...GOOD[id], opacity: 0 }]) for (const t of [0, seconds / 2, seconds]) for (const size of [TALL, WIDE]) {
        const svg = draw(id, t, params, size);
        expect(svg, id).not.toMatch(/NaN|undefined|Infinity|<script/);
        expect(svg, id).not.toMatch(/(width|height|r)="-/);
      }
    }
    for (const value of [0, -12, 1234567.5]) expect(draw("big-number", 3, { value, label: "x" })).not.toMatch(/NaN/);
    expect(words(draw("big-number", 3, { value: 1160, label: "downloads" }))).toMatch(/1,160.*downloads/);
    expect(words(draw("big-number", 3, { value: -12, label: "x" }))).toMatch(/[-−]12/);
    const ten = draw("bar-chart", 4, { points: Array.from({ length: 10 }, (_, i) => `W${i + 1}: ${i}`) });
    for (let i = 1; i <= 10; i += 1) expect(words(ten)).toContain(`W${i}`);
  });

  it("a line chart names only the points it was given", () => {
    const text = words(draw("line-chart", 4, { points: ["Start: 200", "3 months: 1,000"] }));
    expect(text).toContain("1,000");
    expect(text).toContain("200");
    expect(text).not.toMatch(/\b(400|600|800)\b/);
  });
});

describe("made clips in a review", () => {
  const look = { id: "m", name: "Big number", start: 2, seconds: 3, frame: TALL, face: 0, texts: [{ text: "160 downloads", px: 120 }] };
  it("finds text too small, gone too soon, over the face, or not drawn", () => {
    expect(madeFindings([look])).toEqual([]);
    const kinds = (change: object) => madeFindings([{ ...look, ...change }]).map((finding) => finding.kind);
    expect(kinds({ texts: [{ text: "160 downloads", px: 14 }] })).toEqual(["made-small"]);
    expect(kinds({ seconds: 0.4, texts: [{ text: "A whole sentence that takes a while to read out loud", px: 100 }] })).toEqual(["made-short"]);
    expect(kinds({ face: 0.6 })).toEqual(["made-face"]);
    expect(kinds({ face: null })).toEqual([]);
    // A found face is a whole head, so little may be covered; a guess can be off by more, and says that it is one.
    expect(kinds({ face: 0.1 })).toEqual(["made-face"]);
    expect(kinds({ face: 0.03 })).toEqual([]);
    expect(kinds({ face: 0.1, faceGuess: true })).toEqual([]);
    expect(madeFindings([{ ...look, face: 0.6, faceGuess: true }])[0].detail).toContain("guess");
    expect(kinds({ error: "ReferenceError" })).toEqual(["made-broken"]);
    expect(secondsToReadTwice([{ text: "one two three four five six" }])).toBeGreaterThan(secondsToReadTwice([{ text: "one" }]));
  });
  it("knows a graphic shot from something to film", () => {
    for (const note of ["a chart of followers", "Big number: 160", "text on screen: Day 1", "title card", "animated list"]) expect(isGraphicShot(note), note).toBe(true);
    for (const note of [undefined, "", "screen recording of the timeline", "me at the desk", "B-roll of typing", "footage of a chart on a wall"]) expect(isGraphicShot(note), String(note)).toBe(false);
  });
  it("reads figures the way people write them", () => {
    expect(figuresIn("from 200 to 1,000")).toEqual(["200", "1000"]);
    expect(figuresIn(["Jan 5: 1,200", "Feb: 0.5"])).toEqual(["1200", "0.5"]);
  });
});
