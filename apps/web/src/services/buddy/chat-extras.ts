/** What the buddy's tools leave under a reply (prompt 26): the "Saved" lines with Undo, and the ideas it listed. */
import { create } from "zustand";

export interface SavedInChat { runId: string; lineId: string; text: string; undone?: boolean }

interface ChatExtras {
  saved: SavedInChat[];
  /** The ideas a run showed, by run. */
  ideas: Record<string, string[]>;
  addSaved: (saved: SavedInChat) => void;
  undo: (lineId: string) => void;
  showIdeas: (runId: string, ids: string[]) => void;
}

export const useBuddyChat = create<ChatExtras>()((set) => ({
  saved: [],
  ideas: {},
  addSaved: (saved) => set((state) => ({ saved: [...state.saved, saved].slice(-100) })),
  undo: (lineId) => set((state) => ({ saved: state.saved.map((item) => (item.lineId === lineId ? { ...item, undone: true } : item)) })),
  showIdeas: (runId, ids) => set((state) => ({ ideas: { ...state.ideas, [runId]: [...new Set([...(state.ideas[runId] ?? []), ...ids])] } })),
}));
