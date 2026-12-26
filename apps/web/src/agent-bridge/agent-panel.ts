import { CONNECTION_LOST } from "../services/plain-errors";
import { hostedEditor } from "../services/hosted";
import { styleNotesContext } from "../services/style-notes";
import type { MessageAttachment } from "../stores/plan-refs-store";
import { create } from "zustand";
import type { AgentCliStatus, AgentMode, AgentModelId, RunEvent } from "@openreel/agent-bridge/protocol";
import { AGENT_MODELS, isAgentModel } from "@openreel/agent-bridge";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";
import { changeBetween, workOf, wordsFor, type Work } from "./agent-work";
import { getBridgeSnapshot, onCompanionControl, sendToCompanion, subscribeBridge } from "./client";
import { onBridgeGone } from "./bridge-gone";
import { checkpointOf, handEditsSince, restoreCheckpoint, saveCheckpoint } from "./checkpoints";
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
 * guidance for the agent, not news for the person, so it shows no reason (prompt 21). Nor does one with ids in it
 * ("No new clip of media 8e432e4d-… is on track cb130d2f-…", prompt 29).
 */
export function personReason(text: string | undefined): string | undefined {
  const line = text ? plainWords(text).split("\n")[0] : "";
  if (!line || /\b[a-z]+_[a-z_]+\b|\b[a-z]+[A-Z][A-Za-z]*\b/.test(line) || /\b(?:the person|their|they)\b/i.test(line)) return undefined;
  if (/\b[0-9a-f]{8}-[0-9a-f]{4}\b/i.test(line)) return undefined;
  return line;
}

/** The failed steps a person must know about: not the ones the agent got right on a later go. */
export function failedForThePerson(steps: PanelStep[]): PanelStep[] {
  return steps.filter((step, index) => step.state === "not-done" && Boolean(step.reason)
    && !steps.slice(index + 1).some((later) => later.state === "done" && later.words === step.words));
}

