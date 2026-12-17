import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { importTimeline, type TimelineImportResult } from "./index";

/**
 * Import tests on real files written by other tools (Apache-2.0, see __fixtures__/samples/SOURCES.md).
 * They check the importers against files nobody here wrote: counts, timing, speed, markers, and that what could
 * not be brought over is listed in plain words.
 */

const dir = join(dirname(fileURLToPath(import.meta.url)), "__fixtures__", "samples");
const read = (name: string): string => readFileSync(join(dir, name), "utf8");
const load = (name: string, frameRate = 24): ReturnType<typeof importTimeline> => importTimeline(read(name), { mediaItems: [], frameRate });
const clipsOf = (r: TimelineImportResult) => r.tracks.flatMap((t) => t.clips);
const features = (r: TimelineImportResult): string[] => (r.importReport?.items ?? []).map((i) => i.feature);
const fpsOf = (r: TimelineImportResult): number => r.settings.frameRate;

describe("OTIO sample files", () => {
  it("simple_cut: four clips back to back at 24 fps, nothing lost", () => {
    const r = load("otio-simple_cut.otio");
    expect(r.format).toBe("otio");
    expect(r.clipCount).toBe(4);
    expect(r.settings.frameRate).toBe(24);
    const clips = clipsOf(r);
    for (let i = 1; i < clips.length; i++) expect(clips[i].startTime).toBeCloseTo(clips[i - 1].startTime + clips[i - 1].duration, 6);
    expect(r.importReport?.items).toEqual([]);
  });

  it("multitrack: three tracks keep their clip counts and order", () => {
    const r = load("otio-multitrack.otio");
    expect(r.tracks.map((t) => t.clips.length).sort()).toEqual([1, 1, 3]);
    expect(r.clipCount).toBe(5);
  });

  it("screening_example: clip markers come in on the clips", () => {
    const r = load("otio-screening_example.otio");
    const withMarkers = clipsOf(r).filter((c) => (c.markers?.length ?? 0) > 0);
    expect(withMarkers).toHaveLength(2);
    expect(withMarkers.flatMap((c) => c.markers!).map((m) => m.label)).toEqual(["ANIM FIX NEEDED", "ANIM FIX NEEDED", ""]);
  });

  it("nested_example: the stacks come in; the freeze-frame effect and empty stacks are listed", () => {
    const r = load("otio-nested_example.otio");
    expect(r.clipCount).toBe(6);
    const items = r.importReport!.items;
    expect(items.find((i) => i.feature === "Effects")?.detail).toMatch(/FreezeFrame/);
    expect(items.filter((i) => i.feature === "Nested sequence").every((i) => i.severity === "dropped")).toBe(true);
  });

  it("generator_reference_test: a colour-bars generator is not media; it is listed as dropped", () => {
    const r = load("otio-generator_reference_test.otio");
    expect(r.clipCount).toBe(0);
    expect(r.importReport!.items).toEqual([expect.objectContaining({ severity: "dropped", feature: "Generator" })]);
  });

  it("clip_example and transition: a transition that touches no clips is reported, not silently dropped", () => {
    expect(features(load("otio-clip_example.otio"))).toContain("Transition");
    const t = load("otio-transition.otio");
    expect(t.tracks[0].transitions.length).toBeGreaterThan(0);
  });
});

