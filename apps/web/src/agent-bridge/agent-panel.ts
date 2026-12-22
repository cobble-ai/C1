import { styleNotesContext } from "../services/style-notes";
import type { MessageAttachment } from "../stores/plan-refs-store";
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

/**
 * Why a step was not done, for the person: the tool's first line. A refusal that names another tool ("Offer angles
 * with offer_angles first"), a field name ("sourceName") or the person in the third person ("Their last video…") is
 * guidance for the agent, not news for the person, so it shows no reason (prompt 21).
 */
export function personReason(text: string | undefined): string | undefined {
  const line = text ? plainWords(text).split("\n")[0] : "";
  if (!line || /\b[a-z]+_[a-z_]+\b|\b[a-z]+[A-Z][A-Za-z]*\b/.test(line) || /\b(?:the person|their|they)\b/i.test(line)) return undefined;
  return line;
}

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
  /** Files attached on the Plan screen (references, never footage): shown as cards under the message. */
  attachments?: MessageAttachment[];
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
  /** How many of those changed the script (the plan), not the timeline. */
  scriptEdits?: number;
  undone?: boolean;
  signedOut?: boolean;
  /** The agent's own permissions refused a Cobble tool (an older bridge): the card shows one plain line, never its raw text. */
  denied?: boolean;
  /** How full the agent's context was after this run, as the agent reported it. */
  usage?: ContextUsage;
}

/** Tokens in the agent's context, and its window when the agent said (null: it did not). */
export interface ContextUsage {
  used: number;
  window: number | null;
  model?: string;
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
  /** Context windows the agent has reported, by model id. */
  windows: Record<string, number>;
  /** The project these chats belong to. */
  projectId: string;
  /** A summary of the chat before, sent ahead of the first request of this one. */
  carry?: string;
  /** Ask the agent to sum the chat up, then open a new chat that starts from that summary. */
  newChatWithSummary: () => boolean;
  setMode: (mode: AgentMode) => void;
  setModel: (model: AgentModelId) => void;
  /** Put the conversation away and start an empty one. False while a request runs. */
  newChat: () => boolean;
  /** Bring back an earlier chat; the one on screen goes into the history. False while a request runs. */
  openChat: (id: string) => boolean;
  check: () => void;
  /** Start a request. Returns false when it could not be sent. */
  /** `context`: words for the agent only, put ahead of the request; the chat shows just the prompt. */
  send: (prompt: string, options?: { resume?: string; context?: string; attachments?: MessageAttachment[] }) => boolean;
  stop: (id: string) => void;
  retry: (id: string) => boolean;
  apply: (id: string, inNewVersion: boolean) => boolean;
  undo: (id: string) => void;
  canUndo: (id: string) => boolean;
  running: () => RunCard | undefined;
}

const MODEL_KEY = "cobble-agent-model";
const WINDOWS_KEY = "cobble-agent-windows";
const CHAT_KEY = (projectId: string) => `cobble-chat:${projectId}`;
const SUMMARY_REQUEST = "Sum up this conversation so a new one can carry on from it: what was asked, what was decided, what was done to the edit, and what is still to do. Plain words, at most 300 words.";
/** Runs that write the summary a new chat starts from. */
const summaryRuns = new Set<string>();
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

/** The session the chat on screen continues: its latest run that started one. One chat is one session. */
export function chatSession(cards: readonly RunCard[]): string | undefined {
  for (let index = cards.length - 1; index >= 0; index--) {
    const card = cards[index];
    if (!card.fromTerminal && card.sessionId) return card.sessionId;
  }
  return undefined;
}

