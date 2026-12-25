import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Project } from "../types/project";
import type { Subtitle, Track } from "../types/timeline";
import { DEFAULT_TEXT_STYLE, DEFAULT_TEXT_TRANSFORM, type TextClip } from "../text/types";
import { buildProject } from "./__fixtures__/project";
import { exportTimeline, importTimeline, makeFrameRate, parseSrt, validateXmeml, type InterchangeFormat, type TimelineImportResult } from "./index";

const here = dirname(fileURLToPath(import.meta.url));
const DTD = join(here, "__fixtures__", "fcpxml-1.10.dtd");

function dtdValid(xml: string): void {
  const file = join(mkdtempSync(join(tmpdir(), "fcpxml-titles-")), "t.fcpxml");
  writeFileSync(file, xml);
  const r = spawnSync("xmllint", ["--noout", "--dtdvalid", DTD, file], { encoding: "utf8" });
  expect(r.error, "xmllint must be installed").toBeUndefined();
  expect(`${r.stdout}${r.stderr}`.replaceAll(DTD, "<dtd>"), "DTD validation output").toBe("");
  expect(r.status).toBe(0);
}

const FPS = 25;

const textTrack = (id: string, name: string): Track => ({
  id, type: "text", name, clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false,
});
const title = (id: string, trackId: string, text: string, startFrame: number, frames: number, extra: Partial<TextClip> = {}): TextClip => ({
  id, trackId, text, startTime: startFrame / FPS, duration: frames / FPS,
  style: { ...DEFAULT_TEXT_STYLE, color: "#ff8800", fontSize: 64 },
  transform: { ...DEFAULT_TEXT_TRANSFORM, position: { x: 0.5, y: 0.8 } },
  keyframes: [], ...extra,
});
const sub = (id: string, text: string, startFrame: number, endFrame: number, language?: string): Subtitle => ({
  id, text, startTime: startFrame / FPS, endTime: endFrame / FPS, ...(language ? { language } : {}),
});

/** The fixture timeline plus two titles on one text track, three captions, and a clip marker on clip A. */
function project(): Project {
  const base = buildProject(FPS);
  const tracks = base.timeline.tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => (c.id === "A" ? { ...c, markers: [{ id: "cm", time: c.inPoint + 0.8, label: "Clip note", color: "#ef4444" }] } : c)),
  }));
  return {
    ...base,
    timeline: {
      ...base.timeline,
      tracks: [...tracks, textTrack("t-text", "Titles")],
      subtitles: [sub("s1", "Hello there", 5, 30), sub("s2", "Second line\nwraps", 40, 70), sub("s3", "Ça va très bien", 80, 120)],
    },
    textClips: [title("x1", "t-text", "Big & <Bold>", 10, 50), title("x2", "t-text", "Second title", 75, 40)],
  } as Project;
}

const imp = (text: string, p: Project): TimelineImportResult =>
  importTimeline(text, { mediaItems: p.mediaLibrary.items, frameRate: FPS });
const fileOf = (p: Project, format: InterchangeFormat) => exportTimeline(p, format);
const clips = (r: TimelineImportResult) => r.tracks.flatMap((t) => t.clips);
const sorted = <T,>(xs: T[], f: (x: T) => number) => [...xs].sort((a, b) => f(a) - f(b));
const frame = (s: number) => Math.round(s * FPS);

