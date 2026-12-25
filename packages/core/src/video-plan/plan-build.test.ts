import { describe, expect, it } from "vitest";
import { ActionExecutor } from "../actions/action-executor";
import { ActionHistory } from "../actions/action-history";
import type { Project } from "../types/project";
import type { Clip, Track } from "../types/timeline";
import { buildCutFromPlan, summarizeAutoChanges, type BuildCutOptions } from "./plan-build";
import { pauseCuts, planSpeech, type PlanWord } from "./plan-build-speech";
import { readLayoutFromTracks } from "./plan-layouts";
import { makePlanLine } from "./plan-state";
import { PLAN_LINE_META_KEY, type LineMatch, type VideoPlan } from "./plan-types";

/** Words of `text` from `start`: 0.3 s each with 0.1 s between, and `pauseAfter` adds a long pause after that word. */
function say(text: string, start: number, pauseAfter?: { word: number; seconds: number }): PlanWord[] {
  let t = start;
  return text.split(" ").map((word, index) => {
    const w = { text: word, start: t, end: t + 0.3 };
    t += 0.4 + (pauseAfter && pauseAfter.word === index ? pauseAfter.seconds : 0);
    return w;
  });
}
const spanOf = (mediaId: string, words: PlanWord[]) => ({ mediaId, sourceIn: words[0].start - 0.3, sourceOut: words[words.length - 1].end + 0.3 });

// The shoot: one talking clip with five lines in it (line 2 said twice; line 4 never said), a screen recording, B-roll.
const L1 = say("I tried to edit this with AI.", 1);
const L2a = say("It got three things wrong.", 6);
const L2b = say("It got three things wrong.", 10, { word: 2, seconds: 1.2 });
const L3 = say("First the captions were late.", 16);
const L5 = say("Link in bio.", 24);
const WORDS = { talk: [...L1, ...L2a, ...L2b, ...L3, ...L5] };

function makeProject(canvas = { width: 1080, height: 1920 }, extraTracks: Track[] = []): Project {
  const media = (id: string, type: string, duration: number, width: number, height: number) => ({ id, name: `${id}.mov`, type, metadata: { duration, width, height, frameRate: 30 } });
  return {
    id: "p1", name: "Plan", createdAt: 0, modifiedAt: 0,
    settings: { ...canvas, frameRate: 30, sampleRate: 48000, channels: 2 },
    timeline: {
      duration: 0, subtitles: [], markers: [],
      tracks: [
        ...extraTracks,
        { id: "t-main", type: "video", name: "Main", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false },
        { id: "t-music", type: "audio", role: "music", name: "Music", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false },
      ],
    },
    mediaLibrary: {
      items: [
        media("talk", "video", 30, canvas.width, canvas.height),
        media("screen", "video", 20, 1920, 1080),
        media("broll", "video", 3, 1920, 1080),
        media("song", "audio", 60, 0, 0),
      ],
    },
  } as unknown as Project;
}

const plan = (): VideoPlan => ({
  id: "plan-1", version: 1, source: "pasted", updatedAt: 1,
  lines: [
    makePlanLine({ id: "L1", role: "hook", text: "I tried to edit this with AI.", layout: "face-close" }),
    makePlanLine({ id: "L2", text: "It got three things wrong.", layout: "face-top-screen-bottom", shotNote: "the editor timeline" }),
    makePlanLine({ id: "L3", text: "First the captions were late.", layout: "broll-over-voice" }),
    makePlanLine({ id: "L4", text: "Second, the cuts.", layout: "screen-only" }),
    makePlanLine({ id: "L5", role: "end", text: "Link in bio.", layout: "face-full" }),
  ],
});

