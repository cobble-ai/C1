import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  buildMatrix,
  checkResult,
  judge,
  type TrialCell,
  type TrialFactor,
  type TrialResult,
  type VariableVerdict,
} from "../services/trial-reels/trial";

/** One trial set: the matrix, the version made for each cell, and the results typed or pasted in after posting. */
export interface TrialSet {
  id: string;
  projectId: string;
  name: string;
  factors: TrialFactor[];
  cells: Array<TrialCell & { versionId: string }>;
  /** Keyed by cell index. */
  results: Record<number, TrialResult>;
  createdAt: number;
  /** When its winners went into the style. */
  savedAt?: number;
  /** File names from the last export, by cell index. */
  files?: Record<number, string>;
}

interface TrialState {
  sets: TrialSet[];
  /** Make the set's record. The versions are made by the caller (they need the editor). */
  add: (input: { projectId: string; name: string; factors: TrialFactor[]; versionIds: string[] }) => TrialSet;
  setResult: (setId: string, index: number, result: TrialResult) => { error: string } | { set: TrialSet };
  clearResult: (setId: string, index: number) => void;
  markSaved: (setId: string) => void;
  setFiles: (setId: string, files: Record<number, string>) => void;
  remove: (setId: string) => void;
}

const LIMIT = 60;

export const useTrialStore = create<TrialState>()(
  persist(
    (set, get) => ({
      sets: [],
      add: ({ projectId, name, factors, versionIds }) => {
        const cells = buildMatrix(factors);
        if (cells.length !== versionIds.length) throw new Error("Each version in the set needs its own id.");
        const trial: TrialSet = {
          id: `trial-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          projectId,
          name: name.trim().slice(0, 60) || "Trial",
          factors,
          cells: cells.map((cell, i) => ({ ...cell, versionId: versionIds[i] })),
          results: {},
          createdAt: Date.now(),
        };
        set((state) => ({ sets: [...state.sets, trial].slice(-LIMIT) }));
        return trial;
      },
      setResult: (setId, index, result) => {
        const trial = get().sets.find((item) => item.id === setId);
        if (!trial) return { error: "That trial set is not saved." };
        if (!trial.cells.some((cell) => cell.index === index)) return { error: `There is no version ${index} in ${trial.name}.` };
        const problem = checkResult(result);
        if (problem) return { error: problem };
        const updated = { ...trial, results: { ...trial.results, [index]: result } };
        set((state) => ({ sets: state.sets.map((item) => (item.id === setId ? updated : item)) }));
        return { set: updated };
      },
      clearResult: (setId, index) =>
        set((state) => ({
          sets: state.sets.map((item) => {
            if (item.id !== setId) return item;
            const results = { ...item.results };
            delete results[index];
            return { ...item, results };
          }),
        })),
      markSaved: (setId) => set((state) => ({ sets: state.sets.map((item) => (item.id === setId ? { ...item, savedAt: Date.now() } : item)) })),
      setFiles: (setId, files) => set((state) => ({ sets: state.sets.map((item) => (item.id === setId ? { ...item, files } : item)) })),
      remove: (setId) => set((state) => ({ sets: state.sets.filter((item) => item.id !== setId) })),
    }),
    { name: "cobble-trials", version: 1 },
  ),
);

export function verdictsOf(trial: TrialSet): VariableVerdict[] {
  return judge(trial.factors, trial.cells, trial.results);
}

export function findTrial(sets: readonly TrialSet[], idOrName: string | undefined, projectId: string): TrialSet | undefined {
  const mine = sets.filter((item) => item.projectId === projectId);
  if (!idOrName) return mine[mine.length - 1];
  const wanted = idOrName.trim().toLowerCase();
  return mine.find((item) => item.id === idOrName) ?? mine.find((item) => item.name.toLowerCase() === wanted);
}
