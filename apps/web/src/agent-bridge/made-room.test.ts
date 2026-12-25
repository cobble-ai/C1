import { describe, expect, it, vi } from "vitest";
import type { CodeOverlay, Project } from "@openreel/core";

vi.mock("./made-clips", async (original) => {
  const real = await original<typeof import("./made-clips")>();
  // Drawing needs a browser: every graphic is in the lower half here, so two on at once meet.
  const overlapping = async (clip: CodeOverlay, project: Project) => real.madeClips(project).filter((other) => other.id !== clip.id && other.start < clip.start + clip.duration && other.start + other.duration > clip.start);
  return { ...real, overlapping };
});
const { freeStart, freeStretches, gapsBetween, roomNotes, screenStretches } = await import("./made-room");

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
});
