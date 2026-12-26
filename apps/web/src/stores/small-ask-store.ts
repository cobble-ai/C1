/**
 * The two small questions Cobble asks about a cut (prompt 31): a clip that is missing ("Got a screen recording of the
 * app?", Add it or Skip), and whether a correction was for this video or for always. One at a time. A question that was
 * answered or skipped is remembered on this computer and never asked again for the same video.
 */
import { create } from "zustand";
import type { TasteKey } from "../services/style/taste-lines";

export type SmallAsk = { readonly projectId: string } & (
  | { readonly kind: "footage"; readonly lineId: string; readonly what: string; readonly words?: string }
  | { readonly kind: "taste"; readonly about: TasteKey }
);
interface SmallAskState { readonly ask: SmallAsk | null; readonly set: (ask: SmallAsk | null) => void }
export const useSmallAsk = create<SmallAskState>((set) => ({ ask: null, set: (ask) => set({ ask }) }));

const DONE = "cobble-small-asks:";
const nameOf = (ask: SmallAsk) => (ask.kind === "footage" ? `footage:${ask.lineId}:${ask.what.toLowerCase()}` : `taste:${ask.about}`);
const doneFor = (projectId: string): string[] => { try { const list = JSON.parse(localStorage.getItem(DONE + projectId) ?? "[]") as unknown; return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []; } catch { return []; } };
export const wasAsked = (ask: SmallAsk): boolean => doneFor(ask.projectId).includes(nameOf(ask));
/** Shows it, unless it was asked before or another one is waiting. */
export function offerSmallAsk(ask: SmallAsk): boolean {
  const waiting = useSmallAsk.getState().ask;
  if ((waiting && waiting.projectId === ask.projectId) || wasAsked(ask)) return false;
  useSmallAsk.setState({ ask });
  return true;
}
/** Answered or skipped: it goes, and stays gone. */
export function closeSmallAsk(ask: SmallAsk): void {
  try { localStorage.setItem(DONE + ask.projectId, JSON.stringify([...doneFor(ask.projectId), nameOf(ask)].slice(-40))); } catch { /* It is gone from the screen anyway. */ }
  useSmallAsk.setState((state) => (state.ask && nameOf(state.ask) === nameOf(ask) ? { ask: null } : {}));
}
