import { create } from "zustand";

export interface AgentRequest {
  tool: string;
  summary: string;
  state: "running" | "done" | "not-done";
}

interface ActivityState {
  current: AgentRequest | null;
  last: AgentRequest | null;
  highlight: string[];
  start: (tool: string, args: unknown) => void;
  finish: (text: string, failed: boolean) => void;
}

function plain(tool: string): string {
  return tool.replaceAll("_", " ");
}

export const useAgentActivity = create<ActivityState>((set, get) => ({
  current: null,
  last: null,
  highlight: [],
  start: (tool, args) => {
    const id = typeof args === "object" && args && "clipId" in args && typeof (args as { clipId: unknown }).clipId === "string"
      ? [(args as { clipId: string }).clipId]
      : [];
    set({ current: { tool, summary: `Working on ${plain(tool)}.`, state: "running" }, highlight: id });
  },
  finish: (text, failed) => {
    const current = get().current;
    const request: AgentRequest = {
      tool: current?.tool ?? "edit",
      summary: text.split("\n")[0]?.slice(0, 240) || (failed ? "Could not finish." : "Done."),
      state: failed || text.startsWith("Not done") || text.startsWith("Can't tell") ? "not-done" : "done",
    };
    set({ current: null, last: request, highlight: [] });
  },
}));
