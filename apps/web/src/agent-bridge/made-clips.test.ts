import { describe, expect, it } from "vitest";
import { madeTemplate, STILL_TO_FILM, type CodeOverlay, type Project, type ProjectVideoPlan } from "@openreel/core";
import { changesFigures, readable, settingsFor, shotsUnder, startParams, unprovenFigures } from "./made-clips";
import { overlayKey } from "./overlay-renderer";
import { madeLengths, placeMade } from "../video-plan/made-lines";

const project = (patch: object = {}) => ({ settings: { width: 1080, height: 1920, frameRate: 30 }, timeline: { tracks: [], markers: [], subtitles: [] }, codeOverlays: [], ...patch }) as unknown as Project;
const overlay = (patch: Partial<CodeOverlay> = {}): CodeOverlay => ({ id: "m1", start: 0, duration: 3, code: "x", params: { text: "Day 1" }, made: { name: "Title", by: "template", fields: [] }, ...patch }) as CodeOverlay;

describe("a made clip's settings", () => {
  const fields = madeTemplate("big-number")!.fields;
  it("reads figures as people type them, and says what is wrong with the rest", () => {
    expect(settingsFor(fields, { value: "1,200" })).toEqual({ params: { value: 1200 } });
    expect(settingsFor(fields, { value: "lots" })).toHaveProperty("error");
    expect(settingsFor(fields, { nonsense: 1 })).toHaveProperty("error");
    expect(settingsFor(madeTemplate("building-list")!.fields, { items: "A login\n\n Export " })).toEqual({ params: { items: ["A login", "Export"] } });
  });
  it("keeps words readable on their card", () => {
    expect(readable({ background: "card", color: "#FFFFFF", backgroundColor: "#F4F4F4" }).backgroundColor).toBe("#101010");
    expect(readable({ background: "card", color: "#101010", backgroundColor: "#101010" }).backgroundColor).toBe("#F4F4F4");
    expect(readable({ background: "none", color: "#101010", backgroundColor: "#101010" }).backgroundColor).toBe("#101010");
  });
  it("puts a countdown clear of the face unless a place is given", () => {
    expect(startParams("progress", project(), { mode: "countdown" }).place).toBe("top right");
    expect(startParams("progress", project(), { mode: "countdown", place: "centre" }).place).toBe("centre");
  });
  it("names the figures nobody gave", () => {
    const clip = overlay({ params: { value: 9000, label: "users" } });
    expect(unprovenFigures(clip, [{ text: "9,000" }], new Set(["160"]))).toEqual(["9000"]);
    expect(unprovenFigures(clip, [{ text: "160" }], new Set(["160"]))).toEqual([]);
    expect(changesFigures({ value: 1 }, { value: 2 }, fields)).toBe(true);
    expect(changesFigures({ value: 1, x: 0.1, countSeconds: 1 }, { value: 1, x: 0.4, countSeconds: 2 }, [...fields, { key: "x", label: "Left", type: "number" }], "big-number")).toBe(false);
    expect(changesFigures({ value: 1, color: "#FFFFFF" }, { value: 1, color: "#FF8A00" }, fields)).toBe(false);
  });
});

describe("where a made clip sits", () => {
  it("looks at every shot it runs over, not only the last", () => {
    const cut = project({ timeline: { tracks: [{ id: "v", clips: [{ startTime: 0, duration: 2 }, { startTime: 2, duration: 4 }] }], markers: [], subtitles: [] } });
    expect(shotsUnder(cut, { start: 1, duration: 3 })).toEqual([1.5, 3]);
    expect(shotsUnder(cut, { start: 3, duration: 2 })).toEqual([4]);
    expect(shotsUnder(cut, { start: 1.95, duration: 2 })).toHaveLength(1);
  });
});

describe("which pictures are kept", () => {
  const size = { width: 1080, height: 1920 };
  it("stays the same when a clip only moves; a setting, length, frame rate or size draws it again", () => {
    const key = overlayKey(overlay(), size, 30);
    expect(overlayKey(overlay({ start: 9 }), size, 30)).toBe(key);
    expect(overlayKey(overlay({ params: { text: "Day 2" } }), size, 30)).not.toBe(key);
    expect(overlayKey(overlay({ duration: 4 }), size, 30)).not.toBe(key);
    expect(overlayKey(overlay(), size, 60)).not.toBe(key);
    expect(overlayKey(overlay(), { width: 540, height: 960 }, 30)).not.toBe(key);
  });
});

describe("a graphic made for a plan line", () => {
  const spec = overlay({ id: "g", made: { name: "Number", by: "template", fields: [], lineId: "l2" } });
  const state = { made: { l2: spec } } as unknown as ProjectVideoPlan;
  const lines = [{ lineId: "l1", start: 0, end: 2, stillToFilm: false }, { lineId: "l2", start: 2, end: 5, stillToFilm: true }];
  const result = (range = { oldEnd: 0, newEnd: 0 }) => ({ lines, range }) as unknown as Parameters<typeof placeMade>[2];
  it("keeps room for the line, fills it, and takes its Still to film marker away", () => {
    expect(madeLengths(state, [{ lineId: "l1", seconds: 2 }, { lineId: "l2", seconds: 3 }])).toEqual({ l2: 3 });
    const placed = placeMade(project({ timeline: { tracks: [], markers: [{ id: "k", time: 2, label: `${STILL_TO_FILM}: x` }, { id: "other", time: 2, label: "Mine" }] } }), state, result());
    expect(placed.markerIds).toEqual(["k"]);
    expect(placed.overlays).toEqual([{ ...spec, start: 2, duration: 3 }]);
  });
  it("a rebuild keeps one of it, leaves the person's own graphics, and moves later ones with the cut", () => {
    const own = overlay({ id: "own", start: 8 });
    const twice = placeMade(project({ codeOverlays: [{ ...spec, start: 1 }, own] }), state, result());
    expect(twice.overlays.map((item) => item.id)).toEqual(["own", "g"]);
    const one = placeMade(project({ codeOverlays: [{ ...spec, start: 1 }, own] }), state, { lines: [lines[1]], range: { oldEnd: 4, newEnd: 5 } } as unknown as Parameters<typeof placeMade>[2], "l2");
    expect(one.overlays.find((item) => item.id === "own")!.start).toBe(9);
  });
});