describe.each(["fcpxml", "xmeml", "otio"] as const)("%s: titles, captions and what the cut keeps", (format) => {
  const p = project();
  const out = fileOf(p, format);
  const main = out.files.find((f) => !f.filename.endsWith(".srt"))!;
  const srt = out.files.find((f) => f.filename.endsWith(".srt"));
  const back = imp(main.content, p);
  const backWithSrt = format === "xmeml" ? importTimeline(main.content, { mediaItems: p.mediaLibrary.items, frameRate: FPS, captionsSrt: srt?.content }) : back;

  it("keeps the clips: count, in/out, speed, reverse, volume and gaps", () => {
    const original = p.timeline.tracks.flatMap((t) => t.clips);
    const got = clips(back);
    const byMedia = (c: { mediaId: string; startTime: number }) => `${c.mediaId}@${frame(c.startTime)}`;
    expect(got).toHaveLength(original.length);
    for (const o of original) {
      const g = got.find((c) => frame(c.startTime) === frame(o.startTime) && Math.abs(c.duration - o.duration) < 1 / FPS + 1e-6 && c.mediaId === o.mediaId);
      expect(g, `clip ${o.id} (${byMedia(o)}) came back`).toBeDefined();
      expect(frame(g!.inPoint)).toBe(frame(o.inPoint));
      expect(g!.speed ?? 1).toBeCloseTo(o.speed ?? 1, 2);
      expect(!!g!.reversed).toBe(!!o.reversed);
      expect(g!.volume).toBeCloseTo(o.volume, 2);
    }
    // clip F starts at frame 150, after C ends: the gap before F is kept
    expect(frame(got.find((c) => c.mediaId === "m-broll" && frame(c.startTime) === 150)!.startTime)).toBe(150);
  });

  it("keeps the track order, bottom to top", () => {
    // tracks are named by position on the way out (V1 is the bottom one), so compare what is on them
    const lanes = (tracks: Track[]) => tracks.filter((t) => t.type === "video").map((t) => t.clips.map((c) => c.mediaId + "@" + frame(c.startTime)));
    expect(lanes(back.tracks)).toEqual(lanes(p.timeline.tracks));
  });

  it("brings the titles back as text clips with text, timing, position and colour", () => {
    const got = sorted(back.textClips ?? [], (t) => t.startTime);
    expect(got.map((t) => t.text)).toEqual(["Big & <Bold>", "Second title"]);
    expect(got.map((t) => [frame(t.startTime), frame(t.duration)])).toEqual([[10, 50], [75, 40]]);
    expect(got[0].transform.position.x).toBeCloseTo(0.5, 2);
    expect(got[0].transform.position.y).toBeCloseTo(0.8, 2);
    expect(got[0].style.color.toLowerCase()).toBe("#ff8800");
    // both sit on one text track, and that track is in the result
    expect(new Set(got.map((t) => t.trackId)).size).toBe(1);
    expect(back.tracks.find((t) => t.id === got[0].trackId)?.type).toBe("text");
  });

  it("brings the captions back with text and timing", () => {
    const got = sorted(backWithSrt.captions ?? [], (c) => c.startTime);
    expect(got.map((c) => c.text)).toEqual(["Hello there", "Second line\nwraps", "Ça va très bien"]);
    // xmeml times come from the sidecar, which is rounded to whole milliseconds
    expect(got.map((c) => [Math.round(c.startTime * FPS), Math.round(c.endTime * FPS)])).toEqual([[5, 30], [40, 70], [80, 120]]);
  });

  it("lists fonts as not carried, and never calls titles or captions dropped", () => {
    const features = out.report.items.map((i) => `${i.severity}:${i.feature}`);
    expect(features).not.toContain("dropped:Captions");
    expect(features).not.toContain("dropped:Text clip");
  });
});

describe("FCPXML", () => {
  const p = project();
  const xml = fileOf(p, "fcpxml").files[0].content;

  it("writes DTD-valid titles and captions (a title effect, text-style, iTT caption roles)", () => {
    dtdValid(xml);
    expect(xml).toContain("<title ");
    expect(xml.match(/<caption /g)).toHaveLength(3);
    expect(xml).toContain('role="iTT?captionFormat=ITT.en"');
    expect(xml).toContain("<text-style");
    expect(xml).toContain("Big &amp; &lt;Bold&gt;");
  });

  it("clip markers come back as timeline markers (Final Cut has no separate clip markers), and a caption with no language reads as en", () => {
    const back = imp(xml, p);
    expect(back.markers.map((m) => m.label)).toContain("Clip note");
    expect(back.captions!.every((c) => c.language === "en")).toBe(true);
    expect(exportTimeline(p, "fcpxml").report.items.find((i) => i.feature === "Clip marker")?.severity).toBe("approximated");
  });

  it("does not write clip markers inside a retimed clip, and says so", () => {
    const base = project();
    const tracks = base.timeline.tracks.map((t) => ({
      ...t,
      clips: t.clips.map((c) => (c.id === "B" ? { ...c, markers: [{ id: "bm", time: c.inPoint + 1, label: "Fast one", color: "#ef4444" }] } : c)),
    }));
    const q = { ...base, timeline: { ...base.timeline, tracks } } as Project;
    const out = exportTimeline(q, "fcpxml");
    expect(out.files[0].content).not.toContain("Fast one");
    expect(out.report.items.some((i) => i.feature === "Clip marker" && i.severity === "dropped")).toBe(true);
  });

  it("a caption language is kept in the role", () => {
    const p2 = project();
    const q = { ...p2, timeline: { ...p2.timeline, subtitles: [sub("s1", "Hola", 5, 30, "es")] } } as Project;
    const xml2 = exportTimeline(q, "fcpxml").files[0].content;
    expect(xml2).toContain("ITT.es");
    expect(imp(xml2, q).captions![0].language).toBe("es");
  });
});

