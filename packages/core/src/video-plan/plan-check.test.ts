import { describe, expect, it } from "vitest";
import { ActionExecutor } from "../actions/action-executor";
import { ActionHistory } from "../actions/action-history";
import type { Project } from "../types/project";
import type { Clip } from "../types/timeline";
import { buildCutFromPlan } from "./plan-build";
import type { PlanWord } from "./plan-build-speech";
import { checkCut, checkSummaryText, compareCutToPlan, lineChecks, summarizeCheck, type CheckItem } from "./plan-check";
import { fillRect } from "./plan-layouts";
import { makePlanLine } from "./plan-state";
import { PLAN_LINE_META_KEY, type AutoChange, type LineMatch, type PlanDecision, type ProjectVideoPlan, type VideoPlan } from "./plan-types";

/** Words of `text` from `start`: 0.3 s each with 0.1 s between. */
function say(text: string, start: number): PlanWord[] {
  return text.split(" ").map((word, index) => ({ text: word, start: start + index * 0.4, end: start + index * 0.4 + 0.3 }));
}
const spanOf = (mediaId: string, words: PlanWord[]) => ({ mediaId, sourceIn: words[0].start - 0.3, sourceOut: words[words.length - 1].end + 0.3 });

const L1 = say("I tried to edit this with AI.", 1);
const L2a = say("It got three things wrong.", 6);
const L2b = say("It got three things wrong.", 10);
const L3 = say("First the captions were late.", 16);
const L5 = say("Link in bio.", 24);
const WORDS = { talk: [...L1, ...L2a, ...L2b, ...L3, ...L5] };
const KINDS = { talk: "talking", screen: "screen", broll: "broll" } as const;

function makeProject(): Project {
  const media = (id: string, type: string, duration: number, width: number, height: number) => ({ id, name: `${id}.mov`, type, metadata: { duration, width, height, frameRate: 30 } });
  return {
    id: "p1", name: "Plan", createdAt: 0, modifiedAt: 0,
    settings: { width: 1080, height: 1920, frameRate: 30, sampleRate: 48000, channels: 2 },
    timeline: {
      duration: 0, subtitles: [], markers: [],
      tracks: [
        { id: "t-main", type: "video", name: "Main", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false },
        { id: "t-music", type: "audio", role: "music", name: "Music", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false },
      ],
    },
    mediaLibrary: {
      items: [
        media("talk", "video", 30, 1080, 1920),
        media("screen", "video", 20, 1920, 1080),
        media("broll", "video", 9, 1920, 1080),
      ],
    },
  } as unknown as Project;
}

const plan = (): VideoPlan => ({
  id: "plan-1", version: 1, source: "pasted", updatedAt: 1,
  lines: [
    makePlanLine({ id: "L1", role: "hook", text: "I tried to edit this with AI.", layout: "face-full" }),
    makePlanLine({ id: "L2", text: "It got three things wrong.", layout: "face-top-screen-bottom" }),
    makePlanLine({ id: "L3", text: "First the captions were late.", layout: "broll-over-voice" }),
    makePlanLine({ id: "L4", text: "Second, the cuts.", layout: "screen-only" }),
    makePlanLine({ id: "L5", role: "end", text: "Link in bio.", layout: "face-full" }),
  ],
});

const matches = (): LineMatch[] => [
  { lineId: "L1", status: "matched", speech: spanOf("talk", L1), candidates: [spanOf("talk", L1)], confidence: 0.9, chosenBy: "cobble" },
  {
    lineId: "L2", status: "matched", speech: spanOf("talk", L2b), candidates: [spanOf("talk", L2b), spanOf("talk", L2a)], confidence: 0.9, chosenBy: "cobble",
    picture: { mediaId: "screen", sourceIn: 2, sourceOut: 4 }, pictureStatus: "matched",
  },
  {
    lineId: "L3", status: "matched", speech: spanOf("talk", L3), candidates: [spanOf("talk", L3)], confidence: 0.9, chosenBy: "cobble",
    picture: { mediaId: "broll", sourceIn: 0, sourceOut: 2.2 }, pictureStatus: "matched",
  },
  { lineId: "L4", status: "missing", candidates: [], confidence: 0, chosenBy: "cobble" },
  { lineId: "L5", status: "matched", speech: spanOf("talk", L5), candidates: [spanOf("talk", L5)], confidence: 0.9, chosenBy: "cobble" },
];

/** The shoot built into a cut, as the app does it, with the plan state on the project. */
async function built(edit?: (m: LineMatch[]) => LineMatch[]) {
  const project = makeProject();
  const thePlan = plan();
  const theMatches = edit ? edit(matches()) : matches();
  const result = buildCutFromPlan(project, thePlan, theMatches, null, { words: WORDS, kinds: KINDS });
  const executor = new ActionExecutor(new ActionHistory());
  for (const action of result.actions) {
    const outcome = await executor.execute(action, project);
    expect(outcome.success, JSON.stringify(outcome.error)).toBe(true);
  }
  (project as { videoPlan?: ProjectVideoPlan }).videoPlan = {
    schemaVersion: 1, plan: thePlan, matches: theMatches, decisions: result.decisions, autoChanges: result.autoChanges, built: result.built,
  };
  return { project, result };
}

