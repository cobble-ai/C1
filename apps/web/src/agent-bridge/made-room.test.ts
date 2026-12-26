import { describe, expect, it, vi } from "vitest";
import type { CodeOverlay, Project } from "@openreel/core";

vi.mock("./made-clips", async (original) => {
  const real = await original<typeof import("./made-clips")>();
  // Drawing needs a browser: every graphic is in the lower half here, so two on at once meet.
  const overlapping = async (clip: CodeOverlay, project: Project) => real.madeClips(project).filter((other) => other.id !== clip.id && other.start < clip.start + clip.duration && other.start + other.duration > clip.start);
  return { ...real, overlapping };
});
// One face, high in the frame, whenever the talking clip shows.
vi.mock("../services/faces/faces-over", async (original) => ({
  ...await original<typeof import("../services/faces/faces-over")>(),
  facesOver: async (_: Project, start: number, end: number) => (start < 3 || end > 6 ? [{ at: start, faces: [{ x: 300, y: 200, w: 400, h: 500 }], guess: false }] : [{ at: start, faces: [], guess: false }]),
}));
const { inDrawingOrder } = await import("./overlay-renderer");
const { arriveSeconds, dimsFace, freeStart, freeStretches, gapsBetween, roomNotes, screenStretches, standStill, stillNote } = await import("./made-room");

const clip = (id: string, startTime: number, duration: number, mediaId: string) => ({ id, startTime, duration, mediaId, inPoint: 0, outPoint: duration, transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, opacity: 1, anchor: { x: 0.5, y: 0.5 } } });
const made = (id: string, start: number, duration: number, patch: Partial<CodeOverlay> = {}) => ({ id, start, duration, code: "x", params: {}, made: { name: id, by: "template", fields: [] }, ...patch }) as unknown as CodeOverlay;
/** 12 s: talking, a screen recording from 3 to 6, talking again. */
const cut = (overlays: CodeOverlay[]) => ({
  settings: { width: 1080, height: 1920, frameRate: 30 },
  mediaLibrary: { items: [{ id: "talk", type: "video", metadata: { width: 1080, height: 1920 } }, { id: "app", type: "video", metadata: { width: 1080, height: 1920 } }] },
  timeline: { tracks: [{ id: "v", type: "video", clips: [clip("a", 0, 3, "talk"), clip("b", 3, 3, "app"), clip("c", 6, 6, "talk")] }], markers: [], subtitles: [] },
  codeOverlays: overlays, videoPlan: { mediaKinds: { talk: { kind: "talking" }, app: { kind: "screen" } }, plan: { lines: [] } },
}) as unknown as Project;
const reading = { texts: [], box: { x: 0, y: 1000, w: 1000, h: 500 } } as never;

