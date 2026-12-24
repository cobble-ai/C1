/**
 * Which messages in a chat are the person's own words (prompt 26). A tapped card ("Angle 2: …") or "Plan this idea: …"
 * is also a message, but Claude wrote it, so nothing may be remembered from it. The box they type in notes each message
 * as a hash; the words themselves stay where they are, in the chat.
 */
import { usePanel, type RunCard } from "../../agent-bridge/agent-panel";
import { useScriptUi } from "../../video-plan/script-store";
import { fold, hashWord } from "./words";

const KEY = "cobble-their-words";
const LIMIT = 600;

const read = (): number[] => {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter((n): n is number => typeof n === "number") : [];
  } catch { return []; }
};

/** Typed (or spoken) in a box: call it when the message is sent. */
export function noteTheirWords(message: string): void {
  if (!message.trim()) return;
  try { localStorage.setItem(KEY, JSON.stringify([...read(), hashWord(fold(message))].slice(-LIMIT))); } catch { /* then nothing is remembered from it */ }
}
export function forgetTheirWords(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
}

export interface TheirMessage {
  text: string;
  /** The tiny question it answers. */
  question?: string;
}

/** What they said in this chat, oldest first. */
export function theirMessages(projectId: string, cards: readonly RunCard[] = usePanel.getState().cards): TheirMessage[] {
  const typed = new Set(read());
  const answers = useScriptUi.getState().pastQuestions.filter((q) => q.projectId === projectId && q.answered);
  const out: TheirMessage[] = [];
  for (const card of cards) {
    if (card.fromTerminal || card.apply) continue;
    const answered = answers.find((q) => q.answered === card.prompt);
    if (answered) out.push({ text: card.prompt, question: answered.question });
    else if (typed.has(hashWord(fold(card.prompt)))) out.push({ text: card.prompt });
  }
  return out;
}