const check = (project: Project, extra: { decisions?: PlanDecision[]; autoChanges?: AutoChange[]; kept?: Record<string, string> } = {}) => {
  const state = project.videoPlan!;
  return compareCutToPlan(project, state.plan, state.matches, extra.decisions ?? state.decisions, extra.autoChanges ?? [], { words: WORDS, kinds: KINDS, kept: extra.kept });
};
const lineItems = (items: CheckItem[]) => items.filter((item) => item.kind !== "auto-change" && item.kind !== "decision");
const clipsOf = (project: Project, lineId: string) => project.timeline.tracks.flatMap((track) => track.clips).filter((clip) => clip.metadata?.[PLAN_LINE_META_KEY] === lineId);
const removeClips = (project: Project, ids: Set<string>) => {
  for (const track of project.timeline.tracks) (track as { clips: Clip[] }).clips = track.clips.filter((clip) => !ids.has(clip.id));
};

describe("compareCutToPlan", () => {
  it("a cut built from the plan matches it, except the line no clip says", async () => {
    const { project } = await built();
    const items = lineItems(check(project));
    expect(items.map((item) => item.id)).toEqual(["missing:L4"]);
    expect(items[0]).toMatchObject({ kind: "missing", state: "open", label: "3", cut: "Not in the cut." });
    const lines = lineChecks(project, project.videoPlan!.plan, items);
    expect(lines.map((line) => line.mark)).toEqual(["match", "match", "match", "none", "match"]);
    expect(lines[3].start).toBeUndefined();
    expect(lines[1].start).toBeCloseTo(lines[0].end!, 3);
  });

  it("a line put in by hand is not missing: its words are heard", () => {
    const by = (from: number, to: number, more: object = {}) => {
      const project = makeProject();
      (project.timeline.tracks[0].clips as unknown as object[]).push({ id: "hand", mediaId: "talk", trackId: "t-main", startTime: 0, duration: to - from, inPoint: from, outPoint: to, volume: 1, ...more });
      const items = compareCutToPlan(project, plan(), [], [], [], { words: WORDS, kinds: KINDS });
      return { missing: items.filter((item) => item.kind === "missing").map((item) => item.lineId), marks: lineChecks(project, plan(), items).map((line) => line.mark) };
    };
    expect(by(15.8, 18.4)).toEqual({ missing: ["L1", "L2", "L4", "L5"], marks: ["none", "none", "match", "none", "none"] });
    // Only the start of it, or with its sound off: still missing.
    expect(by(15.8, 16.6).missing).toContain("L3");
    expect(by(15.8, 18.4, { volume: 0 }).missing).toContain("L3");
  });

  it("missing: deleting a line's clips leaves it with no clip", async () => {
    const { project } = await built();
    removeClips(project, new Set(clipsOf(project, "L3").map((clip) => clip.id)));
    const items = lineItems(check(project));
    expect(items.find((item) => item.lineId === "L3")).toMatchObject({ kind: "missing", plan: "“First the captions were late.”", params: { left: 1 }, cut: "Taken out of the cut." });
    // The line nobody filmed is still plainly missing.
    expect(items.find((item) => item.lineId === "L4")!.params.left).toBeUndefined();
    expect(lineChecks(project, project.videoPlan!.plan, items)[2].mark).toBe("none");
  });

  it("layout differs: the picture deleted by hand reads back as the face, in words", async () => {
    const { project } = await built();
    const picture = clipsOf(project, "L3").filter((clip) => clip.metadata?.planPart !== "speech");
    expect(picture.length).toBeGreaterThan(0);
    removeClips(project, new Set(picture.map((clip) => clip.id)));
    const item = check(project).find((i) => i.id === "layout:L3")!;
    expect(item).toMatchObject({ kind: "layout", state: "open", plan: "B-roll", cut: "Face, full frame" });
    expect(item.params).toMatchObject({ planLayout: "broll-over-voice", cutLayout: "face-full" });
    expect(lineChecks(project, project.videoPlan!.plan, check(project))[2]).toMatchObject({ mark: "differs", severity: "warning" });
  });

  it("layout differs: a speaker zoomed in by hand reads as a close-up", async () => {
    const { project } = await built();
    const speaker = clipsOf(project, "L1")[0];
    (speaker as { transform: Clip["transform"] }).transform = fillRect({ width: 1080, height: 1920 }, { x: 0, y: 0, width: 1080, height: 1920 }, { width: 1080, height: 1920 }, { x: 0.5, y: 0.4 }, 1.5);
    const item = check(project).find((i) => i.id === "layout:L1")!;
    expect(item).toMatchObject({ plan: "Face, full frame", cut: "Face, close-up" });
  });

  it("different clip: Cobble's other attempt is a look; a clip the person put there is info only", async () => {
    // The matched attempt of line 2 was used by line 1 here, so the build falls back to its other candidate.
    const { project } = await built((m) => m.map((x) => (x.lineId === "L1" ? { ...x, speech: spanOf("talk", L2b), candidates: [spanOf("talk", L2b)] } : x)));
    const items = check(project);
    const item = items.find((i) => i.id === "clip:L2")!;
    expect(item).toMatchObject({ kind: "clip", state: "open" });
    expect(item.plan).toMatch(/^talk\.mov at 9\.7 s$/);
    expect(item.cut).toMatch(/^talk\.mov at 5\.\d+ s$/);

    // Taken because the face couldn't be seen in the first: that change has its own card, and this one would say the opposite.
    const swapped: AutoChange = { id: "ac-L2-better-clip", lineId: "L2", kind: "better-clip", status: "open", text: "" };
    expect(check(project, { autoChanges: [swapped] }).filter((i) => i.lineId === "L2").map((i) => i.kind)).toEqual(["auto-change"]);
    expect(check(project, { autoChanges: [{ ...swapped, status: "fine" }] }).some((i) => i.id === "clip:L2")).toBe(false);
    expect(check(project, { autoChanges: [{ ...swapped, status: "undone" }] }).some((i) => i.id === "clip:L2")).toBe(true);

    // The person drops another clip's stretch on line 5 by hand (a swap): info only, not counted.
    const { project: p2 } = await built();
    const end = clipsOf(p2, "L5")[0] as { inPoint: number; outPoint: number; duration: number };
    end.inPoint = 0;
    end.outPoint = end.duration;
    const info = check(p2).find((i) => i.id === "clip:L5")!;
    expect(info.state).toBe("info");
    // Not counted: the clip is the person's choice (that it no longer says the line is its own item).
    expect(check(p2).filter((i) => i.kind === "clip" && i.state === "open")).toEqual([]);
    expect(summarizeCheck(lineChecks(p2, p2.videoPlan!.plan, check(p2)), check(p2)).open).toBe(check(p2).filter((i) => i.state === "open").length);
  });

  it("different clip after the person answered the choose-clip question is info only", async () => {
    const { project } = await built((m) => m.map((x) => (x.lineId === "L1" ? { ...x, speech: spanOf("talk", L2b), candidates: [spanOf("talk", L2b)] } : x)));
    const decisions: PlanDecision[] = [{ id: "dec-L2-choose-clip", lineId: "L2", kind: "choose-clip", question: "Two clips fit line 1. Which one?", options: [{ id: "a", label: "The first clip", recommended: true }, { id: "b", label: "The second clip" }], answer: "b", answeredBy: "person" }];
    expect(check(project, { decisions }).find((i) => i.id === "clip:L2")!.state).toBe("info");
  });

  it("text not heard: a line trimmed too far by hand", async () => {
    const { project } = await built();
    const speech = clipsOf(project, "L3").find((clip) => clip.metadata?.planPart === "speech") as { inPoint: number; outPoint: number; duration: number };
    // Keep only "First the".
    speech.outPoint = L3[1].end + 0.05;
    speech.duration = speech.outPoint - speech.inPoint;
    const item = check(project).find((i) => i.id === "text:L3")!;
    expect(item).toMatchObject({ kind: "text", severity: "error", plan: "“First the captions were late.”", cut: "“First the”" });
    expect(item.params.coverage).toBe(40);
    expect(lineChecks(project, project.videoPlan!.plan, check(project))[2]).toMatchObject({ mark: "differs", severity: "error" });
  });

  it("text is not judged for a clip whose words are not loaded", async () => {
    const { project } = await built();
    const state = project.videoPlan!;
    const items = compareCutToPlan(project, state.plan, state.matches, [], [], { kinds: KINDS });
    expect(items.filter((i) => i.kind === "text")).toEqual([]);
  });

  it("order differs: the end moved before line 2 by hand is the one reported", async () => {
    const { project } = await built();
    const end = clipsOf(project, "L5");
    const line2Start = Math.min(...clipsOf(project, "L2").map((clip) => clip.startTime));
    for (const clip of end) (clip as { startTime: number }).startTime = line2Start - 0.5;
    const order = check(project).filter((i) => i.kind === "order");
    expect(order.map((i) => i.id)).toEqual(["order:L5"]);
    expect(order[0]).toMatchObject({ plan: "After line 2.", cut: "After the hook." });
  });

  it("a picture Cobble added is asked about only while it's in the cut", async () => {
    const { project } = await built();
    const shown = clipsOf(project, "L3").find((clip) => clip.metadata?.planPart === "picture")!;
    const added: AutoChange = { id: "ac-L3-broll", lineId: "L3", kind: "broll-added", status: "open", text: "" };
    const asked = () => check(project, { autoChanges: [added] }).some((item) => item.autoChangeId === added.id);
    expect(asked()).toBe(true);
    removeClips(project, new Set([shown.id]));
    expect(asked()).toBe(false);
  });

  it("auto-changes and open decisions are listed, each once, with their options", async () => {
    const { project, result } = await built();
    const items = check(project, { autoChanges: result.autoChanges });
    const changes = items.filter((i) => i.kind === "auto-change");
    expect(changes.length).toBe(result.autoChanges.length);
    // A face position taken as a guess is shown, not counted (prompt 21); every other change asks the person.
    expect(changes.every((i) => i.state === (i.params.changeKind === "face-assumed" ? "info" : "open") && i.autoChangeId)).toBe(true);
    const fine = result.autoChanges.map((c, i) => (i === 0 ? { ...c, status: "fine" as const } : c));
    expect(check(project, { autoChanges: fine }).find((i) => i.autoChangeId === fine[0].id)!.state).toBe("kept");
    // Line 3's B-roll is 2.2 s against a 2.1 s line, line 2's screen 2 s: no question. A longer one asks.
    const asked = await built((m) => m.map((x) => (x.lineId === "L2" ? { ...x, picture: { mediaId: "screen", sourceIn: 2, sourceOut: 9 } } : x)));
    const decision = check(asked.project).find((i) => i.kind === "decision")!;
    expect(decision).toMatchObject({ lineId: "L2", decisionId: "dec-L2-picture-longer", state: "open" });
    expect(decision.options!.map((o) => o.id)).toEqual(["first", "middle", "last"]);
    expect(decision.cut).toBe("Use the first part (recommended, in use).");
  });

  it("Keep the cut: a kept item stays kept until the cut changes again", async () => {
    const { project } = await built();
    removeClips(project, new Set(clipsOf(project, "L3").filter((clip) => clip.metadata?.planPart !== "speech").map((clip) => clip.id)));
    const item = check(project).find((i) => i.id === "layout:L3")!;
    const kept = { [item.id]: item.signature };
    expect(check(project, { kept }).find((i) => i.id === "layout:L3")!.state).toBe("kept");
    expect(lineChecks(project, project.videoPlan!.plan, check(project, { kept }))[2].mark).toBe("match");
    // The speaker zoomed in after that: a new difference, open again.
    const speaker = clipsOf(project, "L3").find((clip) => clip.metadata?.planPart === "speech")!;
    (speaker as { transform: Clip["transform"] }).transform = fillRect({ width: 1080, height: 1920 }, { x: 0, y: 0, width: 1080, height: 1920 }, { width: 1080, height: 1920 }, { x: 0.5, y: 0.4 }, 1.5);
    expect(check(project, { kept }).find((i) => i.id === "layout:L3")!.state).toBe("open");
  });

  it("never changes the project", async () => {
    const { project, result } = await built();
    const before = JSON.stringify(project);
    check(project, { autoChanges: result.autoChanges });
    checkCut(project, { words: WORDS, kinds: KINDS });
    expect(JSON.stringify(project)).toBe(before);
  });
});

