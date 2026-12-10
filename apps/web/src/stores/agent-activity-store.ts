import { create } from "zustand";
import { itemNamed, wordsFor, type WorkArea, type WorkChange } from "../agent-bridge/agent-work";

/** One real tool call from the bridge. */
export interface AgentRequest {
  tool: string;
  /** The version it works on. */
  versionId: string;
  /** In plain words: "Trimming a clip", then "Trimmed a clip". */
  summary: string;
  /** Why it was not done, from the tool's own reply. */
  reason?: string;
  state: "running" | "done" | "not-done";
  /** Where on screen it happens, and the thing it is about. */
  area: WorkArea;
  item?: string;
  /** What changed on screen. Only for a version that is on screen. */
  change?: WorkChange;
}

interface ActivityState {
  current: AgentRequest | null;
  last: AgentRequest | null;
  /** The newest call on each version that an agent is busy with. */
  byVersion: Record<string, AgentRequest>;
  /** The same, in words. Empty for a version nobody is working on. */
  working: Record<string, string>;
  /** Whether the agent's work is animated. The one place it is turned off. */
  animate: boolean;
  setAnimate: (on: boolean) => void;
  start: (tool: string, args: unknown, versionId: string) => void;
  finish: (text: string, failed: boolean, change?: WorkChange) => void;
}

const KEY = "cobble-agent-animations";
/** A version with no call for this long is not being worked on any more. */
export const QUIET_MS = 6000;

function remembered(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

const quiet = new Map<string, ReturnType<typeof setTimeout>>();

export const useAgentActivity = create<ActivityState>((set, get) => ({
  current: null,
  last: null,
  byVersion: {},
  working: {},
  animate: remembered(),
  setAnimate: (on) => {
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {
      // It still holds until the page closes.
    }
    set({ animate: on });
  },
  start: (tool, args, versionId) => {
    const { doing, area } = wordsFor(tool);
    const current: AgentRequest = { tool, versionId, summary: doing, state: "running", area, item: itemNamed(args) };
    clearTimeout(quiet.get(versionId));
    set((state) => ({ current, byVersion: { ...state.byVersion, [versionId]: current }, working: { ...state.working, [versionId]: `${doing}…` } }));
  },
  finish: (text, failed, change) => {
    const { current } = get();
    if (!current) return;
    const notDone = failed || text.startsWith("Not done") || text.startsWith("Can't tell");
    const { versionId } = current;
    const last: AgentRequest = {
      ...current,
      state: notDone ? "not-done" : "done",
      summary: notDone ? "Could not finish" : wordsFor(current.tool).did,
      ...(notDone ? { reason: text.split("\n")[0]?.slice(0, 240) } : {}),
      item: change?.moved[0]?.id ?? change?.added[0] ?? current.item,
      change,
    };
    set((state) => ({ current: null, last, byVersion: { ...state.byVersion, [versionId]: last }, working: { ...state.working, [versionId]: last.summary } }));
    clearTimeout(quiet.get(versionId));
    quiet.set(versionId, setTimeout(() => set((state) => {
      const { [versionId]: _quiet, ...byVersion } = state.byVersion;
      const { [versionId]: _words, ...working } = state.working;
      return { byVersion, working };
    }), QUIET_MS));
  },
}));
