import { describe, expect, it } from "vitest";
import type { MediaItem, Project } from "../types/project";
import { DEFAULT_TEXT_STYLE, DEFAULT_TEXT_TRANSFORM } from "../text/types";
import { makeFrameRate } from "./timecode";
import { buildProject, media } from "./__fixtures__/project";
import { exportTimeline, planRelink, relinkMedia, type InterchangeFormat } from "./index";
import type { SeqMedia } from "./model";

const rate = makeFrameRate(25, false);
const seq = (key: string, name: string, durationSec: number, extra: Partial<SeqMedia> = {}): SeqMedia => ({
  key, name, kind: "video", durationSec, rate, width: 1920, height: 1080, hasVideo: true, hasAudio: true, sampleRate: 48000, channels: 2, ...extra,
});
const bin = (id: string, name: string, type: MediaItem["type"], durationSec: number, extra: Partial<MediaItem> = {}): MediaItem => ({
  ...media(id, name, type, durationSec, 25, true), ...extra,
});

describe("planRelink", () => {
  it("matches by the importer's id, then name, then unique stem, then duration, and says how", () => {
    const items = [bin("m1", "a.mov", "video", 10), bin("m2", "b.mp4", "video", 20), bin("m3", "c.mp4", "video", 33)];
    const plan = planRelink(
      [
        seq("k0", "whatever", 99, { mediaItemId: "m3" }),
        seq("k1", "A.MOV", 10),
        seq("k2", "b.mov", 20.5), // stem "b" matches b.mp4 only
        seq("k3", "unknown shot", 33), // nothing by name; 33 s fits only m3, but m3 is claimed, so it is missing
        seq("k4", "other", 10.02), // within 0.1 s of m1, but m1 is claimed by name -> missing
      ],
      items,
    );
    expect([...plan.how.entries()]).toEqual([["k0", "id"], ["k1", "name"], ["k2", "stem"]]);
    expect(plan.linked.get("k1")?.id).toBe("m1");
    expect(plan.linked.get("k2")?.id).toBe("m2");
    expect(plan.missing.map((m) => m.key)).toEqual(["k3", "k4"]);
  });

  it("falls back to duration when exactly one unmatched item of the same kind fits", () => {
    const items = [bin("m1", "x.mov", "video", 12.04), bin("m2", "y.mov", "video", 50), bin("m3", "z.wav", "audio", 12)];
    const plan = planRelink([seq("k", "Shot A.mov", 12)], items);
    expect(plan.how.get("k")).toBe("duration");
    expect(plan.linked.get("k")?.id).toBe("m1"); // the audio file is the same length but the wrong kind
    expect(plan.missing).toEqual([]);
  });

  it("does not guess when two items fit, or when two sequence media want the same item", () => {
    const two = planRelink([seq("k", "gone.mov", 12)], [bin("m1", "p.mov", "video", 12), bin("m2", "q.mov", "video", 12.05)]);
    expect(two.linked.size).toBe(0);
    expect(two.missing.map((m) => m.key)).toEqual(["k"]);
    const shared = planRelink([seq("k1", "g1.mov", 12), seq("k2", "g2.mov", 12)], [bin("m1", "p.mov", "video", 12)]);
    expect(shared.linked.size).toBe(0);
    expect(shared.missing).toHaveLength(2);
  });

  it("tolerance is 0.1 s or one frame, whichever is larger", () => {
    const items = [bin("m1", "p.mov", "video", 10.09)];
    expect(planRelink([seq("k", "g.mov", 10)], items).how.get("k")).toBe("duration");
    expect(planRelink([seq("k", "g.mov", 10)], [bin("m1", "p.mov", "video", 10.2)]).missing).toHaveLength(1);
    // a 10 fps sequence: one frame is 0.1 s, so 0.1 still fits; at 24 fps one frame is shorter than the 0.1 s floor
    expect(planRelink([seq("k", "g.mov", 10, { rate: makeFrameRate(24, false) })], [bin("m1", "p.mov", "video", 10.099)]).how.get("k")).toBe("duration");
  });

  it("never matches images or placeholders by duration, and leaves zero-length media missing", () => {
    const img = bin("m1", "p.png", "image", 10);
    expect(planRelink([seq("k", "g.mov", 10)], [img]).missing).toHaveLength(1);
    expect(planRelink([seq("k", "g.png", 10, { kind: "image" })], [img]).how.has("k")).toBe(false);
    expect(planRelink([seq("k", "g.mov", 10)], [bin("m1", "p.mov", "video", 10, { isPlaceholder: true })]).missing).toHaveLength(1);
    expect(planRelink([seq("k", "g.mov", 0)], [bin("m1", "p.mov", "video", 0.05)]).missing).toHaveLength(1);
  });

  it("relinkMedia keeps its signature and returns just the matches", () => {
    const items = [bin("m1", "a.mov", "video", 10)];
    const linked = relinkMedia([seq("k", "a.mov", 10), seq("j", "nope", 77)], items);
    expect(linked).toBeInstanceOf(Map);
    expect([...linked.keys()]).toEqual(["k"]);
  });
});

describe("export report: Cobble's own layers", () => {
  const formats: InterchangeFormat[] = ["fcpxml", "xmeml", "otio", "edl"];
  const project = (): Project => {
    const base = buildProject(25);
    return {
      ...base,
      codeOverlays: [{ id: "co1", template: "counting-number", start: 2, duration: 3 }],
      motionInstances: [{ id: "mo1", trackId: "t-over", name: "Lower third" }],
    } as unknown as Project;
  };

  it.each(formats)("%s: code overlays and motion graphics are listed as dropped, with a plain reason", (format) => {
    const items = exportTimeline(project(), format).report.items;
    const overlay = items.find((i) => i.feature === "Code overlay");
    expect(overlay).toMatchObject({ severity: "dropped", clipId: "co1" });
    expect(overlay!.detail).toMatch(/Cobble draws this animation itself/);
    expect(overlay!.detail).toMatch(/Render it into the video/);
    const motion = items.find((i) => i.feature === "Motion graphic");
    expect(motion).toMatchObject({ severity: "dropped" });
    expect(motion!.detail).toMatch(/Cobble draws this animation itself/);
  });
});

describe("export report: titles", () => {
  it("names what a title loses (fonts and animation) and does not list the title itself as dropped", () => {
    const base = buildProject(25);
    const p = {
      ...base,
      timeline: { ...base.timeline, tracks: [...base.timeline.tracks, { id: "tt", type: "text", name: "Titles", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false }] },
      textClips: [{
        id: "x", trackId: "tt", text: "Hi", startTime: 0, duration: 2,
        style: { ...DEFAULT_TEXT_STYLE, strokeWidth: 4, letterSpacing: 3 },
        transform: DEFAULT_TEXT_TRANSFORM,
        animation: { preset: "fade" },
        keyframes: [],
      }],
    } as unknown as Project;
    for (const format of ["fcpxml", "xmeml", "otio"] as const) {
      const items = exportTimeline(p, format).report.items;
      expect(items.some((i) => i.feature === "Text clip" && i.severity === "dropped")).toBe(false);
      const t = items.filter((i) => i.feature === "Title styling");
      expect(t.length, `${format} reports title styling`).toBeGreaterThan(0);
      expect(t[0].severity).toBe("approximated");
      expect(t[0].detail).toMatch(/animation/);
      expect(t[0].detail).toMatch(/outline/);
    }
  });
});