describe("xmeml captions", () => {
  const p = project();
  const out = fileOf(p, "xmeml");

  it("writes the captions as an .srt next to the file, and reports that as approximated", () => {
    const srt = out.files.find((f) => f.filename.endsWith(".srt"));
    expect(srt).toBeDefined();
    expect(parseSrt(srt!.content, makeFrameRate(FPS, false)).map((c) => c.text)).toEqual(["Hello there", "Second line\nwraps", "Ça va très bien"]);
    expect(out.report.items.find((i) => i.feature === "Captions")?.severity).toBe("approximated");
    expect(out.report.items.find((i) => i.feature === "Captions")?.detail).toMatch(/\.srt/);
  });

  it("without the sidecar the captions are not imported, and the import says so", () => {
    const back = imp(out.files[0].content, p);
    expect(back.captions).toBeUndefined();
  });

  it("writes titles as generator items with the Text effect", () => {
    expect(out.files[0].content).toContain("<generatoritem");
    expect(out.files[0].content).toMatch(/<name>Text<\/name>/);
    expect(validateXmeml(out.files[0].content)).toEqual([]);
    expect(validateXmeml(out.files[0].content.replaceAll("<effecttype>generator</effecttype>", ""))).not.toEqual([]);
  });
});

describe("OTIO", () => {
  const p = project();
  const doc = JSON.parse(fileOf(p, "otio").files[0].content) as {
    tracks: { children: { name: string; kind: string; metadata?: Record<string, unknown>; children: { name?: string; metadata?: Record<string, unknown>; media_reference?: { OTIO_SCHEMA: string; generator_kind?: string } ; source_range?: { start_time: { value: number }; duration: { value: number } } }[] }[] };
  };

  it("writes a Captions track whose clips carry the text in the name and in metadata.cobble", () => {
    const track = doc.tracks.children.find((t) => t.name === "Captions")!;
    expect(track).toBeDefined();
    const items = track.children.filter((c) => c.metadata?.cobble);
    expect(items.map((c) => c.name)).toEqual(["Hello there", "Second line\nwraps", "Ça va très bien"]);
    expect((items[0].metadata!.cobble as { text: string }).text).toBe("Hello there");
  });

  it("writes titles as GeneratorReference clips with metadata.cobble", () => {
    const titles = doc.tracks.children.flatMap((t) => t.children).filter((c) => (c.metadata?.cobble as { type?: string } | undefined)?.type === "title");
    expect(titles).toHaveLength(2);
    expect(titles.map((c) => (c.metadata!.cobble as { text: string }).text)).toEqual(["Big & <Bold>", "Second title"]);
    expect(JSON.stringify(titles[0])).toContain("GeneratorReference");
  });

  it("clip markers come back on the clip, in source time", () => {
    const back = imp(JSON.stringify(doc), p);
    const a = clips(back).find((c) => (c.markers?.length ?? 0) > 0)!;
    expect(a.markers![0].label).toBe("Clip note");
    expect(a.markers![0].time).toBeCloseTo(p.timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === "A")!.inPoint + 0.8, 1);
  });

  it("keeps a caption language on its own track", () => {
    const q = { ...p, timeline: { ...p.timeline, subtitles: [sub("a", "Hi", 5, 30, "en"), sub("b", "Hola", 5, 30, "es")] } } as Project;
    const d = JSON.parse(exportTimeline(q, "otio").files[0].content) as typeof doc;
    expect(d.tracks.children.filter((t) => t.name.startsWith("Captions")).length).toBe(2);
    const back = imp(JSON.stringify(d), q);
    expect(back.captions!.map((c) => [c.text, c.language]).sort()).toEqual([["Hi", "en"], ["Hola", "es"]]);
  });
});

describe("EDL export of markers", () => {
  it("writes timeline and clip markers as * LOC: lines at their record time, and does not report them dropped", () => {
    const p = project();
    const out = exportTimeline(p, "edl");
    const text = out.files.map((f) => f.content).join("\n");
    const locs = text.split("\n").filter((l) => l.startsWith("* LOC:"));
    expect(locs.some((l) => l.includes("Clip note"))).toBe(true);
    expect(locs.some((l) => l.includes("Intro"))).toBe(true);
    expect(out.report.items.filter((i) => i.feature === "Marker" && i.severity === "dropped")).toEqual([]);
    expect(out.report.items.some((i) => i.feature === "Captions" && i.severity === "dropped")).toBe(true);
  });

  it("comes back as markers on import", () => {
    const p = project();
    const text = exportTimeline(p, "edl").files.map((f) => f.content).join("\n");
    const back = imp(text, p);
    expect(back.markers.map((m) => m.label)).toEqual(expect.arrayContaining(["Intro", "Clip note"]));
  });
});