/** How full the context is now: the latest report in this chat, against the window known for that model. */
export function chatContext(cards: readonly RunCard[], windows: Record<string, number>): ContextUsage | null {
  for (let index = cards.length - 1; index >= 0; index--) {
    const usage = cards[index].usage;
    if (usage) return { ...usage, window: usage.window ?? (usage.model ? windows[usage.model] ?? null : null) };
  }
  return null;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** A card as it is kept: without the timeline snapshot, and a run the page lost marked as stopped. */
function keepable(card: RunCard): RunCard {
  const { before: _before, ...rest } = card;
  if (rest.state === "starting" || rest.state === "running") {
    return { ...rest, state: "stopped", result: "The page was reloaded while this ran, so it stopped.", endedAt: rest.endedAt ?? Date.now() };
  }
  return rest;
}

function saveChats(projectId: string, cards: RunCard[], history: PastChat[]): void {
  if (!projectId) return;
  try {
    localStorage.setItem(CHAT_KEY(projectId), JSON.stringify({ cards: cards.map(keepable), history: history.map((chat) => ({ ...chat, cards: chat.cards.map(keepable) })) }));
  } catch {
    // Storage is full or off: the chat holds until the page closes.
  }
}

function loadChats(projectId: string): { cards: RunCard[]; history: PastChat[] } {
  const saved = readJson<{ cards?: RunCard[]; history?: PastChat[] }>(CHAT_KEY(projectId), {});
  return { cards: (saved.cards ?? []).map(keepable), history: saved.history ?? [] };
}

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
export function changeInWords(before: Work | undefined, after: Work | undefined, edited = false, script = false): string {
  if (!before || !after) return edited ? "Made the changes." : script ? "Changed the script." : "";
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
  if (!parts.length) return edited ? "Changed settings that move nothing on the timeline, such as volume." : script ? "Changed the script." : "Nothing on the timeline changed.";
  const text = parts.join(", ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

/** Tools that change the edit, to tell a run that only looked from one that changed something. */
const EDITS = /^(edit_|place_overlay_template$|create_code_overlay$|remove_code_overlay$|undo$|redo$|plan_(set|edit_line|insert_line|remove_line|reorder|set_layout)$)/;
/** The ones of those that change the script, not the timeline. */
const SCRIPT_EDITS = /^plan_(set|edit_line|insert_line|remove_line|reorder|set_layout)$/;

/**
 * Words the person's screen adds to every run's first message: set by a screen that has its own context, such as
 * the Script screen ("you are scripting before filming"). Returns undefined when there is nothing to add.
 */
type ContextProvider = (firstMessage: boolean, prompt: string) => string | undefined;
let contextProvider: ContextProvider | null = null;
export function setPanelContext(provider: ContextProvider | null): () => void {
  contextProvider = provider;
  return () => { if (contextProvider === provider) contextProvider = null; };
}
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

/**
 * Claude Code's words when its own permissions refuse a tool, such as "Permission to use mcp__cobble__plan_set has
 * been denied because Claude Code is running in don't ask mode." It happens when the bridge is older than the editor.
 */
export function isToolDenial(text: string | undefined): boolean {
  if (!text) return false;
  return /don['’]?t ask mode|permission to use \S+ (has been|was) denied|haven['’]?t granted it yet|requested permissions? to use|permission (was |has been )?denied/i.test(text);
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
        const tool = stepTools.get(`${id}:${event.id}`) ?? "";
        const edited = event.ok && EDITS.test(tool);
        stepTools.delete(`${id}:${event.id}`);
        const denied = !event.ok && !event.refused && isToolDenial(event.text);
        return {
          ...card,
          ...(denied ? { denied: true } : {}),
          edits: (card.edits ?? 0) + (edited ? 1 : 0),
          scriptEdits: (card.scriptEdits ?? 0) + (event.ok && SCRIPT_EDITS.test(tool) ? 1 : 0),
          steps: card.steps.map((step) => {
            if (step.id !== event.id) return step;
            if (event.refused) return { ...step, state: "refused", reason: `Not done in ${event.refused === "ask" ? "Ask" : "Plan"} mode: this would change the edit.` };
            if (denied) return { ...step, state: "not-done", reason: undefined };
            if (!event.ok) return { ...step, state: "not-done", reason: personReason(event.text) };
            return { ...step, state: "done" };
          }),
        };
      }
      case "say":
        // The agent retelling the denial in its own words is the same raw text: the one plain line stands for it.
        if (isToolDenial(event.text)) return { ...card, denied: true, said: undefined };
        return { ...card, said: plainWords(event.text) };
      case "usage":
        return { ...card, usage: { used: event.used, window: event.window, ...(event.model ? { model: event.model } : {}) } };
      case "end": {
        const after = workOn(card.versionId);
        const state = event.stopped ? "stopped" : event.ok ? "done" : "failed";
        const denied = card.denied || (!event.stopped && isToolDenial(event.text));
        const result = event.stopped ? "Stopped." : denied && isToolDenial(event.text) ? undefined : plainWords(event.text) || (event.ok ? "Finished." : "The agent stopped with an error.");
        return {
          ...card, state, result, ...(denied ? { denied: true } : {}), endedAt: Date.now(), signedOut: event.signedOut,
          steps: card.steps.map((step) => (step.state === "running" ? { ...step, state: "not-done" } : step)),
          changeWords: changeInWords(card.before, after, (card.edits ?? 0) > (card.scriptEdits ?? 0), (card.scriptEdits ?? 0) > 0),
        };
      }
    }
  });
  if (event.kind === "usage" && event.window && event.model) {
    const windows = { ...usePanel.getState().windows, [event.model]: event.window };
    usePanel.setState({ windows });
    try { localStorage.setItem(WINDOWS_KEY, JSON.stringify(windows)); } catch { /* Known again after the next run. */ }
  }
  if (event.kind === "end" && !event.ok && !event.stopped) recoverLostSession(id, event.text);
  if (event.kind === "end" && summaryRuns.delete(id) && event.ok && event.text.trim()) {
    usePanel.getState().newChat();
    usePanel.setState({ carry: event.text.trim() });
  }
  if (event.kind === "end" && event.signedOut) usePanel.setState((state) => ({ cli: state.cli ? { ...state.cli, state: "signed-out" } : state.cli }));
}

