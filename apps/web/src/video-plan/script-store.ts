/**
 * What the Script screen shows that is not the plan itself: the questions the agent put in the chat, the one
 * inline suggestion, and which line the person is typing in. None of it is saved with the project.
 */
import { create } from "zustand";

export interface ScriptChoice {
  id: string;
  projectId: string;
  question: string;
  options: string[];
  at: number;
  /** What the person tapped or typed; absent while open. */
  answered?: string;
  /** The run that asked: the choice shows inside that reply. */
  runId?: string;
  /** The message that carried the answer: changing the answer edits it (prompt 24). */
  answerRun?: string;
  /** A newer choice took its place before it was answered: it is no longer shown. */
  replaced?: boolean;
}

/** What chat cards and questions have in common for prompt 24's answered blocks. */
export interface Answerable {
  id: string;
  runId?: string;
  answerRun?: string;
}

export interface LineSuggestion {
  projectId: string;
  lineId: string;
  /** The whole line as it would read. */
  text: string;
  reason?: string;
  at: number;
}

/**
 * A tiny question about the person (prompt 17): a few words, 2 or 3 short answers, Type it and Skip. One at a time.
 * Pinned above the chat's input box in Chat view, a margin comment next to its line in Doc view.
 */
export interface TinyQuestion {
  id: string;
  projectId: string;
  question: string;
  options: string[];
  lineId?: string;
  /** The gap in that line the answer fills. */
  gapId?: string;
  at: number;
  /** What the person tapped or typed; "" when they skipped; absent while open. */
  answered?: string;
  /** Opened by the person from a gap chip, not asked by the agent (it does not count as one of its questions). */
  local?: boolean;
  runId?: string;
  answerRun?: string;
}

/** The question to show now. One about a gap that is no longer in the script (the line was rewritten) is over. */
export function openQuestion(question: TinyQuestion | null, projectId: string, lines: ReadonlyArray<{ id: string; gaps?: ReadonlyArray<{ id: string }> }> | undefined): TinyQuestion | null {
  if (!question || question.projectId !== projectId || question.answered !== undefined) return null;
  if (question.gapId && lines?.length && !lines.some((line) => line.gaps?.some((gap) => gap.id === question.gapId))) return null;
  return question;
}

/** One angle card (prompt 18): a way into the story. */
export interface AngleCard {
  title: string;
  why: string;
}

export type FormatSource = "past-video" | "inspiration" | "common";

/** One format card: the format, an example hook in the person's words, a length, and where the idea comes from. */
export interface FormatCard {
  format: string;
  hook: string;
  length: string;
  why?: string;
  source: FormatSource;
  /** The past video's or inspiration item's name, checked against theirs. */
  sourceName?: string;
  /** The format of their last 3 videos. */
  usual?: boolean;
  /** The format of their last video (prompt 21: the second video starts from what the first one was). */
  last?: boolean;
  /** When the source is a reel studied from Instagram: who made it and its real numbers, for "like @name's reel (1.2M views)". */
  reel?: FormatReel;
}

export interface FormatReel {
  code: string;
  handle: string;
  views: number | null;
  likes: number | null;
  thumb: string;
  /** The person's own reel (their profile in Your Instagram). */
  mine?: boolean;
  /** Their most-viewed reel among those Cobble loaded. */
  best?: boolean;
}

/** Angle or format cards the agent offered, in the chat thread. */
export type BriefOffer = {
  id: string;
  projectId: string;
  at: number;
  /** The card picked (its index), "mix" or "else", or "replaced" by newer cards before any pick; absent while open. */
  picked?: number | "mix" | "else" | "typed" | "replaced";
  runId?: string;
  answerRun?: string;
} & ({ kind: "angles"; cards: AngleCard[] } | { kind: "formats"; cards: FormatCard[] });

/** "Rewrite the script for the new format?" after the angle or format changed under a draft. */
export interface RewriteAsk {
  projectId: string;
  field: "angle" | "format";
  text: string;
}

/** How long a line must have had no typing before an agent's suggestion may show under it. */
export const TYPING_QUIET_MS = 1500;

interface ScriptUi {
  choices: ScriptChoice[];
  /** The one tiny question on screen, or the last one answered. */
  question: TinyQuestion | null;
  /** Tiny questions answered, for their answered blocks in the chat. */
  pastQuestions: TinyQuestion[];
  /** Note which message carried the answers given since the last one. */
  noteAnswers: (projectId: string, runId: string) => void;
  suggestion: LineSuggestion | null;
  typing: { lineId: string; at: number } | null;
  /** Questions asked since the last lines were written, per project. */
  asked: Record<string, number>;
  offers: BriefOffer[];
  /** The person said "just write it": Claude fills the missing brief lines with its own picks. Per project. */
  justWrite: Record<string, boolean>;
  rewriteAsk: RewriteAsk | null;
  addOffer: (offer: Omit<BriefOffer, "id" | "at">) => BriefOffer;
  pickOffer: (id: string, picked: NonNullable<BriefOffer["picked"]>) => void;
  reopenOffer: (projectId: string, kind: BriefOffer["kind"]) => BriefOffer | undefined;
  setJustWrite: (projectId: string, on: boolean) => void;
  setRewriteAsk: (ask: RewriteAsk | null) => void;
  addChoice: (choice: Omit<ScriptChoice, "id" | "at">) => ScriptChoice;
  answerChoice: (id: string, answer: string) => void;
  askQuestion: (question: Omit<TinyQuestion, "id" | "at">) => TinyQuestion;
  answerQuestion: (id: string, answer: string) => void;
  setSuggestion: (suggestion: LineSuggestion | null) => void;
  noteTyping: (lineId: string | null) => void;
  resetAsked: (projectId: string) => void;
}

