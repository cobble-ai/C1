import { describe, expect, it } from "vitest";
import { asideSpans, captionsAside, madeHasWords } from "./captions-aside";
import type { CodeOverlay } from "../overlays/code-overlay";

const cue = (id: string, startTime: number, endTime: number) => ({ id, startTime, endTime });
const made = (start: number, duration: number, params: Record<string, string | number | string[]> = { title: "Forty cages" }, template = "title-card") => ({
  id: "m", start, duration, code: "", params, template, made: { name: "Title", by: "template" as const, fields: [{ key: "title", label: "Title", type: "text" as const }, { key: "place", label: "Place", type: "text" as const }] },
}) as unknown as CodeOverlay;
const title = (startTime: number, duration: number, metadata?: Record<string, unknown>) => ({ text: "Forty cages", startTime, duration, ...(metadata ? { metadata } : {}) });

describe("captions step aside", () => {
  it("leaves the list alone when nothing is up", () => {
    const cues = [cue("a", 0, 1)];
    expect(captionsAside(cues, [])).toBe(cues);
    expect(captionsAside(cues, [{ start: 2, end: 3 }])).toBe(cues);
  });
  it("stops at a title and comes back after it, without a flash", () => {
    const spans = asideSpans([made(2, 2)]);
    expect(captionsAside([cue("a", 0, 1.9), cue("b", 1, 2.5), cue("c", 2.5, 3.5), cue("d", 3.8, 5), cue("e", 1.8, 2.4)], spans)).toEqual([cue("a", 0, 1.9), cue("b", 1, 2), cue("d", 4, 5)]);
  });
  it("counts written titles, not a name that stays up", () => {
    expect(asideSpans([], [], { tracks: [{ type: "video", clips: [{ startTime: 3, duration: 2, metadata: { planReads: true } }, { startTime: 6, duration: 2, metadata: { planReads: true, captions: "stay" } }, { startTime: 9, duration: 1, metadata: {} }] }] } as never)).toEqual([{ start: 3, end: 5 }]);
    expect(asideSpans([], [title(0, 3), title(0, 30)])).toEqual([{ start: 0, end: 3 }]);
  });
  it("keeps the captions when the person asked for both", () => {
    expect(asideSpans([made(0, 2, { title: "Hi", captions: "stay" })], [title(4, 2, { captions: "stay" })])).toEqual([]);
  });
  it("ignores a drawing without words", () => {
    expect(madeHasWords(made(0, 2, { place: "bottom" }, "highlight-box"))).toBe(false);
    expect(madeHasWords(made(0, 2))).toBe(true);
    expect(madeHasWords({ ...made(0, 2), made: undefined })).toBe(false);
  });
});
