import "../../test/install-local-storage-mock";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BridgeSnapshot } from "../../agent-bridge/client";
import { useAgentActivity } from "../../stores/agent-activity-store";
import { useProjectStore } from "../../stores/project-store";
import { useStyleStore } from "../../stores/style-store";
import { firstRunDone } from "../../services/first-run";
import { FirstRun } from "./FirstRun";

const bridge = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let snapshot = { status: "paired", token: "t", port: 1, managed: false, agents: [] as string[], skills: [] as string[], root: "" };
  return {
    get: () => snapshot,
    set: (next: Partial<typeof snapshot>) => { snapshot = { ...snapshot, ...next }; listeners.forEach((listener) => listener()); },
    reset: () => { snapshot = { ...snapshot, status: "paired", agents: [], skills: [] }; },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
});
const route = vi.hoisted(() => ({ current: "welcome" }));
const ready = vi.hoisted(() => ({ phase: "ready" }));

vi.mock("../../agent-bridge/client", () => ({
  getBridgeSnapshot: () => bridge.get() as BridgeSnapshot,
  subscribeBridge: bridge.subscribe,
  startAgentBridge: () => () => undefined,
  agentCommands: () => ({ claude: "claude mcp add cobble", codex: "codex mcp add cobble", cursor: "{\"mcpServers\":{}}" }),
}));
vi.mock("../../hooks/use-router", () => ({ useRouter: () => ({ route: route.current, navigate: vi.fn() }) }));
vi.mock("../../services/auto-transcribe", () => ({ startAutoTranscribe: () => () => undefined }));
vi.mock("../../services/footage", () => ({ openSampleShoot: vi.fn(), startFromFootage: vi.fn() }));
vi.mock("../../services/source-transcripts/speech-companion", () => ({ defaultCompanionDeps: () => ({}) }));
vi.mock("../../services/source-transcripts/speech-model-prep", () => ({
  defaultSpeechPrepDeps: () => ({}),
  getSpeechPrep: () => ready,
  speechPrepMessage: () => "Speech model: Ready",
  startSpeechModelPrep: () => Promise.resolve(),
  subscribeSpeechPrep: () => () => undefined,
}));

const step = (id: string) => screen.getByTestId(`first-run-${id}`);
const done = (id: string) => step(id).getAttribute("data-done");

function openFootage(projectId = "p1") {
  const { project } = useProjectStore.getState();
  useProjectStore.setState({
    hasOpenProject: true,
    project: { ...project, id: projectId, mediaLibrary: { ...project.mediaLibrary, items: [{ id: "m1", name: "talking-head.mp4" } as never] } },
  });
}

function agentCall(tool: string, change?: { moved?: Array<{ id: string; from: number }>; removed?: string[]; added?: string[] }, text = "Done.") {
  useAgentActivity.getState().start(tool, {}, "v1");
  useAgentActivity.getState().finish(text, false, change ? { moved: [], added: [], removed: [], captions: false, picture: false, ...change } : undefined);
}

beforeEach(() => {
  localStorage.clear();
  bridge.reset();
  route.current = "welcome";
  useAgentActivity.setState({ current: null, last: null, byVersion: {}, working: {} });
  useStyleStore.setState({ baselines: {} });
  const { project } = useProjectStore.getState();
  useProjectStore.setState({ hasOpenProject: false, project: { ...project, mediaLibrary: { ...project.mediaLibrary, items: [] } } });
});
afterEach(() => cleanup());

describe("FirstRun", () => {
  it("has three steps, none done at first", () => {
    render(<FirstRun />);
    expect(["agent", "sample", "cut"].map(done)).toEqual(["false", "false", "false"]);
    expect(screen.queryByTestId("first-run-footage")).toBeNull();
    // The editing skill is a note inside step one, not a step of its own.
    expect(step("agent").contains(screen.getByTestId("first-run-skill"))).toBe(true);
  });

  it("ticks step one when the bridge reports an agent, and keeps it ticked when the agent goes", () => {
    render(<FirstRun />);
    act(() => bridge.set({ agents: ["Claude Code"] }));
    expect(done("agent")).toBe("true");
    expect(step("agent")).toHaveTextContent("Your agent is connected (Claude Code)");
    act(() => bridge.set({ agents: [] }));
    expect(done("agent")).toBe("true");
    expect(done("sample")).toBe("false");
  });

  it("ticks step two once footage is open in a project", () => {
    render(<FirstRun />);
    act(() => openFootage());
    expect(done("sample")).toBe("true");
    expect(done("cut")).toBe("false");
  });

  it("ticks step three when an agent edit rearranges the footage", () => {
    render(<FirstRun />);
    act(() => openFootage());
    // Reading is not cutting, and a call that failed is not a cut.
    act(() => agentCall("read_timeline"));
    act(() => agentCall("edit_keep", { removed: ["c1"] }, "Not done. No ranges."));
    expect(done("cut")).toBe("false");
    act(() => agentCall("edit_keep", { removed: ["c1"], added: ["c2", "c3"] }));
    expect(done("cut")).toBe("true");
  });

  it("ticks step three when the agent says the first cut is done", () => {
    render(<FirstRun />);
    act(() => openFootage());
    act(() => agentCall("mark_first_cut"));
    expect(done("cut")).toBe("true");
  });

  it("ticks step three from a first cut remembered for this project", () => {
    useStyleStore.setState({ baselines: { "p1:v1": { at: 1, styleId: null, measure: {} as never } } });
    render(<FirstRun />);
    expect(done("cut")).toBe("false");
    act(() => openFootage("other"));
    expect(done("cut")).toBe("false");
    act(() => openFootage("p1"));
    expect(done("cut")).toBe("true");
  });

  it("finishes for good once all three are done, with nothing clicked", () => {
    render(<FirstRun />);
    act(() => bridge.set({ agents: ["Codex"] }));
    act(() => openFootage());
    expect(firstRunDone()).toBe(false);
    act(() => agentCall("edit_cut", { moved: [{ id: "c2", from: 4 }] }));
    expect(["agent", "sample", "cut"].map(done)).toEqual(["true", "true", "true"]);
    expect(firstRunDone()).toBe(true);
  });

  it("keeps showing the steps in the corner of the editor, with the last one to do", () => {
    route.current = "editor";
    render(<FirstRun />);
    act(() => openFootage());
    expect(screen.getByTestId("first-run")).toHaveAttribute("data-corner");
    expect(done("cut")).toBe("false");
    expect(step("cut")).toHaveTextContent("Make a first cut of my clips.");
  });
});