const matches = (): LineMatch[] => [
  { lineId: "L1", status: "matched", speech: spanOf("talk", L1), candidates: [spanOf("talk", L1)], confidence: 0.9, chosenBy: "cobble" },
  {
    lineId: "L2", status: "matched", speech: spanOf("talk", L2b), candidates: [spanOf("talk", L2b), spanOf("talk", L2a)], confidence: 0.9, chosenBy: "cobble",
    picture: { mediaId: "screen", sourceIn: 2, sourceOut: 12 }, pictureStatus: "matched",
  },
  {
    lineId: "L3", status: "matched", speech: spanOf("talk", L3), candidates: [spanOf("talk", L3)], confidence: 0.9, chosenBy: "cobble",
    picture: { mediaId: "broll", sourceIn: 0, sourceOut: 0.5 }, pictureStatus: "matched",
  },
  { lineId: "L4", status: "missing", candidates: [], confidence: 0, chosenBy: "cobble" },
  { lineId: "L5", status: "matched", speech: spanOf("talk", L5), candidates: [spanOf("talk", L5)], confidence: 0.9, chosenBy: "cobble" },
];

const options = (extra: Partial<BuildCutOptions> = {}): BuildCutOptions => ({ words: WORDS, kinds: { talk: "talking", screen: "screen", broll: "broll" }, ...extra });

async function applyBuild(project: Project, result: ReturnType<typeof buildCutFromPlan>, executor = new ActionExecutor(new ActionHistory())) {
  const history = executor.getHistory();
  history.beginGroup("Build the cut");
  for (const action of result.actions) {
    const outcome = await executor.execute(action, project);
    expect(outcome.success, JSON.stringify(outcome.error)).toBe(true);
  }
  history.endGroup();
  return executor;
}

const placed = (project: Project) => project.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ ...clip, track: track.name })));
const lineOrder = (project: Project) => {
  const speech = placed(project).filter((clip) => clip.track === "Main").sort((a, b) => a.startTime - b.startTime);
  return [...new Set(speech.map((clip) => clip.metadata?.[PLAN_LINE_META_KEY] as string))];
};
/** The timeline without ids, for comparing two builds. */
const shape = (project: Project) =>
  project.timeline.tracks.map((track) => ({
    name: track.name,
    clips: track.clips.map(({ id: _id, trackId: _t, ...clip }) => clip).sort((a, b) => a.startTime - b.startTime || a.mediaId.localeCompare(b.mediaId)),
  }));

describe("speech planning", () => {
  it("trims to the words with a 0.08 s pad and cuts a pause longer than the limit", () => {
    const span = spanOf("talk", L2b);
    const planned = planSpeech(span, WORDS.talk, { maxPause: 0.5 });
    expect(planned.in).toBeCloseTo(L2b[0].start - 0.08, 6);
    expect(planned.out).toBeCloseTo(L2b[L2b.length - 1].end + 0.08, 6);
    expect(planned.pausesCut).toBe(1);
    expect(planned.segments).toHaveLength(2);
    // The gap after "three" was 1.3 s; half of 0.5 s stays on each side.
    expect(planned.segments[0].out).toBeCloseTo(L2b[2].end + 0.25, 3);
    expect(planned.segments[1].in).toBeCloseTo(L2b[3].start - 0.25, 3);
    expect(planned.words.map((w) => w.text).join(" ")).toBe("It got three things wrong.");
  });

  it("never pads into a neighbouring word", () => {
    const words = [{ text: "a", start: 1, end: 1.3 }, { text: "b", start: 1.33, end: 1.6 }, { text: "c", start: 1.63, end: 2 }];
    const planned = planSpeech({ mediaId: "m", sourceIn: 1.32, sourceOut: 1.62 }, words);
    expect(planned.in).toBeCloseTo(1.315, 6);
    expect(planned.out).toBeCloseTo(1.615, 6);
  });

  it("a span cutting a word keeps the word whole and says so", () => {
    const planned = planSpeech({ mediaId: "talk", sourceIn: L1[0].start + 0.1, sourceOut: L1[L1.length - 1].end + 0.2 }, WORDS.talk);
    expect(planned.words[0].text).toBe("I");
    expect(planned.wordEdges).toEqual([{ edge: "start", word: "I", kept: true, moved: 0.1 }]);
  });

  it("keepPauses and exactEdges undo one change each", () => {
    const span = spanOf("talk", L2b);
    expect(planSpeech(span, WORDS.talk, { keepPauses: true }).segments).toHaveLength(1);
    const exact = planSpeech(span, WORDS.talk, { exactEdges: true });
    expect(exact.in).toBeCloseTo(span.sourceIn, 6);
    expect(exact.out).toBeCloseTo(span.sourceOut, 6);
  });

  it("pauseCuts is the rule remove_silence uses", () => {
    expect(pauseCuts([{ text: "a", start: 0, end: 1 }, { text: "b", start: 3, end: 4 }], 0.4)).toEqual([{ start: 1.2, end: 2.8 }]);
  });
});

