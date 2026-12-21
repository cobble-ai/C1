import { create } from "zustand";

/**
 * Files the person adds on the Plan screen (prompt 20, part 6): references for Claude, never footage. An image is
 * kept as one small JPEG; a video as its length, a thumbnail, a few frames and a transcript, made on this device. The
 * files themselves stay in this tab's memory (for "Study as inspiration") and are let go on reload. Nothing here is
 * ever written to the project's media, the clip list, the plan's shots or the cut: this store has no path to them.
 */
export type PlanRefKind = "image" | "video";

export interface PlanRefFrame {
  time: number;
  /** base64 JPEG, no data: prefix. */
  data: string;
}

export interface PlanRef {
  /** "ref-1", "ref-2"… unique in this tab. */
  id: string;
  projectId: string;
  name: string;
  kind: PlanRefKind;
  /** A small data: URL for the card, when one could be made. */
  thumb?: string;
  /** Videos: the length in seconds. */
  seconds?: number;
  status: "reading" | "ready" | "failed";
  /** What is happening now, in plain words ("Listening"). */
  step?: string;
  /** Images: the picture itself, at most 1280 px. Videos: a few frames. */
  frames: PlanRefFrame[];
  /** Videos: what is said, with times. Empty when nothing was said. */
  transcript?: string;
  error?: string;
  /** The inspiration board item made from it with Study as inspiration. */
  studiedAs?: string;
}

/** What a sent message shows for each file: the name, the kind and the length, never the picture data. */
export interface MessageAttachment {
  id: string;
  name: string;
  kind: PlanRefKind;
  seconds?: number;
}

interface PlanRefsState {
  refs: PlanRef[];
  /** The files attached to the message being written, in the box on screen. */
  draft: string[];
  attach: (ids: readonly string[]) => void;
  detach: (id: string) => void;
  clearDraft: () => void;
  add: (ref: Omit<PlanRef, "id" | "status" | "frames"> & Partial<Pick<PlanRef, "status" | "frames">>) => PlanRef;
  update: (id: string, patch: Partial<Omit<PlanRef, "id" | "projectId">>) => void;
  remove: (id: string) => void;
}

let counter = 0;
const files = new Map<string, File>();

export const usePlanRefs = create<PlanRefsState>((set) => ({
  refs: [],
  draft: [],
  attach: (ids) => set((state) => ({ draft: [...state.draft, ...ids.filter((id) => !state.draft.includes(id))] })),
  detach: (id) => set((state) => ({ draft: state.draft.filter((item) => item !== id) })),
  clearDraft: () => set({ draft: [] }),
  add: (input) => {
    counter += 1;
    const ref: PlanRef = { status: "reading", frames: [], ...input, id: `ref-${counter}` };
    set((state) => ({ refs: [...state.refs, ref] }));
    return ref;
  },
  update: (id, patch) => set((state) => ({ refs: state.refs.map((ref) => (ref.id === id ? { ...ref, ...patch } : ref)) })),
  remove: (id) => {
    files.delete(id);
    set((state) => ({ refs: state.refs.filter((ref) => ref.id !== id), draft: state.draft.filter((item) => item !== id) }));
  },
}));

export function keepFile(id: string, file: File): void {
  files.set(id, file);
}

export function fileOf(id: string): File | undefined {
  return files.get(id);
}

export function findRef(id: string | undefined): PlanRef | undefined {
  if (!id) return undefined;
  const key = id.trim().replace(/^@/, "");
  return usePlanRefs.getState().refs.find((ref) => ref.id === key);
}

export function attachmentOf(ref: PlanRef): MessageAttachment {
  return { id: ref.id, name: ref.name, kind: ref.kind, ...(ref.seconds !== undefined ? { seconds: ref.seconds } : {}) };
}

/** For tests. */
export function resetPlanRefs(): void {
  counter = 0;
  files.clear();
  usePlanRefs.setState({ refs: [], draft: [] });
}
