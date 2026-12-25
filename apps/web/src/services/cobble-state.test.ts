import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunCard } from "../agent-bridge/agent-panel";
import { cobbleState, DONE_MS, heard, runFacts, useSenses, watchDrags, type CobbleFacts } from "./cobble-state";

const quiet: CobbleFacts = { awake: true, dragging: false, typing: false, working: false, thinking: false, asking: false, stuck: false, done: false };
const card = (extra: Partial<RunCard>): RunCard => ({ id: "r", prompt: "x", mode: "act", state: "done", startedAt: 0, steps: [], versionId: "v", agent: "Claude", ...extra } as unknown as RunCard);
const run = (extra: Partial<RunCard>, now = 1_000) => cobbleState({ ...quiet, ...runFacts(card(extra), now) });

describe("Cobble's state is what is really happening", () => {
  it("a run from start to finish: thinking, working, done, then idle", () => {
    expect(run({ state: "starting" })).toBe("thinking");
    expect(run({ state: "running", steps: [{ id: "1", words: "", state: "running" }] as never })).toBe("working");
    expect(run({ state: "running", steps: [{ id: "1", words: "", state: "done" }] as never })).toBe("thinking");
    expect(run({ state: "done", endedAt: 1_000 })).toBe("done");
    expect(run({ state: "done", endedAt: 1_000 }, 1_000 + DONE_MS)).toBe("idle");
  });
  it("a failure is stuck; a run the person stopped is not", () => {
    expect(run({ state: "failed", endedAt: 1_000 })).toBe("stuck");
    expect(run({ state: "stopped", endedAt: 1_000 })).toBe("idle");
  });
  it("asleep only with no bridge and nothing going on", () => {
    expect(cobbleState({ ...quiet, awake: false })).toBe("asleep");
    expect(cobbleState({ ...quiet, awake: false, working: true })).toBe("working");
    expect(cobbleState({ ...quiet, awake: false, typing: true })).toBe("asleep");
  });
  it("clips over the window come first, then the work, then a question", () => {
    expect(cobbleState({ ...quiet, dragging: true, working: true })).toBe("listening");
    expect(cobbleState({ ...quiet, asking: true, working: true })).toBe("working");
    expect(cobbleState({ ...quiet, asking: true })).toBe("asking");
    expect(cobbleState({ ...quiet, asking: true, typing: true })).toBe("listening");
  });
});

describe("hearing", () => {
  afterEach(() => { vi.useRealTimers(); useSenses.setState({ typing: false, dragging: false }); });
  it("listens while the person types, and stops soon after", () => {
    vi.useFakeTimers();
    heard("hel");
    expect(useSenses.getState().typing).toBe(true);
    vi.advanceTimersByTime(2_100);
    expect(useSenses.getState().typing).toBe(false);
    heard("x"); heard("");
    expect(useSenses.getState().typing).toBe(false);
  });
  it("notices files dragged over the window, and lets go when they leave", () => {
    const off = watchDrags();
    const drag = (type: string, types: string[]) => window.dispatchEvent(Object.assign(new Event(type), { dataTransfer: { types } }));
    drag("dragenter", ["text/plain"]);
    expect(useSenses.getState().dragging).toBe(false);
    drag("dragenter", ["Files"]); drag("dragenter", ["Files"]); drag("dragleave", ["Files"]);
    expect(useSenses.getState().dragging).toBe(true);
    drag("dragleave", ["Files"]);
    expect(useSenses.getState().dragging).toBe(false);
    off();
  });
});