describe("buildCutFromPlan", () => {
  it("two lines sharing one screen recording: the second shows its next part, not the face (prompt 21)", async () => {
    const project = makeProject();
    const p = plan();
    const lines = p.lines.map((line) => (line.id === "L3" ? { ...line, layout: "face-top-screen-bottom" as const } : line));
    const m = matches().map((match) => (match.lineId === "L3" ? { ...match, picture: { mediaId: "screen", sourceIn: 2, sourceOut: 12 } } : match));
    const result = buildCutFromPlan(project, { ...p, lines }, m, null, options());
    const l2 = result.lines.find((line) => line.lineId === "L2")!;
    const l3 = result.lines.find((line) => line.lineId === "L3")!;
    expect(l3.layout).toBe("face-top-screen-bottom");
    expect(l3.note).toBeUndefined();
    expect(l3.picture!.sourceIn).toBeGreaterThanOrEqual(l2.picture!.sourceIn + (l2.end - l2.start) - 0.02);
    expect(result.autoChanges.some((change) => change.kind === "picture-shared" && change.lineId === "L3")).toBe(true);
    await applyBuild(project, result);
    const screen = placed(project).filter((clip) => clip.mediaId === "screen").sort((a, b) => a.inPoint - b.inPoint);
    expect(screen.length).toBe(2);
    expect(screen[1].inPoint).toBeGreaterThanOrEqual(screen[0].outPoint - 0.02);
  });

  it("places lines in plan order, leaves the missing line out, tags every clip", async () => {
    const project = makeProject();
    const result = buildCutFromPlan(project, plan(), matches(), { pauseSeconds: 0.5 }, options());
    expect(result.error).toBeUndefined();
    await applyBuild(project, result);
    expect(lineOrder(project)).toEqual(["L1", "L2", "L3", "L5"]);
    expect(result.lines.map((line) => line.status)).toEqual(["placed", "placed", "placed", "missing", "placed"]);
    const missing = result.lines[3];
    expect(missing.clipIds).toEqual([]);
    expect(placed(project).some((clip) => clip.metadata?.[PLAN_LINE_META_KEY] === "L4")).toBe(false);
    for (const clip of placed(project)) expect(clip.metadata?.[PLAN_LINE_META_KEY]).toMatch(/^L[1-5]$/);
    // Lines follow one another with no gap and no overlap.
    for (let i = 1; i < result.lines.length; i += 1) expect(result.lines[i].start).toBeCloseTo(result.lines[i - 1].end, 6);
  });

  it("uses no source span twice", async () => {
    const project = makeProject();
    // Line 5 is matched to line 1's words too: the builder must not use them again.
    const twice = matches().map((m) => (m.lineId === "L5" ? { ...m, speech: spanOf("talk", L1), candidates: [spanOf("talk", L1)] } : m));
    const result = buildCutFromPlan(project, plan(), twice, null, options());
    await applyBuild(project, result);
    const clips = placed(project).filter((clip) => clip.volume > 0 || clip.track === "Main");
    for (let i = 0; i < clips.length; i += 1) {
      for (let j = i + 1; j < clips.length; j += 1) {
        if (clips[i].mediaId !== clips[j].mediaId) continue;
        const overlap = Math.min(clips[i].outPoint, clips[j].outPoint) - Math.max(clips[i].inPoint, clips[j].inPoint);
        expect(overlap).toBeLessThanOrEqual(0.02);
      }
    }
    expect(result.lines.find((line) => line.lineId === "L5")).toMatchObject({ status: "missing", note: "Its clip is already used by another line." });
  });

  it("a picture put on a line nobody says still goes in, for as long as its words take (prompt 29)", async () => {
    const project = makeProject();
    const shown = matches().map((m) => (m.lineId === "L4" ? { ...m, picture: { mediaId: "screen", sourceIn: 14, sourceOut: 18 }, pictureStatus: "matched" as const, pictureChosenBy: "person" as const } : m));
    const result = buildCutFromPlan(project, plan(), shown, null, options());
    await applyBuild(project, result);
    const line = result.lines.find((l) => l.lineId === "L4")!;
    expect(line).toMatchObject({ status: "placed", note: "No clip says this line, so it only shows its picture." });
    expect(line.end - line.start).toBeCloseTo(1.2, 3);
    const clip = placed(project).find((c) => c.metadata?.planLineId === "L4")!;
    expect(clip).toMatchObject({ mediaId: "screen", inPoint: 14, volume: 0 });
    // The next line starts right after it: no black hole.
    expect(result.lines.find((l) => l.lineId === "L5")!.start).toBeCloseTo(line.end, 6);
  });

  it("is one undo step, and undo leaves the timeline as it was", async () => {
    const project = makeProject();
    const before = structuredClone(project.timeline.tracks);
    const executor = await applyBuild(project, buildCutFromPlan(project, plan(), matches(), null, options()));
    expect(placed(project).length).toBeGreaterThan(4);
    expect((await executor.undo(project)).success).toBe(true);
    expect(project.timeline.tracks.map((t) => ({ name: t.name, clips: t.clips.length }))).toEqual(before.map((t) => ({ name: t.name, clips: t.clips.length })));
    expect(executor.getHistory().canUndo()).toBe(false);
  });

  it("running it twice gives the same timeline", async () => {
    const project = makeProject();
    const first = buildCutFromPlan(project, plan(), matches(), { pauseSeconds: 0.5 }, options());
    await applyBuild(project, first);
    const once = shape(project);
    const second = buildCutFromPlan(project, plan(), matches(), { pauseSeconds: 0.5 }, options({ decisions: first.decisions, autoChanges: first.autoChanges }));
    await applyBuild(project, second);
    expect(shape(project)).toEqual(once);
    expect(second.decisions).toEqual(first.decisions);
    expect(second.autoChanges).toEqual(first.autoChanges);
  });

  it("builds every layout so that it reads back, at 9:16 and 16:9", async () => {
    for (const canvas of [{ width: 1080, height: 1920 }, { width: 1920, height: 1080 }]) {
      const project = makeProject(canvas);
      const result = buildCutFromPlan(project, plan(), matches(), null, options());
      await applyBuild(project, result);
      const sizes = Object.fromEntries(project.mediaLibrary.items.map((m) => [m.id, { width: m.metadata.width, height: m.metadata.height }]));
      for (const line of result.lines.filter((l) => l.status === "placed")) {
        // Read at a time the picture is on screen for L3 (its B-roll ends early by default).
        const end = line.lineId === "L3" ? line.start + 0.4 : line.end;
        const read = readLayoutFromTracks({ tracks: project.timeline.tracks, start: line.start, end, canvas, sizes, kinds: { talk: "talking", screen: "screen", broll: "broll" } });
        expect(read.layout, `${line.lineId} at ${canvas.width}x${canvas.height}`).toBe(plan().lines.find((l) => l.id === line.lineId)!.layout);
        expect(read.lineId).toBe(line.lineId);
      }
      // The picture is muted, on the track above the speaker, and the voice is the speaker's.
      const broll = project.timeline.tracks.findIndex((t) => t.name === "B-roll");
      const main = project.timeline.tracks.findIndex((t) => t.name === "Main");
      expect(broll).toBeGreaterThanOrEqual(0);
      expect(broll).toBeLessThan(main);
      for (const clip of project.timeline.tracks[broll].clips) expect(clip.volume).toBe(0);
      for (const clip of project.timeline.tracks[main].clips) expect(clip.volume).toBe(1);
    }
  });

  it("face-top-screen-bottom: both halves are the line's length", async () => {
    const project = makeProject();
    const result = buildCutFromPlan(project, plan(), matches(), null, options());
    await applyBuild(project, result);
    const line = result.lines.find((l) => l.lineId === "L2")!;
    const ofLine = placed(project).filter((clip) => clip.metadata?.[PLAN_LINE_META_KEY] === "L2");
    const speech = ofLine.filter((clip) => clip.track === "Main");
    const pictures = ofLine.filter((clip) => clip.track === "B-roll");
    expect(speech.reduce((s, c) => s + c.duration, 0)).toBeCloseTo(line.end - line.start, 5);
    expect(pictures.reduce((s, c) => s + c.duration, 0)).toBeCloseTo(line.end - line.start, 5);
    expect(Math.min(...pictures.map((c) => c.startTime))).toBeCloseTo(line.start, 6);
  });

  it("a picture more than 1 s longer uses its first part and asks which part", () => {
    const result = buildCutFromPlan(makeProject(), plan(), matches(), null, options());
    const decision = result.decisions.find((d) => d.lineId === "L2")!;
    expect(decision.kind).toBe("picture-longer");
    expect(decision.options.map((o) => o.id)).toEqual(["first", "middle", "last"]);
    expect(decision.options[0].recommended).toBe(true);
    expect(decision).toMatchObject({ answer: "first", answeredBy: "default" });
    expect(decision.question.split(/\s+/).length).toBeLessThanOrEqual(14);
    expect(result.autoChanges.some((c) => c.lineId === "L2" && c.kind === "picture-length")).toBe(true);
  });

  it("a picture more than 1 s shorter on an overlay ends early by default; a person's answer is kept", async () => {
    const project = makeProject();
    const result = buildCutFromPlan(project, plan(), matches(), null, options());
    const decision = result.decisions.find((d) => d.lineId === "L3")!;
    expect(decision.kind).toBe("picture-shorter");
    expect(decision.options[0]).toMatchObject({ id: "end-early", recommended: true });
    expect(decision.options.length).toBeGreaterThanOrEqual(2);
    expect(decision.options.length).toBeLessThanOrEqual(4);
    expect(decision.question.split(/\s+/).length).toBeLessThanOrEqual(14);
    const line = result.lines.find((l) => l.lineId === "L3")!;
    const pictures = result.lineActions.find((e) => e.lineId === "L3")!.actions.flatMap((a) => (a.params as { clips: Array<{ sourceClip: Clip }> }).clips.map((c) => c.sourceClip)).filter((c) => c.metadata?.planPart !== "speech");
    expect(pictures.reduce((s, c) => s + c.duration, 0)).toBeCloseTo(0.5, 5);
    // The person answers "hold": the picture now lasts the whole line, the rest a held last frame.
    const answered = result.decisions.map((d) => (d.id === decision.id ? { ...d, answer: "hold", answeredBy: "person" as const } : d));
    const again = buildCutFromPlan(project, plan(), matches(), null, options({ decisions: answered }));
    const held = again.lineActions.find((e) => e.lineId === "L3")!.actions.flatMap((a) => (a.params as { clips: Array<{ sourceClip: Clip }> }).clips.map((c) => c.sourceClip)).filter((c) => c.metadata?.planPart !== "speech");
    expect(held.map((c) => c.metadata?.planPart)).toEqual(["picture", "hold"]);
    expect(held.reduce((s, c) => s + c.duration, 0)).toBeCloseTo(line.end - line.start, 5);
    expect(held[1].freezeFrames?.length).toBe(1);
    expect(again.decisions.find((d) => d.id === decision.id)).toMatchObject({ answer: "hold", answeredBy: "person" });
    expect(again.autoChanges.some((c) => c.lineId === "L3" && c.kind === "picture-length")).toBe(false);
  });

  it("lists every auto-change with an undo, and an undone one stays undone", () => {
    const project = makeProject();
    const result = buildCutFromPlan(project, plan(), matches(), { pauseSeconds: 0.5 }, options());
    const kinds = new Set(result.autoChanges.map((c) => c.kind));
    expect(kinds).toEqual(new Set(["face-assumed", "pauses-cut", "picture-length"]));
    for (const change of result.autoChanges) {
      expect(change.text.length).toBeGreaterThan(10);
      expect(change.text).not.toMatch(/\n/);
      expect(change.undo).toBeTruthy();
    }
    expect(summarizeAutoChanges(result.autoChanges)).toBe("1 pause cut on 1 line; a picture length default on 2 lines; face position assumed on 2 lines.");
    const undone = result.autoChanges.map((c) => (c.kind === "pauses-cut" ? { ...c, status: "undone" as const } : c));
    const again = buildCutFromPlan(project, plan(), matches(), { pauseSeconds: 0.5 }, options({ autoChanges: undone, decisions: result.decisions }));
    const l2 = again.lines.find((l) => l.lineId === "L2")!;
    expect(l2.speech!.segments).toHaveLength(1);
    expect(again.autoChanges.find((c) => c.kind === "pauses-cut")!.status).toBe("undone");
  });

  it("custom places the speech only and says the layout was not built", () => {
    const custom = { ...plan(), lines: plan().lines.map((l) => (l.id === "L1" ? { ...l, layout: "custom" as const, shotNote: "walking shot" } : l)) };
    const result = buildCutFromPlan(makeProject(), custom, matches(), null, options());
    expect(result.lines[0]).toMatchObject({ status: "placed", layout: "custom", note: "Layout not built: walking shot" });
    const clips = result.lineActions[0].actions.flatMap((a) => (a.params as { clips: Array<{ trackId: string; sourceClip: Clip }> }).clips);
    expect(clips.every((c) => c.trackId === "t-main")).toBe(true);
  });

  it("a choose line asks which clip, and the answer swaps it", () => {
    const choose = matches().map((m) => (m.lineId === "L2" ? { ...m, status: "choose" as const } : m));
    const result = buildCutFromPlan(makeProject(), plan(), choose, null, options());
    const decision = result.decisions.find((d) => d.kind === "choose-clip")!;
    expect(decision.about).toHaveLength(2);
    expect(result.lines[1].speech!.in).toBeCloseTo(L2b[0].start - 0.08, 6);
    const answered = buildCutFromPlan(makeProject(), plan(), choose, null, options({ decisions: [{ ...decision, answer: "b", answeredBy: "person" }] }));
    expect(answered.lines[1].speech!.in).toBeCloseTo(L2a[0].start - 0.08, 6);
  });

  it("keeps clips on other tracks; replaces what was on Main", async () => {
    const project = makeProject();
    const song = { id: "music1", mediaId: "song", trackId: "t-music", startTime: 0, duration: 30, inPoint: 0, outPoint: 30, effects: [], audioEffects: [], keyframes: [], volume: 0.3, transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 }, rotation: 0, opacity: 1 } } as unknown as Clip;
    const old = { ...song, id: "old", mediaId: "talk", trackId: "t-main", volume: 1 } as Clip;
    project.timeline.tracks.find((t) => t.id === "t-music")!.clips.push(song);
    project.timeline.tracks.find((t) => t.id === "t-main")!.clips.push(old);
    await applyBuild(project, buildCutFromPlan(project, plan(), matches(), null, options()));
    expect(placed(project).some((c) => c.id === "music1")).toBe(true);
    expect(placed(project).some((c) => c.id === "old")).toBe(false);
  });

  it("one line: replaces only that line's clips and moves the rest by the change in length", async () => {
    const project = makeProject();
    const full = buildCutFromPlan(project, plan(), matches(), { pauseSeconds: 0.5 }, options());
    await applyBuild(project, full);
    const others = placed(project).filter((c) => c.metadata?.[PLAN_LINE_META_KEY] !== "L2");
    const l2 = full.lines.find((l) => l.lineId === "L2")!;
    // Undo the pause cut on line 2 only: it gets longer, and everything after it moves later by as much.
    const undone = full.autoChanges.map((c) => (c.kind === "pauses-cut" ? { ...c, status: "undone" as const } : c));
    const one = buildCutFromPlan(project, plan(), matches(), { pauseSeconds: 0.5 }, options({ onlyLineId: "L2", decisions: full.decisions, autoChanges: undone }));
    await applyBuild(project, one);
    const delta = one.range.newEnd - one.range.oldEnd;
    expect(delta).toBeGreaterThan(0.5);
    expect(one.range.start).toBeCloseTo(l2.start, 6);
    for (const clip of others) {
      const now = placed(project).find((c) => c.id === clip.id)!;
      expect(now.startTime).toBeCloseTo(clip.startTime >= l2.end - 1e-6 ? clip.startTime + delta : clip.startTime, 6);
    }
    expect(lineOrder(project)).toEqual(["L1", "L2", "L3", "L5"]);
    // Decisions and auto-changes of other lines are kept as they were.
    expect(one.decisions.find((d) => d.lineId === "L3")).toEqual(full.decisions.find((d) => d.lineId === "L3"));
  });

  it("a missing line that is now matched goes in after the line before it", async () => {
    const project = makeProject();
    await applyBuild(project, buildCutFromPlan(project, plan(), matches(), null, options()));
    const L4 = say("Second, the cuts.", 20);
    const words = { talk: [...WORDS.talk, ...L4] };
    const now = matches().map((m) => (m.lineId === "L4" ? { ...m, status: "matched" as const, speech: spanOf("talk", L4), candidates: [spanOf("talk", L4)], picture: { mediaId: "screen", sourceIn: 14, sourceOut: 15.5 } } : m));
    const one = buildCutFromPlan(project, plan(), now, null, options({ words, onlyLineId: "L4" }));
    await applyBuild(project, one);
    expect(lineOrder(project)).toEqual(["L1", "L2", "L3", "L4", "L5"]);
  });

  it("refuses a locked track and an unknown line, and changes nothing", () => {
    const project = makeProject();
    (project.timeline.tracks[0] as { locked: boolean }).locked = true;
    expect(buildCutFromPlan(project, plan(), matches(), null, options()).error).toMatch(/locked/);
    expect(buildCutFromPlan(makeProject(), plan(), matches(), null, options({ onlyLineId: "nope" })).error).toMatch(/no plan line/);
  });

  it("caption words sit on the timeline in plan order", () => {
    const result = buildCutFromPlan(makeProject(), plan(), matches(), { pauseSeconds: 0.5 }, options());
    const text = result.captionWords.map((w) => w.text).join(" ");
    expect(text).toBe("I tried to edit this with AI. It got three things wrong. First the captions were late. Link in bio.");
    for (let i = 1; i < result.captionWords.length; i += 1) expect(result.captionWords[i].start).toBeGreaterThanOrEqual(result.captionWords[i - 1].end - 1e-6);
  });
});

