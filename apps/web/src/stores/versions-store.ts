import { create } from "zustand";
import {
  createVersionSet,
  currentVersion,
  deleteVersion,
  diffVersions,
  editVersion,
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
  setOpening: (versionId: string, opening: string) => void;
  undoCurrent: () => void;
  redoCurrent: () => void;
  diffAgainstMain: (id: string) => string[];
  exportFiles: (projectName: string, ids: string[]) => { name: string; bytes: Uint8Array }[];
}

export const useVersions = create<VersionsState>((set) => ({
  set: createVersionSet(emptyEdits()),
  fork: (name) => set((state) => ({ set: forkVersion(state.set, name) })),
  rename: (id, name) => set((state) => ({ set: renameVersion(state.set, id, name) })),
  switchTo: (id) => set((state) => ({ set: switchVersion(state.set, id) })),
  remove: (id) => set((state) => ({ set: deleteVersion(state.set, id) })),
  makeMainVersion: (id) => set((state) => ({ set: makeMain(state.set, id) })),
  setOpening: (versionId, opening) => set((state) => ({ set: editVersion(state.set, versionId, (edits) => ({ ...edits, opening })) })),
  undoCurrent: () => set((state) => ({ set: undoVersion(state.set) })),
  redoCurrent: () => set((state) => ({ set: redoVersion(state.set) })),
  diffAgainstMain: (id) => {
    const versions = useVersions.getState().set;
    const main = versions.versions.find((version) => version.id === versions.mainId)!;
    const other = versions.versions.find((version) => version.id === id)!;
    return diffVersions(main, other).lines;
  },
  exportFiles: (projectName, ids) => exportVersionBundle(useVersions.getState().set, projectName, ids, (version) => new TextEncoder().encode(JSON.stringify(version.edits))),
}));

export function versionGuard(versionId: string | undefined): string | null {
  const current = currentVersion(useVersions.getState().set).id;
  if (versionId && versionId !== current) return `Not done. Version ${versionId} is not in front. Switch to it before editing.`;
  return null;
}
