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
}

export interface LineSuggestion {
  projectId: string;
  lineId: string;
  /** The whole line as it would read. */
  text: string;
  reason?: string;
  at: number;
}

/** How long a line must have had no typing before an agent's suggestion may show under it. */
export const TYPING_QUIET_MS = 1500;

interface ScriptUi {
  choices: ScriptChoice[];
  suggestion: LineSuggestion | null;
  typing: { lineId: string; at: number } | null;
  /** Questions asked since the last lines were written, per project. */
  asked: Record<string, number>;
  addChoice: (choice: Omit<ScriptChoice, "id" | "at">) => ScriptChoice;
  answerChoice: (id: string, answer: string) => void;
  setSuggestion: (suggestion: LineSuggestion | null) => void;
  noteTyping: (lineId: string | null) => void;
  resetAsked: (projectId: string) => void;
}

let n = 0;

export const useScriptUi = create<ScriptUi>((set, get) => ({
  choices: [],
  suggestion: null,
  typing: null,
  asked: {},
  addChoice: (choice) => {
    const full: ScriptChoice = { ...choice, id: `choice-${Date.now().toString(36)}-${(++n).toString(36)}`, at: Date.now() };
    set((state) => ({
      choices: [...state.choices, full].slice(-20),
      asked: { ...state.asked, [choice.projectId]: (state.asked[choice.projectId] ?? 0) + 1 },
    }));
    return full;
  },
  answerChoice: (id, answer) => set((state) => ({ choices: state.choices.map((c) => (c.id === id ? { ...c, answered: answer } : c)) })),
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