describe("summary", () => {
  it("says how many lines match, how many need a look, and the changes nobody asked for", async () => {
    const { project, result } = await built();
    const items = check(project, { autoChanges: [{ ...result.autoChanges[0], kind: "pauses-cut" }] });
    const summary = summarizeCheck(lineChecks(project, project.videoPlan!.plan, items), items);
    expect(summary).toMatchObject({ lines: 5, matching: 4, needLook: 1, changes: 1, questions: 0, open: 2 });
    expect(checkSummaryText(summary)).toBe("4 of 5 lines match. 1 needs a look, and Cobble made 1 change you didn't ask for.");
    expect(checkSummaryText({ lines: 6, matching: 4, needLook: 2, changes: 1, questions: 0, open: 3 })).toBe("4 of 6 lines match. 2 need a look, and Cobble made 1 change you didn't ask for.");
  });

  it("a fully matching cut says Matches your plan", async () => {
    const { project } = await built((m) => m);
    const state = project.videoPlan!;
    const without: VideoPlan = { ...state.plan, lines: state.plan.lines.filter((line) => line.id !== "L4") };
    const items = compareCutToPlan(project, without, state.matches, [], [], { words: WORDS, kinds: KINDS });
    const summary = summarizeCheck(lineChecks(project, without, items), items);
    expect(summary.open).toBe(0);
    expect(checkSummaryText(summary)).toBe("Matches your plan.");
  });
});