describe("gaps never reach the cut", () => {
  it("a line with an open gap builds the same cut as its spoken words, with no bracketed text anywhere", () => {
    const withGap: VideoPlan = {
      ...plan(),
      lines: plan().lines.map((l) => (l.id === "L2" ? makePlanLine({ ...l, text: "It got [how many?] things wrong.", gaps: [{ id: "g1", label: "how many?", question: "How many things went wrong?", options: ["Two", "Three"] }] }) : l)),
    };
    const spoken: VideoPlan = { ...plan(), lines: plan().lines.map((l) => (l.id === "L2" ? { ...l, text: "It got things wrong." } : l)) };
    const a = buildCutFromPlan(makeProject(), withGap, matches(), null, options({ now: 5 }));
    const b = buildCutFromPlan(makeProject(), spoken, matches(), null, options({ now: 5 }));
    const json = JSON.stringify(a);
    expect(json).not.toContain("how many");
    expect(json).not.toContain("[how");
    expect(a.actions.length).toBe(b.actions.length);
    expect(a.captionWords).toEqual(b.captionWords);
  });
});

describe("caption spelling (prompt 21)", () => {
  it("takes the plan's capitals for names, keeps punctuation, ignores a sentence's first word", async () => {
    const { planSpelling, spelled } = await import("./plan-build");
    const spelling = planSpelling("I stopped opening Slack first thing. Then I use Claude Code.");
    expect(spelled("slack", spelling)).toBe("Slack");
    expect(spelled("code.", spelling)).toBe("Code.");
    expect(spelled("then", spelling)).toBe("then");
    expect(spelled("i", spelling)).toBe("I");
    const { captionTexts } = await import("./plan-build");
    expect(captionTexts("i built my habit tracker in 16 days by skipping the back end".split(" "), "I built my habit tracker in sixteen days by skipping the backend.")).toEqual(
      ["I", "built", "my", "habit", "tracker", "in", "16", "days", "by", "skipping", "the", "back", "end."],
    );
    expect(captionTexts("i'm sixteen and tomorrow".split(" "), "I'm 16, and tomorrow.")).toEqual(["I'm", "16,", "and", "tomorrow."]);
    expect(captionTexts("first skip the server nothing to host nothing to run".split(" "), "First skip: the server. Nothing to host, nothing to run.").join(" ")).toBe(
      "First skip: the server. Nothing to host, nothing to run.",
    );
    expect(captionTexts(["um", "so", "slack", "first"], "Slack first.")).toEqual(["um", "so", "Slack", "first."]);
    // Prompt 29, a real clip: the last word mumbled. The caption says the word, not the recogniser's guess at it.
    expect(captionTexts("But my last startup failed, it got 23 usups.".split(" "), "But my last startup failed, it got 23 users.").join(" ")).toBe("But my last startup failed, it got 23 users.");
    // A different word in the middle stays what was said.
    expect(captionTexts("Tomorrow, I found out".split(" "), "Tomorrow, I find out.").join(" ")).toBe("Tomorrow, I found out.");
    expect(captionTexts(["shipped", "it"], "Shipped it!")).toEqual(["Shipped", "it!"]);
    expect(captionTexts(["we", "shipped", "today"], "We shipped it.")).toEqual(["We", "shipped", "today."]);
  });
});

