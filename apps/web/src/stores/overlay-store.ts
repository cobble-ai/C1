import { create } from "zustand";
import { overlayExamples, type CodeOverlay } from "@openreel/core";

interface OverlayState {
  items: CodeOverlay[];
  add: (overlay: CodeOverlay) => void;
  update: (id: string, patch: Partial<CodeOverlay>) => void;
  remove: (id: string) => void;
}

let next = 1;

export const useOverlays = create<OverlayState>((set) => ({
  items: [],
  add: (overlay) => set((state) => ({ items: [...state.items, overlay] })),
  update: (id, patch) => set((state) => ({ items: state.items.map((item) => item.id === id ? { ...item, ...patch } : item) })),
  remove: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
}));

export function overlayFromExample(name: string, start: number, duration: number): CodeOverlay {
  const code = overlayExamples[name];
  if (!code) throw new Error(`No example named ${name}.`);
  return { id: `overlay-${next++}`, start, duration, code, x: 48, y: 48, width: 640, height: 360 };
}