let n = 0;

export const useScriptUi = create<ScriptUi>((set, get) => ({
  choices: [],
  question: null,
  pastQuestions: [],
  noteAnswers: (projectId, runId) => set((state) => ({
    choices: state.choices.map((c) => (c.projectId === projectId && c.answered !== undefined && !c.answerRun ? { ...c, answerRun: runId } : c)),
    offers: state.offers.map((o) => (o.projectId === projectId && o.picked !== undefined && o.picked !== "replaced" && !o.answerRun ? { ...o, answerRun: runId } : o)),
    pastQuestions: state.pastQuestions.map((q) => (q.projectId === projectId && !q.answerRun ? { ...q, answerRun: runId } : q)),
  })),
  suggestion: null,
  typing: null,
  asked: {},
  offers: [],
  justWrite: {},
  rewriteAsk: null,
  addOffer: (offer) => {
    const full = { ...offer, id: `offer-${Date.now().toString(36)}-${(++n).toString(36)}`, at: Date.now() } as BriefOffer;
    // A new offer of the same kind replaces an open one: only the newest cards can be picked.
    set((state) => ({ offers: [...state.offers.map((o) => (o.projectId === offer.projectId && o.kind === offer.kind && o.picked === undefined ? { ...o, picked: "replaced" as const } : o)), full].slice(-20) }));
    return full;
  },
  pickOffer: (id, picked) => set((state) => ({ offers: state.offers.map((o) => (o.id === id ? { ...o, picked } : o)) })),
  reopenOffer: (projectId, kind) => {
    const last = [...get().offers].reverse().find((o) => o.projectId === projectId && o.kind === kind);
    if (!last) return undefined;
    const open = { ...last, picked: undefined };
    set((state) => ({ offers: state.offers.map((o) => (o.id === last.id ? open : o)) }));
    return open;
  },
  setJustWrite: (projectId, on) => set((state) => ({ justWrite: { ...state.justWrite, [projectId]: on } })),
  setRewriteAsk: (rewriteAsk) => set({ rewriteAsk }),
  addChoice: (choice) => {
    const full: ScriptChoice = { ...choice, id: `choice-${Date.now().toString(36)}-${(++n).toString(36)}`, at: Date.now() };
    // Only the newest choice is live: an older one never answered gives way to it (prompt 24).
    set((state) => ({
      choices: [...state.choices.map((c) => (c.projectId === choice.projectId && c.answered === undefined ? { ...c, replaced: true } : c)), full].slice(-20),
      asked: { ...state.asked, [choice.projectId]: (state.asked[choice.projectId] ?? 0) + 1 },
    }));
    return full;
  },
  answerChoice: (id, answer) => set((state) => ({ choices: state.choices.map((c) => (c.id === id ? { ...c, answered: answer } : c)) })),
  askQuestion: (question) => {
    const full: TinyQuestion = { ...question, id: `tiny-${Date.now().toString(36)}-${(++n).toString(36)}`, at: Date.now() };
    set((state) => ({ question: full, asked: { ...state.asked, [question.projectId]: (state.asked[question.projectId] ?? 0) + 1 } }));
    return full;
  },
  answerQuestion: (id, answer) => set((state) => (state.question?.id === id
    ? { question: { ...state.question, answered: answer }, pastQuestions: [...state.pastQuestions.filter((q) => q.id !== id), { ...state.question, answered: answer, answerRun: undefined }].slice(-20) }
    : {})),
  setSuggestion: (suggestion) => set({ suggestion }),
  noteTyping: (lineId) => set({ typing: lineId ? { lineId, at: Date.now() } : null }),
  resetAsked: (projectId) => {
    if (get().asked[projectId]) set((state) => ({ asked: { ...state.asked, [projectId]: 0 } }));
  },
}));

/** True while the person is typing in this line (or stopped typing less than the quiet time ago). */
export function isTypingIn(lineId: string, now = Date.now()): boolean {
  const typing = useScriptUi.getState().typing;
  return Boolean(typing && typing.lineId === lineId && now - typing.at < TYPING_QUIET_MS);
}

/** Rows that hold words not yet in the plan register a way to put them there; undo and leaving the screen use it. */
const flushers = new Set<() => Promise<void>>();
export function registerFlusher(flush: () => Promise<void>): () => void {
  flushers.add(flush);
  return () => { flushers.delete(flush); };
}
export async function flushAll(): Promise<void> {
  for (const flush of [...flushers]) await flush();
}