describe("prompt 23: lines still to film keep their placeholder's length", () => {
  it("a missing line holds its card's length with a Still to film marker; the rest keep plan order and their real lengths", async () => {
    const project = makeProject();
    const result = buildCutFromPlan(project, plan(), matches(), null, options({ stillToFilm: { L4: 2.5 } }));
    const l4 = result.lines.find((line) => line.lineId === "L4")!;
    expect(l4).toMatchObject({ status: "missing", stillToFilm: true, clipIds: [] });
    expect(l4.end - l4.start).toBeCloseTo(2.5, 6);
    const l5 = result.lines.find((line) => line.lineId === "L5")!;
    expect(l5.start).toBeCloseTo(l4.end, 6);
    await applyBuild(project, result);
    expect(lineOrder(project)).toEqual(["L1", "L2", "L3", "L5"]);
    const markers = project.timeline.markers.filter((m) => m.label.startsWith("Still to film"));
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({ label: "Still to film · Line 3", duration: 2.5, comment: "Second, the cuts." });
    expect(markers[0].time).toBeCloseTo(l4.start, 6);
  });

  it("without placeholder lengths a missing line places nothing, as before; a rebuild replaces the old markers", async () => {
    const before = buildCutFromPlan(makeProject(), plan(), matches(), null, options());
    const l4 = before.lines.find((line) => line.lineId === "L4")!;
    expect(l4.end).toBe(l4.start);
    const project = makeProject();
    const executor = await applyBuild(project, buildCutFromPlan(project, plan(), matches(), null, options({ stillToFilm: { L4: 2.5 } })));
    await applyBuild(project, buildCutFromPlan(project, plan(), matches(), null, options({ stillToFilm: { L4: 3 } })), executor);
    const markers = project.timeline.markers.filter((m) => m.label.startsWith("Still to film"));
    expect(markers.map((m) => m.duration)).toEqual([3]);
  });
});