describe("room for a graphic (prompt 29)", () => {
  it("finds the gaps, whatever order the graphics are in", () => {
    expect(gapsBetween([{ start: 4, end: 6 }, { start: 0, end: 2 }, { start: 1, end: 3 }], 10)).toEqual([{ start: 3, end: 4 }, { start: 6, end: 10 }]);
  });
  it("counts a screen recording as taken, and uses it only when nothing else is left", () => {
    expect(screenStretches(cut([]))).toEqual([{ start: 3, end: 6 }]);
    expect(freeStretches(cut([made("title", 0, 3)]))).toEqual([{ start: 6, end: 12 }]);
    expect(freeStart(cut([made("title", 0, 3), made("chart", 3, 3)]), { id: "chart", start: 3, duration: 3 })).toBe(6);
    expect(freeStart(cut([made("title", 0, 2.9), made("end", 6.1, 6)]), { id: "chart", start: 1, duration: 2.8 })).toBe(3);
    expect(freeStart(cut([made("all", 0, 12)]), { id: "chart", start: 1, duration: 3 })).toBeNull();
  });
  it("asks the older chart to make room for a box round the picture under it", async () => {
    const chart = made("chart", 3, 3);
    const box = made("box", 3, 3, { template: "highlight-box", params: { x: 0.1, y: 0.55, w: 0.8, h: 0.2 } });
    const [note] = await roomNotes(box, cut([chart, box]), reading);
    expect(note).toMatch(/^chart \(chart\) sits on what you put the box round: move chart to start at 6/);
    expect(note).toMatch(/don't ask the person/);
  });
  it("tells a chart that hides the screen recording where it would hide nothing", async () => {
    const chart = made("chart", 3, 3);
    expect(await roomNotes(chart, cut([chart]), reading)).toEqual([expect.stringMatching(/^It hides the screen recording under it\..*start it at 6/)]);
    const later = made("chart", 7, 3);
    expect(await roomNotes(later, cut([later]), reading)).toEqual([]);
  });
  it("puts the later graphic after the last shot when there is no room for it, so neither is too short to read", async () => {
    const all = made("all", 0, 12), late = made("late", 7, 3);
    const [note] = await roomNotes(late, cut([all, late]), reading);
    expect(note).toMatch(/start late at 12(\.0+)? ?s?, after the last shot/);
  });
  it("a box does not darken a face, and never the graphic beside it", async () => {
    const box = (start: number, dim?: number) => made("box", start, 2, { template: "highlight-box", params: { x: 0.1, y: 0.7, w: 0.8, h: 0.2, ...(dim === undefined ? {} : { dim }) } });
    expect(await dimsFace(box(0), cut([]))).toBe(true);
    expect(await dimsFace(box(0, 0), cut([]))).toBe(false);
    expect(await dimsFace(box(3.5), cut([]))).toBe(false);
    expect(inDrawingOrder([made("number", 3, 3), box(3)]).map((item) => item.id)).toEqual(["box", "number"]);
  });
});

describe("words that stand still long enough to be read (prompt 31)", () => {
  const still = (clip: CodeOverlay) => clip.duration - arriveSeconds(clip) - 0.35;
  it("leaves one alone that already does", () => {
    const title = made("t", 0, 2.6, { template: "title-card" });
    expect(standStill(title, 2, 1, cut([]))).toBe(title);
  });
  it("stays up longer first, as far as it hides nothing", () => {
    const one = standStill(made("t", 6, 1.8, { template: "big-number" }), 2, 1, cut([]));
    expect(one.start).toBe(6);
    expect(one.duration).toBeCloseTo(2.35);
    expect(one.params?.speed).toBeUndefined();
  });
  it("then arrives quicker, but never pops", () => {
    // The screen recording starts at 3 s and the video at 0: no longer than that.
    const title = standStill(made("t", 0, 2, { template: "title-card" }), 2, 1, cut([]));
    expect(title.duration).toBeCloseTo(2.35);
    const between = [made("a", 0, 6), made("b", 8, 2)];
    const tight = standStill(made("t", 6.2, 1.6, { template: "title-card" }), 2, 1, cut(between));
    expect([tight.start, tight.start + tight.duration]).toEqual([expect.closeTo(6.1), expect.closeTo(7.9)]);
    expect(tight.params?.speed).toBe(2.5);
    expect(still(tight)).toBeGreaterThan(1.2);
  });
  it("over a screen recording already, keeps clear of other graphics only, and starts a moment sooner", () => {
    const number = standStill(made("t", 4.2, 1.6, { template: "big-number" }), 2, 1, cut([made("title", 0, 2), made("chart", 6, 3, { template: "line-chart" })]));
    expect(number.start).toBeCloseTo(3.9);
    expect(number.start + number.duration).toBeCloseTo(5.9);
    expect(still(number)).toBeGreaterThanOrEqual(1.4);
  });
  it("counts a chart's drawing and a number's counting as arriving", () => {
    expect(arriveSeconds({ template: "line-chart", params: { drawSeconds: 1.6 } })).toBeCloseTo(1.12);
    expect(arriveSeconds({ template: "big-number", params: { countSeconds: 1, speed: 2 } })).toBe(0.5);
    expect(arriveSeconds({ template: "title-card", params: {} })).toBe(0.5);
  });
  it("says at once what still doesn't fit, and where there is room", () => {
    const number = made("t", 6, 1, { template: "big-number" });
    expect(stillNote({ ...number, duration: 2.4 }, 2, 1, cut([]))).toBe("");
    expect(stillNote(number, 2, 1, cut([]))).toBe("Its words stand still for 0.2s and need 1.5s. There is room for 2.4s from 6s.");
    expect(stillNote(number, 2, 1, cut([made("all", 0, 12)]))).toContain("a card of its own after the last shot (start 12s, place full, background solid)");
    expect(stillNote(made("t", 6, 1.4, { template: "highlight-box" }), 1, 1, cut([]))).toContain("Leave its label out");
    expect(stillNote(made("t", 6, 0.4), 0, 1, cut([]))).toBe("");
  });
  it("waits longer for somebody who likes it slow", () => {
    expect(standStill(made("t", 6, 2, { template: "title-card" }), 2, 1.5, cut([])).duration).toBeGreaterThan(standStill(made("t", 6, 2, { template: "title-card" }), 2, 1, cut([])).duration);
  });
});
