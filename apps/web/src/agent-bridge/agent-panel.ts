import { create } from "zustand";
import type { AgentCliStatus, AgentMode, AgentModelId, RunEvent } from "@openreel/agent-bridge/protocol";
import { AGENT_MODELS, isAgentModel } from "@openreel/agent-bridge";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";
import { changeBetween, workOf, wordsFor, type Work } from "./agent-work";
import { getBridgeSnapshot, onCompanionControl, sendToCompanion } from "./client";
import { addVersions, projectOfVersion, removeVersion, switchToVersion } from "./version-timeline";

/**
 * The agent panel: requests typed in the editor, carried out by the person's
 * own agent that the companion starts. Each request is a card. Everything here
 * is in plain words; tool names, ids and raw output never reach the screen.
 */

export type StepState = "running" | "done" | "not-done" | "refused";

export interface PanelStep {
  id: string;
  /** In plain words, from wordsFor. */
  words: string;
  state: StepState;
  reason?: string;
}

export interface PanelPlan {
  summary: string;
  steps: string[];
}

export interface RunCard {
  id: string;
  prompt: string;
  mode: AgentMode;
  /** A run that carries out a plan. */
  apply?: { steps: string[]; versionId?: string; versionName?: string; fromCard: string };
  /** The agent's session this run continues. */
  resume?: string;
  /** A plan a terminal agent proposed: there is no run behind this card. */
  fromTerminal?: boolean;
  agent: string;
  state: "starting" | "running" | "done" | "failed" | "stopped";
  startedAt: number;
  endedAt?: number;
  steps: PanelStep[];
  /** The agent's latest words while it works. */
  said?: string;
  /** Its final words. */
  result?: string;
  sessionId?: string;
  plan?: PanelPlan;
  /** The apply run started from this card's plan. */
  appliedBy?: string;
  /** The version the run worked on, and what it looked like before. */
  versionId: string;
  before?: Work;
  changeWords?: string;
  /** How many edits went through. */
  edits?: number;
  undone?: boolean;
  signedOut?: boolean;
}

/** An earlier conversation, put away by New chat. Its cards come back as they were. */
export interface PastChat {
  id: string;
  title: string;
  at: number;
  cards: RunCard[];
}

interface PanelState {
  mode: AgentMode;
  /** The model Claude Code runs with. Codex picks its own. */
  model: AgentModelId;
  cli: AgentCliStatus | null;
  cards: RunCard[];
  /** Earlier chats, newest first. */
  history: PastChat[];
  setMode: (mode: AgentMode) => void;
  setModel: (model: AgentModelId) => void;
  /** Put the conversation away and start an empty one. False while a request runs. */
  newChat: () => boolean;
  /** Bring back an earlier chat; the one on screen goes into the history. False while a request runs. */
  openChat: (id: string) => boolean;
  check: () => void;
  /** Start a request. Returns false when it could not be sent. */
  send: (prompt: string, options?: { resume?: string }) => boolean;
  stop: (id: string) => void;
  retry: (id: string) => boolean;
  apply: (id: string, inNewVersion: boolean) => boolean;
  undo: (id: string) => void;
  canUndo: (id: string) => boolean;
  running: () => RunCard | undefined;
}

const MODEL_KEY = "cobble-agent-model";
const HISTORY_LIMIT = 20;

function rememberedModel(): AgentModelId {
  try {
    const stored = localStorage.getItem(MODEL_KEY);
    if (isAgentModel(stored)) return stored;
  } catch {
    // The default below.
  }
  return AGENT_MODELS[0].id;
}

function pastChat(cards: RunCard[]): PastChat {
  return { id: newId(), title: cards[0]?.prompt.split("\n")[0].slice(0, 80) ?? "", at: cards.at(-1)?.startedAt ?? Date.now(), cards };
}

