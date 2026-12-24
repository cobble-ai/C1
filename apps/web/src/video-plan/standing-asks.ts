/**
 * Standing asks (prompt 24): things the person asked for earlier in the chat that can only be done later, such as
 * "storyboards in a view" asked for before there is a script. The agent notes one with the standing_asks tool; when
 * the plan reaches the stage it needs, the chat's context tells the agent to do it now without asking again, and it
 * marks it done. Kept per project (in localStorage), and in every chat checkpoint, so a retry forgets an ask with the
 * turn that made it.
 */
import { create } from "zustand";
import type { BriefStage } from "@openreel/core";

export type AskStage = BriefStage | "cut";

export interface StandingAsk {
  id: string;
  /** In the person's terms, a few words: "storyboards in a view". */
  text: string;
  /** The stage at which it can be done; "cut": once there is a cut on the timeline (prompt 25). */
  when: AskStage;
  done?: boolean;
  at: number;
}

const KEY = "cobble-standing-asks";
const STAGES: readonly BriefStage[] = ["angle", "format", "script", "shots"];
export const isStage = (value: unknown): value is AskStage => typeof value === "string" && (value === "cut" || (STAGES as readonly string[]).includes(value));
/** The most open asks a chat keeps. */
export const MAX_ASKS = 5;

function load(): Record<string, StandingAsk[]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, StandingAsk[]>;
  } catch {
    return {};
  }
}

interface AsksState {
  byProject: Record<string, StandingAsk[]>;
  add: (projectId: string, text: string, when: AskStage) => StandingAsk | string;
  done: (projectId: string, id: string) => boolean;
  setAll: (projectId: string, asks: StandingAsk[]) => void;
}

let n = 0;
export const useStandingAsks = create<AsksState>((set, get) => ({
  byProject: load(),
  add: (projectId, raw, when) => {
    const text = raw.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!text) return "Pass the ask in a few words.";
    const mine = get().byProject[projectId] ?? [];
    const same = mine.find((ask) => !ask.done && ask.text.toLowerCase() === text.toLowerCase());
    if (same) return same;
    if (mine.filter((ask) => !ask.done).length >= MAX_ASKS) return `There are already ${MAX_ASKS} open asks. Do or finish one first.`;
    const ask: StandingAsk = { id: `ask-${Date.now().toString(36)}-${(++n).toString(36)}`, text, when, at: Date.now() };
    get().setAll(projectId, [...mine, ask]);
    return ask;
  },
  done: (projectId, id) => {
    const mine = get().byProject[projectId] ?? [];
    if (!mine.some((ask) => ask.id === id && !ask.done)) return false;
    get().setAll(projectId, mine.map((ask) => (ask.id === id ? { ...ask, done: true } : ask)));
    return true;
  },
  setAll: (projectId, asks) => {
    const byProject = { ...get().byProject, [projectId]: asks };
    if (!asks.length) delete byProject[projectId];
    set({ byProject });
    try { localStorage.setItem(KEY, JSON.stringify(byProject)); } catch { /* Holds until the page closes. */ }
  },
}));

const reached = (stage: BriefStage | undefined, when: AskStage, hasCut: boolean) => (when === "cut" ? hasCut : STAGES.indexOf(stage ?? "angle") >= STAGES.indexOf(when));

/** The open asks of a project, and which of them can be done at this stage. */
export function openAsks(projectId: string, stage: BriefStage | undefined, hasCut = false): { waiting: StandingAsk[]; due: StandingAsk[] } {
  const open = (useStandingAsks.getState().byProject[projectId] ?? []).filter((ask) => !ask.done);
  return { waiting: open.filter((ask) => !reached(stage, ask.when, hasCut)), due: open.filter((ask) => reached(stage, ask.when, hasCut)) };
}

/** The words for the chat's context: what is waiting, and what to do now without asking. Empty when there are none. */
export function standingAsksContext(projectId: string, stage: BriefStage | undefined, hasCut = false): string {
  const { waiting, due } = openAsks(projectId, stage, hasCut);
  const parts: string[] = [];
  if (due.length) parts.push(`Standing asks you can do now: ${due.map((ask) => `“${ask.text}” (${ask.id})`).join(", ")}. Do each now without asking whether they still want it, say so in one line, and mark it done with standing_asks done.`);
  if (waiting.length) parts.push(`Standing asks for later: ${waiting.map((ask) => `“${ask.text}” at ${ask.when}`).join(", ")}. Don't ask about them; they are done when the plan gets there.`);
  return parts.join(" ");
}

/** What the agent is told once it has built the cut: do what was asked for earlier, or offer the check once. */
export function afterTheCut(projectId: string): string {
  const due = openAsks(projectId, "angle", true).due.filter((ask) => ask.when === "cut");
  if (due.length) return `Standing asks you can do now, since the cut exists: ${due.map((ask) => `“${ask.text}” (${ask.id})`).join(", ")}. Do each now without asking whether they still want it, say so in one line, and mark it done with standing_asks done.`;
  return "Offer once, in your reply: \"Want me to check it before you export?\" (review_cut, only after they say yes).";
}
