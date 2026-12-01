import { createStore, get, set } from "idb-keyval";

/**
 * Take choices and line order, kept per project in IndexedDB (`cobble-takes`), outside the project document so that
 * no project undo, version restore or autosave replay can change them.
 */
export interface TakesStorage {
  /** The stored value, `undefined` when there is none. Rejects when storage cannot be read. */
  get(projectId: string): Promise<unknown>;
  put(projectId: string, board: unknown): Promise<void>;
}

export function indexedDbTakesStorage(): TakesStorage {
  // Without IndexedDB the choices last for the session.
  if (typeof indexedDB === "undefined") return memoryTakesStorage();
  let store: ReturnType<typeof createStore> | undefined;
  const open = () => (store ??= createStore("cobble-takes", "boards"));
  return {
    get: (projectId) => get(projectId, open()),
    put: (projectId, board) => set(projectId, board, open()),
  };
}

export function memoryTakesStorage(values = new Map<string, string>()): TakesStorage {
  return {
    get: async (projectId) => {
      const value = values.get(projectId);
      return value === undefined ? undefined : JSON.parse(value);
    },
    put: async (projectId, board) => {
      values.set(projectId, JSON.stringify(board));
    },
  };
}