/**
 * The agent no longer has the session this chat continued (it was cleared, or made on another computer): start a new
 * one that carries the conversation so far, so a follow-up never loses what came before.
 */
function recoverLostSession(id: string, text: string): void {
  const state = usePanel.getState();
  const card = state.cards.find((item) => item.id === id);
  if (!card?.resume || !/no conversation found|session.*not found|could not resume/i.test(text)) return;
  const earlier = state.cards.filter((item) => item.id !== id && !item.fromTerminal);
  const recap = earlier.map((item) => `The person asked:\n${item.prompt}\n\nYou answered: ${item.result ?? "(no answer)"}`).join("\n\n---\n\n");
  usePanel.setState((now) => ({ cards: now.cards.filter((item) => item.id !== id) }));
  begin({ id: newId(), prompt: card.prompt, mode: card.mode, apply: card.apply, versionId: card.apply?.versionId,
    ...(recap ? { context: `This continues an earlier conversation whose session could not be reopened. Here it is:\n\n${recap}` } : {}) });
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

function begin(card: Omit<RunCard, "state" | "startedAt" | "steps" | "versionId" | "agent"> & { versionId?: string; context?: string }): boolean {
  if (usePanel.getState().running()) return false;
  // A screen with its own context (Script) says what it is, in the first message of a chat and briefly in the rest.
  if (!card.apply) {
    const screen = contextProvider?.(!card.resume, card.prompt);
    if (screen) card = { ...card, context: card.context ? `${screen}\n\n${card.context}` : screen };
  }
  const versionId = card.versionId ?? useVersions.getState().set.currentId;
  const { context, ...shown } = card;
  const full: RunCard = { ...shown, versionId, state: "starting", startedAt: Date.now(), steps: [], agent: usePanel.getState().cli?.name ?? "Agent", before: workOn(versionId) };
  const sent = sendToCompanion({
    type: "run-start", runId: full.id, prompt: context ? `${context}\n\n---\n\nNow:\n${full.prompt}` : full.prompt, mode: full.mode, model: usePanel.getState().model,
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
  windows: readJson<Record<string, number>>(WINDOWS_KEY, {}),
  projectId: "",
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
    if (cards.length) set({ cards: [], carry: undefined, history: [pastChat(cards), ...history].slice(0, HISTORY_LIMIT) });
    return true;
  },
  newChatWithSummary: () => {
    const resume = chatSession(get().cards);
    if (get().running() || !resume) return false;
    const id = newId();
    summaryRuns.add(id);
    return begin({ id, prompt: SUMMARY_REQUEST, mode: "ask", resume });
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
    // Every request in a chat continues that chat's session; New chat starts a fresh one.
    const resume = options?.resume ?? chatSession(get().cards);
    const carry = !resume ? get().carry : undefined;
    const context = [carry ? `A summary of the conversation before this one:\n\n${carry}` : "", options?.context?.trim() ?? "", styleNotesContext()].filter(Boolean).join("\n\n");
    const attachments = options?.attachments?.length ? { attachments: options.attachments } : {};
    const started = begin({ id: newId(), prompt: text, mode: get().mode, ...(resume ? { resume } : {}), ...(context ? { context } : {}), ...attachments });
    if (started && carry) set({ carry: undefined });
    return started;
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
      ...(chatSession(get().cards) ? { resume: chatSession(get().cards) } : {}),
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
  // Each project keeps its own chats, through a page reload: the chat on screen and its session come back.
  const follow = (projectId: string) => {
    if (!projectId || projectId === usePanel.getState().projectId || usePanel.getState().running()) return;
    usePanel.setState({ projectId, ...loadChats(projectId) });
  };
  follow(useProjectStore.getState().project.id);
  useProjectStore.subscribe((state) => follow(state.project.id));
  usePanel.subscribe((state, previous) => {
    if (state.projectId && state.projectId === previous.projectId && (state.cards !== previous.cards || state.history !== previous.history)) {
      saveChats(state.projectId, state.cards, state.history);
    }
  });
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