const newId = () => `run-${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

function workOn(versionId: string): Work | undefined {
  try {
    if (versionId === useVersions.getState().set.currentId) return workOf(useProjectStore.getState().project);
    return workOf(projectOfVersion(versionId));
  } catch {
    return undefined;
  }
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What a run changed, in a few words. `edited` is whether any edit went through, for changes that move nothing (volume). */
export function changeInWords(before: Work | undefined, after: Work | undefined, edited = false): string {
  if (!before || !after) return edited ? "Made the changes." : "";
  const of = (work: Work, clip: boolean) => [...work.items.values()].filter((item) => (item.kind === "clip") === clip);
  const parts: string[] = [];
  const clipsBefore = of(before, true);
  const clipsAfter = of(after, true);
  if (clipsAfter.length !== clipsBefore.length) parts.push(`now ${plural(clipsAfter.length, "clip")} (was ${clipsBefore.length})`);
  const moved = changeBetween(before, after).moved.length;
  if (moved) parts.push(`moved ${plural(moved, "clip")}`);
  // A split keeps the first piece's id and ends it earlier: with more clips than before, that is not a trim.
  const split = clipsAfter.length > clipsBefore.length;
  const trimmed = clipsAfter.filter((item) => {
    const old = before.items.get(item.id);
    if (!old) return false;
    if (old.inPoint !== item.inPoint || old.speed !== item.speed) return true;
    return !split && (Math.abs(old.duration - item.duration) > 0.001 || old.outPoint !== item.outPoint);
  }).length;
  if (trimmed) parts.push(`trimmed or retimed ${plural(trimmed, "clip")}`);
  const added = of(after, false).filter((item) => !before.items.has(item.id)).length;
  const removed = of(before, false).filter((item) => !after.items.has(item.id)).length;
  if (added) parts.push(`added ${plural(added, "title or graphic", "titles or graphics")}`);
  if (removed) parts.push(`removed ${plural(removed, "title or graphic", "titles or graphics")}`);
  if (before.captions !== after.captions) parts.push("changed the captions");
  if (!parts.length) return edited ? "Changed settings that move nothing on the timeline, such as volume." : "Nothing on the timeline changed.";
  const text = parts.join(", ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

/** Tools that change the edit, to tell a run that only looked from one that changed something. */
const EDITS = /^(edit_|place_overlay_template$|create_code_overlay$|remove_code_overlay$|undo$|redo$)/;
/** Which tool each running step is, kept out of what is shown. */
const stepTools = new Map<string, string>();

/** The agent's words, without tool names or code blocks. */
export function plainWords(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`?mcp__cobble__([a-z_]+)`?/g, (_, name: string) => wordsFor(name).doing.toLowerCase())
    .replace(/`([a-z]+_[a-z_]+)`/g, (whole, name: string) => (wordsFor(name).doing === "Working" ? whole : wordsFor(name).doing.toLowerCase()))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function update(id: string, change: (card: RunCard) => RunCard): void {
  usePanel.setState((state) => ({ cards: state.cards.map((card) => (card.id === id ? change(card) : card)) }));
}

function onRunEvent(id: string, event: RunEvent): void {
  update(id, (card) => {
    switch (event.kind) {
      case "started":
        return { ...card, state: "running", agent: event.agent };
      case "session":
        return { ...card, sessionId: event.sessionId };
      case "step": {
        stepTools.set(`${id}:${event.id}`, event.tool);
        if (event.tool === "propose_plan") return { ...card, steps: [...card.steps, { id: event.id, words: "Writing the plan", state: "running" }] };
        return { ...card, steps: [...card.steps, { id: event.id, words: wordsFor(event.tool).doing, state: "running" }] };
      }
      case "step-end": {
        const edited = event.ok && EDITS.test(stepTools.get(`${id}:${event.id}`) ?? "");
        stepTools.delete(`${id}:${event.id}`);
        return {
          ...card,
          edits: (card.edits ?? 0) + (edited ? 1 : 0),
          steps: card.steps.map((step) => {
            if (step.id !== event.id) return step;
            if (event.refused) return { ...step, state: "refused", reason: `Not done in ${event.refused === "ask" ? "Ask" : "Plan"} mode: this would change the edit.` };
            if (!event.ok) return { ...step, state: "not-done", reason: event.text ? plainWords(event.text).split("\n")[0] : undefined };
            return { ...step, state: "done" };
          }),
        };
      }
      case "say":
        return { ...card, said: plainWords(event.text) };
      case "end": {
        const after = workOn(card.versionId);
        const state = event.stopped ? "stopped" : event.ok ? "done" : "failed";
        const result = event.stopped ? "Stopped." : plainWords(event.text) || (event.ok ? "Finished." : "The agent stopped with an error.");
        return {
          ...card, state, result, endedAt: Date.now(), signedOut: event.signedOut,
          steps: card.steps.map((step) => (step.state === "running" ? { ...step, state: "not-done" } : step)),
          changeWords: changeInWords(card.before, after, (card.edits ?? 0) > 0),
        };
      }
    }
  });
  if (event.kind === "end" && event.signedOut) usePanel.setState((state) => ({ cli: state.cli ? { ...state.cli, state: "signed-out" } : state.cli }));
}

function onPlan(message: { runId?: unknown; agent?: unknown; summary?: unknown; steps?: unknown }): void {
  const steps = Array.isArray(message.steps) ? message.steps.filter((step): step is string => typeof step === "string") : [];
  if (!steps.length) return;
  const plan: PanelPlan = { summary: typeof message.summary === "string" ? message.summary : steps[0], steps };
  const runId = typeof message.runId === "string" ? message.runId : "";
  if (runId && usePanel.getState().cards.some((card) => card.id === runId)) {
    update(runId, (card) => ({ ...card, plan }));
    return;
  }
  // A terminal agent's plan: a card of its own, ready to apply.
  const agent = typeof message.agent === "string" && message.agent ? message.agent : "Agent";
  const card: RunCard = {
    id: newId(), prompt: `Plan from ${agent} in Terminal`, mode: "plan", fromTerminal: true, agent, state: "done",
    startedAt: Date.now(), endedAt: Date.now(), steps: [], plan, versionId: useVersions.getState().set.currentId, result: plan.summary,
  };
  usePanel.setState((state) => ({ cards: [...state.cards, card] }));
}

function begin(card: Omit<RunCard, "state" | "startedAt" | "steps" | "versionId" | "agent"> & { versionId?: string }): boolean {
  if (usePanel.getState().running()) return false;
  const versionId = card.versionId ?? useVersions.getState().set.currentId;
  const full: RunCard = { ...card, versionId, state: "starting", startedAt: Date.now(), steps: [], agent: usePanel.getState().cli?.name ?? "Agent", before: workOn(versionId) };
  const sent = sendToCompanion({
    type: "run-start", runId: full.id, prompt: full.prompt, mode: full.mode, model: usePanel.getState().model,
    ...(full.resume ? { resume: full.resume } : {}),
    ...(full.apply ? { apply: { steps: full.apply.steps, ...(full.apply.versionId ? { versionId: full.apply.versionId } : {}) } } : {}),
  });
  if (!sent) return false;
  usePanel.setState((state) => ({ cards: [...state.cards, full].slice(-30) }));
  return true;
}

export const usePanel = create<PanelState>((set, get) => ({
  mode: "agent",
  model: rememberedModel(),
  cli: null,
  cards: [],
  history: [],
  setMode: (mode) => {
    set({ mode });
    sendToCompanion({ type: "mode", mode });
  },
  setModel: (model) => {
    if (!isAgentModel(model)) return;
    try { localStorage.setItem(MODEL_KEY, model); } catch { /* It holds until the page closes. */ }
    set({ model });
  },
  newChat: () => {
    if (get().running()) return false;
    const { cards, history } = get();
    if (cards.length) set({ cards: [], history: [pastChat(cards), ...history].slice(0, HISTORY_LIMIT) });
    return true;
  },
  openChat: (id) => {
    if (get().running()) return false;
    const { cards, history } = get();
    const chat = history.find((item) => item.id === id);
    if (!chat) return false;
    const rest = history.filter((item) => item.id !== id);
    set({ cards: chat.cards, history: (cards.length ? [pastChat(cards), ...rest] : rest).slice(0, HISTORY_LIMIT) });
    return true;
  },
  check: () => {
    if (sendToCompanion({ type: "cli-check" })) set({ cli: { type: "agent-cli", state: "checking" } });
  },
  running: () => get().cards.find((card) => card.state === "starting" || card.state === "running"),
  send: (prompt, options) => {
    const text = prompt.trim();
    if (!text) return false;
    return begin({ id: newId(), prompt: text, mode: get().mode, ...(options?.resume ? { resume: options.resume } : {}) });
  },
  stop: (id) => {
    sendToCompanion({ type: "run-stop", runId: id });
  },
  retry: (id) => {
    const card = get().cards.find((item) => item.id === id);
    if (!card || card.fromTerminal) return false;
    return begin({ id: newId(), prompt: card.prompt, mode: card.mode, resume: card.resume, apply: card.apply, versionId: card.apply?.versionId });
  },
  apply: (id, inNewVersion) => {
    const card = get().cards.find((item) => item.id === id);
    if (!card?.plan || card.appliedBy || get().running()) return false;
    let versionId: string | undefined;
    let versionName: string | undefined;
    if (inNewVersion) {
      versionName = `Plan: ${card.plan.summary}`.slice(0, 40);
      // A copy of the version in front. Nothing on screen changes until it is opened.
      [versionId] = addVersions([{ name: versionName, brief: "" }], useVersions.getState().set.currentId);
    }
    const runId = newId();
    const started = begin({
      id: runId, prompt: card.fromTerminal ? card.plan.summary : card.prompt, mode: get().mode,
      apply: { steps: card.plan.steps, versionId, versionName, fromCard: card.id }, versionId,
    });
    if (started) update(id, (item) => ({ ...item, appliedBy: runId }));
    else if (versionId) removeVersion(versionId);
    return started;
  },
  canUndo: (id) => {
    const card = get().cards.find((item) => item.id === id);
    if (!card || card.undone || card.state === "starting" || card.state === "running") return false;
    if (card.apply?.versionId) return useVersions.getState().set.versions.some((version) => version.id === card.apply?.versionId);
    if (card.versionId !== useVersions.getState().set.currentId) return false;
    const entries = useProjectStore.getState().actionExecutor.getHistory().getHistoryEntries();
    return entries.at(-1)?.groupId === `agent-${card.id}`;
  },
  undo: (id) => {
    const card = get().cards.find((item) => item.id === id);
    if (!card || !get().canUndo(id)) return;
    if (card.apply?.versionId) {
      // The plan went into a version of its own: undoing it removes that version. Main was never touched.
      removeVersion(card.apply.versionId);
    } else {
      void useProjectStore.getState().undo();
    }
    update(id, (item) => ({ ...item, undone: true }));
  },
}));

/** Open the version a plan was applied in. */
export function openVersion(versionId: string): void {
  try {
    switchToVersion(versionId);
  } catch {
    // It was removed.
  }
}

let installed = false;

/** Listen to the companion. Safe to call more than once. */
export function installAgentPanel(): void {
  if (installed) return;
  installed = true;
  // The companion forgets the mode when the editor goes away; say it again, and ask which agent is there.
  const greet = () => {
    sendToCompanion({ type: "mode", mode: usePanel.getState().mode });
    usePanel.getState().check();
  };
  // The editor pairs as soon as the app opens, often on the projects page, before this panel exists. Then the
  // "paired" message below has already gone by, and without this the panel never learns an agent is there.
  if (getBridgeSnapshot().status === "paired") greet();
  onCompanionControl((message) => {
    if (message.type === "paired") {
      greet();
      // A run that was going when the editor lost the companion has ended with it.
      for (const card of usePanel.getState().cards) {
        if (card.state === "starting" || card.state === "running") onRunEvent(card.id, { kind: "end", ok: false, exitCode: null, text: "The companion restarted, so this request stopped." });
      }
      return;
    }
    if (message.type === "agent-cli") usePanel.setState({ cli: message as unknown as AgentCliStatus });
    if (message.type === "plan") onPlan(message);
    if (message.type === "run" && typeof message.runId === "string" && message.event && typeof message.event === "object") {
      onRunEvent(message.runId, message.event as RunEvent);
    }
  });
}
