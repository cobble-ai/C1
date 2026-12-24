/** Claude's own made clips before they are on the timeline (prompt 27): each shows as a 1-second preview in the chat first. */
import { create } from "zustand";
import type { CodeOverlay } from "@openreel/core";

export interface MadePreview {
  id: string;
  projectId: string;
  /** The reply it shows under; absent for a terminal agent's. */
  runId?: string;
  /** The clip as it would be added. */
  overlay: CodeOverlay;
  state: "shown" | "added" | "left-out";
}

interface Previews {
  previews: MadePreview[];
  show: (preview: MadePreview) => void;
  mark: (id: string, state: MadePreview["state"]) => void;
}

export const useMadePreviews = create<Previews>()((set) => ({
  previews: [],
  show: (preview) => set((state) => ({ previews: [...state.previews, preview].slice(-20) })),
  mark: (id, next) => set((state) => ({ previews: state.previews.map((item) => (item.id === id ? { ...item, state: next } : item)) })),
}));
