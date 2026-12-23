import { beforeEach, describe, expect, it, vi } from "vitest";
import { makePlanLine, type LineMatch, type MediaItem, type ProjectVideoPlan } from "@openreel/core";

vi.mock("../stores/project-store", async () => {
  const { create } = await import("zustand");
  return { useProjectStore: create(() => ({ project: { id: "p", mediaLibrary: { items: [] } }, hasOpenProject: true })) };
});
vi.mock("../stores/source-transcript-store", async () => {
  const { createStore } = await import("zustand/vanilla");
  const store = createStore(() => ({ entries: {} }));
  return { getSourceTranscriptStore: () => store };
});

import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { clipStates, pendingMedia, rematchPlan, transcribingProgress } from "./plan-matching";

const media = (id: string, name: string, sound: boolean, duration = 10): MediaItem =>
  ({ id, name, type: "video", fileHandle: null, blob: null, thumbnailUrl: null, waveformData: null, metadata: { duration, channels: sound ? 2 : 0, width: 640, height: 360, frameRate: 30, codec: "h264", sampleRate: 48000, fileSize: 1 } }) as unknown as MediaItem;

const ready = (text: string, start = 0) => ({
  status: "ready",
  transcript: { words: text.split(" ").map((w, i) => ({ text: w, start: start + i * 0.4, end: start + i * 0.4 + 0.35 })), sentences: [] },
});

type TestProject = { id: string; mediaLibrary: { items: MediaItem[] }; videoPlan?: ProjectVideoPlan };
const projectStore = useProjectStore as unknown as { getState(): { project: TestProject }; setState(s: { project: TestProject }): void };
const transcriptStore = getSourceTranscriptStore() as unknown as { setState(s: { entries: Record<string, unknown> }): void };

const line = makePlanLine({ text: "I built a habit tracker in sixteen days", role: "hook" }, "hook");
const plan = (matches: LineMatch[] = []): ProjectVideoPlan => ({
  schemaVersion: 1,
  plan: { id: "plan", version: 1, source: "pasted", lines: [line], updatedAt: 1 },
  matches,
  decisions: [],
  autoChanges: [],
});

beforeEach(() => {
  transcriptStore.setState({ entries: {} });
  projectStore.setState({
    project: { id: "p", mediaLibrary: { items: [media("a", "talk.mp4", true, 6), media("s", "Screen Recording 1.mov", false), media("b", "street.mp4", false)] }, videoPlan: plan() },
  });
});

describe("clip states", () => {
  it("a clip with sound waits for its words; a silent screen recording and B-roll are decided by name and sound", () => {
    const states = clipStates(projectStore.getState().project.mediaLibrary.items, undefined, {});
    expect(states.map((s) => [s.media.id, s.kind, s.waiting])).toEqual([["a", null, true], ["s", "screen", false], ["b", "broll", false]]);
    expect([...pendingMedia(states)]).toEqual(["a"]);
  });

  it("words over 30% of the length make a clip Talking; a person's kind wins", () => {
    const entries = { a: ready("I built a habit tracker in 16 days") } as never;
    expect(clipStates(projectStore.getState().project.mediaLibrary.items, undefined, entries)[0].kind).toBe("talking");
    const state = { ...plan(), mediaKinds: { a: { kind: "broll", chosenBy: "person" } } } as ProjectVideoPlan;
    expect(clipStates(projectStore.getState().project.mediaLibrary.items, state, entries)[0].kind).toBe("broll");
  });
});

describe("rematchPlan", () => {
  it("matches as the words arrive, written without an undo step", () => {
    // No words yet: the line is written as Missing (no match existed), and running again changes nothing.
    expect(rematchPlan()).toBe(true);
    expect(projectStore.getState().project.videoPlan!.matches[0].status).toBe("missing");
    expect(rematchPlan()).toBe(false);
    transcriptStore.setState({ entries: { a: ready("I built a habit tracker in 16 days") } });
    expect(rematchPlan()).toBe(true);
    const m = projectStore.getState().project.videoPlan!.matches[0];
    expect(m.status).toBe("matched");
    expect(m.speech!.mediaId).toBe("a");
  });

  it("keeps a line's match while its clip's words are still loading (a reload)", () => {
    const kept: LineMatch = { lineId: "hook", status: "matched", speech: { mediaId: "a", sourceIn: 0, sourceOut: 3 }, candidates: [{ mediaId: "a", sourceIn: 0, sourceOut: 3 }], confidence: 1, chosenBy: "cobble" };
    projectStore.setState({ project: { ...projectStore.getState().project, videoPlan: plan([kept]) } });
    expect(rematchPlan()).toBe(false);
    expect(projectStore.getState().project.videoPlan!.matches[0]).toEqual(kept);
  });

  it("never moves the person's choice", () => {
    transcriptStore.setState({ entries: { a: ready("I built a habit tracker in 16 days. I built a habit tracker in 16 days.") } });
    const chosen: LineMatch = { lineId: "hook", status: "matched", speech: { mediaId: "a", sourceIn: 0, sourceOut: 2.75 }, candidates: [], confidence: 1, chosenBy: "person" };
    projectStore.setState({ project: { ...projectStore.getState().project, videoPlan: plan([chosen]) } });
    rematchPlan();
    expect(projectStore.getState().project.videoPlan!.matches[0]).toEqual(chosen);
  });
});

describe("transcribingProgress", () => {
  it("counts the clips with sound that are transcribed, of those that will be", () => {
    const clips = [
      { waiting: false, words: [] },
      { waiting: true },
      { waiting: true },
      { waiting: false }, // no sound, or could not be transcribed
      { waiting: false, words: [{ text: "hi", start: 0, end: 1 }] },
    ];
    expect(transcribingProgress(clips)).toEqual({ done: 2, total: 4, pending: 2 });
    expect(transcribingProgress([])).toEqual({ done: 0, total: 0, pending: 0 });
  });
});