describe("EDL sample files", () => {
  it("speed_effects_small: M2 speeds and freeze frames", () => {
    const r = load("edl-speed_effects_small.edl");
    const clips = clipsOf(r);
    expect(clips).toHaveLength(5);
    // event 5 plays at 47.6 fps in a 24 fps list: about 1.98x
    expect(clips[4].speed).toBeCloseTo(47.6 / 24, 2);
    // event 2 is a freeze: a held source frame, so a very slow clip, not a normal-speed one
    expect(clips[1].speed).toBeLessThan(0.1);
    expect(clips[1].duration).toBeCloseTo(17 / 24, 3);
    expect(features(r).filter((f) => f === "Freeze frame")).toHaveLength(2);
  });

  it("gap_test: jumps in record time become gaps", () => {
    const r = load("edl-gap_test.edl");
    expect(clipsOf(r).map((c) => Math.round(c.startTime * 24))).toEqual([0, 40, 102]);
  });

  it("screening_example: locators come in as markers with their colour", () => {
    const r = load("edl-screening_example.edl");
    expect(r.clipCount).toBe(9);
    expect(r.markers).toHaveLength(3);
    expect(r.markers[0]).toMatchObject({ label: "ANIM FIX NEEDED", color: "#ef4444" });
    expect(r.markers.find((m) => m.color === "#22c55e")).toBeDefined(); // GREEN
  });

  it("dissolve_test and wipe_test: a dissolve is kept, a wipe is imported as a cut and listed", () => {
    expect(load("edl-dissolve_test.edl").tracks[0].transitions.length).toBeGreaterThan(0);
    const wipe = load("edl-wipe_test.edl");
    expect(wipe.importReport!.items).toEqual([expect.objectContaining({ severity: "approximated", feature: "Transition" })]);
    expect(wipe.importReport!.items[0].detail).toMatch(/wipe/);
  });

  it("25fps: reads at the rate it is told", () => {
    const r = load("edl-25fps.edl", 25);
    expect(fpsOf(r)).toBe(25);
    expect(r.clipCount).toBe(4);
  });

  it("cdl and premiere_example: colour decisions are listed as dropped", () => {
    expect(features(load("edl-cdl.edl"))).toContain("Colour (CDL)");
    expect(load("edl-premiere_example.edl").clipCount).toBe(2);
  });
});

describe("xmeml sample files", () => {
  it("premiere_example: 18 clips on 9 tracks, three timeline markers, clip markers kept", () => {
    const r = load("xmeml-premiere_example.xml");
    expect(r.clipCount).toBe(18);
    expect(r.tracks).toHaveLength(9);
    expect(r.markers).toHaveLength(3);
    expect(fpsOf(r)).toBe(30);
    expect(clipsOf(r).some((c) => (c.markers?.length ?? 0) > 0)).toBe(true);
    expect(features(r)).toContain("Transition");
  });

  it("premiere_generators: a colour matte is not media; it is listed, with the clip's effect", () => {
    const r = load("xmeml-premiere_generators.xml");
    expect(r.importReport!.items.map((i) => `${i.severity}:${i.feature}`)).toEqual(expect.arrayContaining(["dropped:Generator", "dropped:Video effects"]));
    expect(r.textClips).toBeUndefined();
  });

  it("premiere_enable_property: switched-off clips are imported on and listed", () => {
    const r = load("xmeml-premiere_enable_property.xml", 25);
    expect(features(r).filter((f) => f === "Disabled clip")).toHaveLength(5);
    expect(r.importReport!.items.find((i) => i.feature === "Disabled clip")?.detail).toMatch(/switched off/);
  });

  it("hiero export (version 5) and a bare track file import without error", () => {
    expect(load("xmeml-hiero_xml_export.xml").clipCount).toBe(2);
    expect(load("xmeml-sample_just_track.xml", 30).clipCount).toBe(0);
  });
});

describe("FCPXML sample files", () => {
  for (const name of ["fcpxml-fcpx_project.fcpxml", "fcpxml-fcpx_example.fcpxml"]) {
    it(`${name}: 19 clips on four lanes at 30 fps; what could not be imported is listed`, () => {
      const r = load(name, 30);
      expect(r.format).toBe("fcpxml");
      expect(r.clipCount).toBe(19);
      expect(r.tracks).toHaveLength(4);
      expect(fpsOf(r)).toBe(30);
      expect(r.markers.length).toBe(5);
      const items = r.importReport!.items;
      expect(items.filter((i) => i.feature === "Unsupported clip").length).toBe(7);
      expect(items.find((i) => i.feature === "Transition")?.severity).toBe("dropped");
      // every warning has a plain-words line in the loss list
      expect(items.length).toBe(r.warnings.length);
    });
  }

  it("a library of clips with no project says so in plain words", () => {
    expect(() => load("fcpxml-fcpx_clips.fcpxml")).toThrow(/does not contain a sequence/);
  });
});