export interface PanelStep {
  id: string;
  /** In plain words, from wordsFor. */
  words: string;
  /** The same in the past tense, for the one-line summary of a finished reply. */
  did?: string;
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
  /** Cobble's own second look at a cut (prompt 31), not something the person said. */
  auto?: boolean;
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
  /** The text block being written right now, word by word (Claude Code's partial messages). */
  streamed?: string;
  /** The agent's own words between its steps, kept inside the collapsed part, never in the reply. */
  notes?: string[];
  /** Words for the agent only that came with this message (an answered question, say): sent again on Retry. */
  context?: string;
  /**
   * Prompt 24: the versions of this message, on the first card of each. `branches[branch]` is the one on screen (its
   * cards are the chat from here on); the others are kept as they were, with their last state as a checkpoint.
   */
  branches?: RunCard[][];
  branch?: number;
  /** Its final words. */
  result?: string;
  sessionId?: string;
  plan?: PanelPlan;
  /** The apply run started from this card's plan. */
  appliedBy?: string;
  /** The version the run worked on, and what it looked like before. */
  versionId: string;
  before?: Work;
  /** The video as it was when the run started (its own "changed at"). */
  stamp?: string;
  changeWords?: string;
  /** How many edits went through. */
  edits?: number;
  /** Nothing in the video is different from before the run, by the video itself and not by what the agent says. */
  untouched?: boolean;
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

export interface SendOptions {
  /** The session to continue; "" for a fresh one. Unset: the chat's own. */
  resume?: string;
  /** Words for the agent only, kept with the message (sent again on Retry). */
  context?: string;
  /** Words for the agent only, this time only. */
  prefix?: string;
  /** Cobble asks this by itself, after it looked at the cut again. */
  auto?: boolean;
  attachments?: MessageAttachment[];
}

interface Replacing {
  /** Where the new message goes in the chat. */
  index: number;
  /** The versions so far; the new message becomes the last. */
  branches: RunCard[][];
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
  /** A message held because the bridge is older than the editor: it goes as soon as a fresh bridge pairs. */
  waiting?: { prompt: string; options?: SendOptions; replacing?: Replacing };
  /** Restart: asked the bridge to restart; manual when it could not restart itself. */
  restart: "idle" | "asked" | "manual";
  /** A message being sent again in place (Retry, Edit, a changed answer): where it goes, and its versions so far. */
  replacing?: Replacing;
  /** Ask the bridge to restart (an editor newer than the bridge). */
  restartBridge: () => void;
  /** Run a message again in place, from its checkpoint. `keep`: keep the person's own edits made since. */
  retry: (id: string, options?: { keep?: boolean; text?: string }) => boolean;
  /** Send new words for a message, in place, from its checkpoint (Edit). */
  edit: (id: string, text: string, options?: { keep?: boolean }) => boolean;
  /** Take a message and everything after it out of the chat, back to its checkpoint, so the next send goes in its place. */
  prepareReplace: (id: string, options?: { keep?: boolean }) => boolean;
  /** Undo prepareReplace when nothing was sent. */
  cancelReplace: () => void;
  /** Show another version of a message: its replies and its state come back. */
  showVersion: (id: string, index: number) => boolean;
  /** How many edits the person made by hand since a message's checkpoint. */
  handEdits: (id: string) => number;
  /** Carry on a run that stopped early. */
  continueRun: (id: string) => boolean;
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
  send: (prompt: string, options?: SendOptions) => boolean;
  stop: (id: string) => void;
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

/**
 * The one line a finished reply folds into: what it did, from its steps ("Looked at your past videos and found
 * angles"). Empty when it did nothing but answer.
 */
export function summaryOf(steps: readonly PanelStep[]): string {
  const done = [...new Set(steps.filter((step) => step.state === "done" && step.did).map((step) => step.did!))];
  if (!done.length) return "";
  const lower = (words: string) => (/^[A-Z][a-z]/.test(words) ? words[0].toLowerCase() + words.slice(1) : words);
  const [first, ...rest] = done;
  if (!rest.length) return first;
  if (rest.length === 1) return `${first} and ${lower(rest[0])}`;
  if (rest.length === 2) return `${first}, ${lower(rest[0])} and ${lower(rest[1])}`;
  return `${first}, ${lower(rest[0])} and ${rest.length - 1} more`;
}

/** "8s", "1m 5s": the working line's timer. */
export function shortElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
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
  const { before: _before, streamed: _streamed, ...rest } = card;
  if (rest.branches) rest.branches = rest.branches.map((cards) => cards.map(keepable));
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

/**
 * A message held for a bridge restart, for this tab and project. When the bridge is restarted by hand, the editor's own
 * server restarts too and the page reloads: the person's words must still be there, and still go.
 */
const WAITING_KEY = (projectId: string) => `cobble-chat-waiting:${projectId}`;
function saveWaiting(projectId: string, waiting: PanelState["waiting"]): void {
  try {
    if (waiting) sessionStorage.setItem(WAITING_KEY(projectId), JSON.stringify(waiting));
    else sessionStorage.removeItem(WAITING_KEY(projectId));
  } catch {
    // Storage is full or off: the message holds until the page closes.
  }
}
function loadWaiting(projectId: string): PanelState["waiting"] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(WAITING_KEY(projectId)) ?? "null") as PanelState["waiting"] | null;
    return saved && typeof saved.prompt === "string" ? saved : undefined;
  } catch {
    return undefined;
  }
}

function workOn(versionId: string): Work | undefined {
  try {
    if (versionId === useVersions.getState().set.currentId) return workOf(useProjectStore.getState().project);
    return workOf(projectOfVersion(versionId));
  } catch {
    return undefined;
  }
}

