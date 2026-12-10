import { create } from "zustand";
import {
  createVersionSet,
  deleteVersion,
  diffVersions,
  emptyEdits,
  exportVersionBundle,
  forkVersion,
  makeMain,
  redoVersion,
  renameVersion,
  switchVersion,
  undoVersion,
  type VersionSet,
} from "@openreel/core";

interface VersionsState {
  set: VersionSet;
  fork: (name: string) => void;
  rename: (id: string, name: string) => void;
  switchTo: (id: string) => void;
  remove: (id: string) => void;
  makeMainVersion: (id: string) => void;
  undoCurrent: () => void;
  redoCurrent: () => void;
  diffAgainstMain: (id: string) => string[];
  exportFiles: (projectName: string, ids: string[]) => { name: string; bytes: Uint8Array }[];
}

export const useVersions = create<VersionsState>((set, get) => ({
  set: createVersionSet(emptyEdits()),
  fork: (name) => set((state) => ({ set: forkVersion(state.set, name) })),
  rename: (id, name) => set((state) => ({ set: renameVersion(state.set, id, name) })),
  switchTo: (id) => set((state) => ({ set: switchVersion(state.set, id) })),
  remove: (id) => set((state) => ({ set: deleteVersion(state.set, id) })),
  makeMainVersion: (id) => set((state) => ({ set: makeMain(state.set, id) })),
  undoCurrent: () => set((state) => ({ set: undoVersion(state.set) })),
  redoCurrent: () => set((state) => ({ set: redoVersion(state.set) })),
  diffAgainstMain: (id) => {
    const versions = get().set;
    const main = versions.versions.find((version) => version.id === versions.mainId)!;
    const other = versions.versions.find((version) => version.id === id)!;
    return diffVersions(main, other).lines;
  },
  exportFiles: (projectName, ids) => exportVersionBundle(get().set, projectName, ids, (version) => new TextEncoder().encode(JSON.stringify(version.edits))),
}));