const videoStamp = (): string => { const { id, modifiedAt } = useProjectStore.getState().project; return `${id}:${modifiedAt}`; };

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
  if (!parts.length) return edited ? "Changed a setting, such as colour or volume." : script ? "Changed the script." : "Nothing on the timeline changed.";
  const text = parts.join(", ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

/** Tools that change the edit, to tell a run that only looked from one that changed something. */
const EDITS = /^(edit_(?!inspiration$)|(add_texts|update_text|apply_(color|audio_effect|layout|effect|style|inspiration)|copy_clip_settings|denoise_audio|match_loudness|build_cut_(from_plan|for_line)|remove_silence|insert_clips|swap_clip_media|set_(keyframes|project)|manage_(tracks|masks)|radio_edit|fix_finding|frame_shot|import_(media|timeline)|make_clip|place_overlay_template|create_code_overlay|remove_code_overlay|undo|redo)$|plan_(set|edit_line|insert_line|remove_line|reorder|set_layout)$)/;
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
/** Resolves once the Plan screen is open and adds its context to messages, or after `ms`. */
export async function onPlanScreen(ms = 5_000): Promise<void> {
  const until = Date.now() + ms;
  while (!contextProvider && Date.now() < until) await new Promise((done) => window.setTimeout(done, 50));
}
/** Which tool each running step is, kept out of what is shown. */
const stepTools = new Map<string, string>();

/** The agent's words, without tool names, code blocks or the marks of bold and lists (the chat shows plain text). */
export function plainWords(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`?mcp__cobble__([a-z_]+)`?/g, (_, name: string) => wordsFor(name).doing.toLowerCase())
    .replace(/`([a-z]+_[a-z_]+)`/g, (whole, name: string) => (wordsFor(name).doing === "Working" ? whole : wordsFor(name).doing.toLowerCase()))
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^([ \t]*)[-*] (?=\S)/gm, "$1• ")
    .replace(/^#{1,4} (?=\S)/gm, "")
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
        if (event.tool === "propose_plan") return { ...card, steps: [...card.steps, { id: event.id, words: "Writing the plan", did: "Wrote the plan", state: "running" }] };
        const words = wordsFor(event.tool);
        return { ...card, steps: [...card.steps, { id: event.id, words: words.doing, did: words.did, state: "running" }] };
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
      case "say-delta":
        return { ...card, streamed: event.fresh ? event.text : `${card.streamed ?? ""}${event.text}` };
      case "say": {
        // The agent retelling the denial in its own words is the same raw text: the one plain line stands for it.
        if (isToolDenial(event.text)) return { ...card, denied: true, said: undefined, streamed: undefined };
        const words = plainWords(event.text);
        return { ...card, said: words, streamed: undefined, notes: words ? [...(card.notes ?? []), words] : card.notes };
      }
      case "web":
        // Only the buddy's own runs search the web (prompt 26); buddy-run.ts listens for it.
        return card;
      case "usage":
        return { ...card, usage: { used: event.used, window: event.window, ...(event.model ? { model: event.model } : {}) } };
      case "end": {
        const after = workOn(card.versionId);
        const state = event.stopped ? "stopped" : event.ok ? "done" : "failed";
        const denied = card.denied || (!event.stopped && isToolDenial(event.text));
        const result = event.stopped ? undefined : denied && isToolDenial(event.text) ? undefined : plainWords(event.text) || (event.ok ? "" : "The agent stopped with an error.");
        // The reply is the last thing it said: that one is not a note.
        const notes = (card.notes ?? []).filter((note, index, all) => !(index === all.length - 1 && result && note.trim() === result.trim()));
        return {
          ...card, state, result, notes, streamed: undefined, ...(denied ? { denied: true } : {}), endedAt: Date.now(), signedOut: event.signedOut,
          steps: card.steps.map((step) => (step.state === "running" ? { ...step, state: "not-done" } : step)),
          untouched: Boolean(card.stamp) && card.stamp === videoStamp() && changeInWords(card.before, after) === "Nothing on the timeline changed.",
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
  if (event.kind === "end" && usePanel.getState().waiting) flushWaiting();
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

/** The bridge is older than this editor (or not yet checked): a run now would find tools refused. */
export function bridgeBehind(): boolean {
  const bridge = getBridgeSnapshot();
  return bridge.status === "paired" && (bridge.outdated || !bridge.checked);
}

function begin(card: Omit<RunCard, "state" | "startedAt" | "steps" | "versionId" | "agent"> & { versionId?: string; context?: string; shownContext?: string }): boolean {
  if (usePanel.getState().running()) return false;
  // A screen with its own context (Script) says what it is, in the first message of a chat and briefly in the rest.
  if (!card.apply) {
    const screen = contextProvider?.(!card.resume, card.prompt);
    if (screen) card = { ...card, context: card.context ? `${screen}\n\n${card.context}` : screen };
  }
  const versionId = card.versionId ?? useVersions.getState().set.currentId;
  const { context, shownContext, ...shown } = card;
  const replacing = usePanel.getState().replacing;
  const full: RunCard = {
    ...shown, ...(shownContext ? { context: shownContext } : {}), versionId, state: "starting", startedAt: Date.now(), steps: [], agent: usePanel.getState().cli?.name ?? "Agent", before: workOn(versionId), stamp: videoStamp(),
    ...(replacing ? { branches: [...replacing.branches, []], branch: replacing.branches.length } : {}),
  };
  // Every message is a checkpoint of all the agent can change (prompt 24).
  try { saveCheckpoint(full.id); } catch { /* Retry then runs on the state as it is. */ }
  const codex = usePanel.getState().cli?.kind === "codex";
  const sent = sendToCompanion({
    type: "run-start", runId: full.id, prompt: context ? `${context}\n\n---\n\nNow:\n${full.prompt}` : full.prompt, mode: full.mode, model: usePanel.getState().model,
    // Each turn forks its session, so every message's session is the chat up to it (Claude Code only).
    ...(full.resume ? { resume: full.resume, ...(codex ? {} : { fork: true }) } : {}),
    ...(full.apply ? { apply: { steps: full.apply.steps, ...(full.apply.versionId ? { versionId: full.apply.versionId } : {}) } } : {}),
  });
  if (!sent) return false;
  usePanel.setState((state) => ({ cards: [...state.cards, full].slice(-30), replacing: undefined }));
  return true;
}

/** The part of a version kept in its list: its cards without the list itself. */
const asVersion = (cards: readonly RunCard[]): RunCard[] => cards.map((card, index) => (index === 0 ? { ...card, branches: undefined, branch: undefined } : card));

/** The chat so far as words, for an agent that cannot fork its session (Codex): it starts fresh from these. */
function recapOf(cards: readonly RunCard[]): string {
  return cards.filter((item) => !item.fromTerminal).map((item) => `The person asked:\n${item.prompt}\n\nYou answered: ${item.result ?? "(no answer)"}`).join("\n\n---\n\n");
}

/** Opening another video pairs again, which takes a moment. */
const PAIR_AGAIN_MS = 20_000;
let lastPaired = 0;
/** The connection is on its way: a video just opened and pairs again. A message sent now waits and goes by itself. */
export const pairingAgain = () => getBridgeSnapshot().status !== "paired" && Date.now() - lastPaired < PAIR_AGAIN_MS;

/** Send a held message once a fresh bridge is paired. */
function flushWaiting(): void {
  const { waiting } = usePanel.getState();
  if (!waiting || bridgeBehind() || getBridgeSnapshot().status !== "paired" || usePanel.getState().running()) return;
  usePanel.setState({ waiting: undefined, restart: "idle", ...(waiting.replacing ? { replacing: waiting.replacing } : {}) });
  usePanel.getState().send(waiting.prompt, waiting.options);
}

export const usePanel = create<PanelState>((set, get) => ({
  mode: "agent",
  model: rememberedModel(),
  cli: null,
  cards: [],
  history: [],
  windows: readJson<Record<string, number>>(WINDOWS_KEY, {}),
  projectId: "",
  restart: "idle",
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
    const live = get().running();
    // Cobble's own second look never makes a person wait: it stops, and what they said goes as soon as it has.
    const giveWay = Boolean(live?.auto && !options?.auto);
    if (live && !giveWay) return false;
    // An older bridge would refuse the newest tools: hold the message, say so once, and send it when it is back.
    // The same for the moment another video takes to pair again: a message sent then waits instead of going nowhere.
    if (giveWay || bridgeBehind() || pairingAgain()) {
      set((state) => ({ waiting: { prompt: text, ...(options ? { options } : {}), ...(state.replacing ? { replacing: state.replacing } : {}) }, replacing: undefined }));
      if (live) get().stop(live.id);
      return true;
    }
    // Every request in a chat continues that chat's session; New chat starts a fresh one.
    const resume = options?.resume ?? chatSession(get().cards);
    const carry = !resume ? get().carry : undefined;
    const context = [carry ? `A summary of the conversation before this one:\n\n${carry}` : "", options?.prefix?.trim() ?? "", options?.context?.trim() ?? "", styleNotesContext()].filter(Boolean).join("\n\n");
    const attachments = options?.attachments?.length ? { attachments: options.attachments } : {};
    const own = options?.context?.trim();
    const started = begin({ id: newId(), prompt: text, mode: get().mode, ...(resume ? { resume } : {}), ...(context ? { context } : {}), ...(own ? { shownContext: own } : {}), ...(options?.auto ? { auto: true } : {}), ...attachments });
    if (started && carry) set({ carry: undefined });
    return started;
  },
  restartBridge: () => {
    if (get().running()) return;
    // The downloaded bridge has nothing that would start it again, and the old file would only be old again.
    if (hostedEditor()) return set({ restart: "manual" });
    const asked = sendToCompanion({ type: "bridge-restart" });
    set({ restart: asked ? "asked" : "manual" });
    if (!asked) return;
    const before = getBridgeSnapshot();
    // A bridge from before Restart ignores it: then the person restarts it by hand.
    window.setTimeout(() => {
      const now = getBridgeSnapshot();
      if (get().restart === "asked" && now.status === "paired" && now.outdated && now.token === before.token) set({ restart: "manual" });
    }, 6_000);
    // It stopped and nothing started it again: the same.
    window.setTimeout(() => {
      if (get().restart === "asked" && getBridgeSnapshot().status !== "paired") set({ restart: "manual" });
    }, RESTART_WAIT_MS);
  },
  prepareReplace: (id, options) => {
    const { cards } = get();
    const index = cards.findIndex((card) => card.id === id);
    if (index < 0 || get().running() || cards[index].fromTerminal) return false;
    const head = cards[index];
    const branches = head.branches ? [...head.branches] : [];
    branches[head.branches ? head.branch ?? branches.length - 1 : 0] = asVersion(cards.slice(index));
    // The version being left keeps its last state, to come back to.
    try { saveCheckpoint(`end:${head.id}`); } catch { /* It comes back without its state. */ }
    if (!options?.keep) {
      const checkpoint = checkpointOf(head.id);
      if (checkpoint) restoreCheckpoint(checkpoint);
    }
    set({ cards: cards.slice(0, index), replacing: { index, branches } });
    return true;
  },
  cancelReplace: () => {
    const { replacing, cards } = get();
    if (!replacing || cards.length !== replacing.index) return;
    // Nothing was sent: the version that was on screen comes back as it was.
    const last = replacing.branches.length - 1;
    const back = replacing.branches.findIndex((version) => version.length > 0 && checkpointOf(`end:${version[0].id}`));
    const pick = back >= 0 ? back : last;
    const version = replacing.branches[pick];
    const end = version[0] ? checkpointOf(`end:${version[0].id}`) : undefined;
    if (end) restoreCheckpoint(end);
    set({ replacing: undefined, cards: version.length ? [...cards, { ...version[0], ...(replacing.branches.length > 1 ? { branches: replacing.branches, branch: pick } : {}) }, ...version.slice(1)] : cards });
  },
  retry: (id, options) => {
    const card = get().cards.find((item) => item.id === id);
    if (!card || card.fromTerminal || card.apply || get().running()) return false;
    const index = get().cards.indexOf(card);
    const kept = get().cards.slice(0, index);
    if (!get().prepareReplace(id, options)) return false;
    const codex = get().cli?.kind === "codex";
    const recap = codex ? recapOf(kept) : "";
    // The agent forgets with the chat: it carries on from the session of the message before (Claude Code forks it),
    // or, for Codex, from a fresh session told only the turns that are kept. "" means a fresh session.
    const sent = get().send(options?.text ?? card.prompt, {
      resume: codex ? "" : chatSession(kept) ?? "",
      ...(card.context ? { context: card.context } : {}),
      ...(recap ? { prefix: `This continues an earlier conversation. Here it is:\n\n${recap}` } : {}),
      ...(card.attachments ? { attachments: card.attachments } : {}),
    });
    if (!sent && !get().waiting) get().cancelReplace();
    return sent;
  },
  edit: (id, text, options) => (text.trim() ? get().retry(id, { ...options, text }) : false),
  showVersion: (id, index) => {
    const { cards } = get();
    const at = cards.findIndex((card) => card.id === id);
    const head = cards[at];
    if (at < 0 || !head.branches || get().running() || index === head.branch || !head.branches[index]?.length) return false;
    const branches = [...head.branches];
    branches[head.branch ?? branches.length - 1] = asVersion(cards.slice(at));
    try { saveCheckpoint(`end:${head.id}`); } catch { /* It comes back without its state. */ }
    const target = branches[index];
    const end = checkpointOf(`end:${target[0].id}`);
    if (end) restoreCheckpoint(end);
    set({ cards: [...cards.slice(0, at), { ...target[0], branches, branch: index }, ...target.slice(1)] });
    return true;
  },
  handEdits: (id) => {
    const checkpoint = checkpointOf(id);
    return checkpoint ? handEditsSince(checkpoint) : 0;
  },
  continueRun: (id) => {
    const card = get().cards.find((item) => item.id === id);
    if (!card || get().running()) return false;
    return get().send("Carry on from where you stopped.", card.sessionId ? { resume: card.sessionId } : undefined);
  },
  stop: (id) => {
    // With the connection gone nothing would answer: the request has ended with it, so the card ends here.
    if (!sendToCompanion({ type: "run-stop", runId: id })) onRunEvent(id, { kind: "end", ok: false, stopped: true, exitCode: null, text: "" });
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

/** How long a restarted bridge gets to pair again before the steps to do it by hand are shown. */
const RESTART_WAIT_MS = 20_000;

/** The bridge stops its runs when the editor's connection drops, so a request that was going has ended. */
function endLostRuns(): void {
  for (const card of usePanel.getState().cards) {
    if (card.state === "starting" || card.state === "running") onRunEvent(card.id, { kind: "end", ok: false, exitCode: null, text: CONNECTION_LOST });
  }
}

/** Listen to the companion. Safe to call more than once. */
export function installAgentPanel(): void {
  if (installed) return;
  installed = true;
  // Each project keeps its own chats, through a page reload: the chat on screen and its session come back.
  const follow = (projectId: string) => {
    if (!projectId || projectId === usePanel.getState().projectId || usePanel.getState().running()) return;
    usePanel.setState({ projectId, ...loadChats(projectId), waiting: loadWaiting(projectId), restart: "idle" });
    // Held before a reload, and the fresh bridge may have paired before this chat was open.
    flushWaiting();
  };
  follow(useProjectStore.getState().project.id);
  useProjectStore.subscribe((state) => follow(state.project.id));
  usePanel.subscribe((state, previous) => {
    if (state.projectId && state.projectId === previous.projectId && (state.cards !== previous.cards || state.history !== previous.history)) {
      saveChats(state.projectId, state.cards, state.history);
    }
    if (state.projectId && state.projectId === previous.projectId && state.waiting !== previous.waiting) saveWaiting(state.projectId, state.waiting);
  });
  // The companion forgets the mode when the editor goes away; say it again, and ask which agent is there.
  const greet = () => {
    sendToCompanion({ type: "mode", mode: usePanel.getState().mode });
    usePanel.getState().check();
  };
  // The editor pairs as soon as the app opens, often on the projects page, before this panel exists. Then the
  // "paired" message below has already gone by, and without this the panel never learns an agent is there.
  if (getBridgeSnapshot().status === "paired") { lastPaired = Date.now(); greet(); }
  // A held message goes once a fresh bridge pairs (after Restart).
  let pairedNow = getBridgeSnapshot().status === "paired";
  onBridgeGone(endLostRuns);
  subscribeBridge(() => {
    const paired = getBridgeSnapshot().status === "paired";
    if (paired || pairedNow) lastPaired = Date.now();
    pairedNow = paired;
    if (usePanel.getState().waiting) flushWaiting();
  });
  onCompanionControl((message) => {
    if (message.type === "paired") {
      greet();
      // A run that was going when the editor lost the companion has ended with it.
      endLostRuns();
      return;
    }
    if (message.type === "agent-cli") usePanel.setState({ cli: message as unknown as AgentCliStatus });
    if (message.type === "plan") onPlan(message);
    if (message.type === "run" && typeof message.runId === "string" && message.event && typeof message.event === "object") {
      onRunEvent(message.runId, message.event as RunEvent);
    }
  });
}
