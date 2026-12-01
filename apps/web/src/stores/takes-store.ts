import { createStore, useStore, type StoreApi } from "zustand";
import {
  chooseTake,
  emptyTakeBoard,
  moveTakeLine,
  parseTakeBoard,
  undoAgentTakeBoardChange,
  type TakeActor,
  type TakeBoard,
  type TakeBoardResult,
  type TakeLine,
} from "@openreel/core";
import { indexedDbTakesStorage, type TakesStorage } from "../services/takes/storage";

/**
 * Chosen takes and line order for each project. Deliberately apart from the project store: nothing here enters the
 * action history, so project undo and redo leave it alone. The rules (including the manual lock) are in
 * `@openreel/core` take-board.
 */
export interface TakesState {
  boards: Record<string, TakeBoard>;
  /** Projects whose latest change could not be written to disk. */
  unsaved: Record<string, boolean>;
  /** Read a project's board once. Rejects when storage cannot be read, so saved choices are never overwritten. */
  load: (projectId: string) => Promise<TakeBoard>;
  choose: (projectId: string, lines: readonly TakeLine[], takeId: string, by: TakeActor) => Promise<TakeBoardResult>;
  move: (projectId: string, lines: readonly TakeLine[], lineId: string, toIndex: number, by: TakeActor) => Promise<TakeBoardResult>;
  undoAgentChange: (projectId: string) => Promise<TakeBoardResult>;
}

export function createTakesStore(storage: TakesStorage): StoreApi<TakesState> {
  const loading = new Map<string, Promise<void>>();
  const writes = new Map<string, Promise<void>>();

  return createStore<TakesState>((set, get) => {
    const load = async (projectId: string): Promise<TakeBoard> => {
      if (!get().boards[projectId]) {
        let pending = loading.get(projectId);
        if (!pending) {
          pending = storage
            .get(projectId)
            .then((raw) => {
              set((state) => ({ boards: { ...state.boards, [projectId]: parseTakeBoard(raw) ?? emptyTakeBoard() } }));
            })
            .finally(() => loading.delete(projectId));
          loading.set(projectId, pending);
        }
        await pending;
      }
      return get().boards[projectId];
    };

    /** Writes of one project run in order, so an older board never lands after a newer one. */
    const save = (projectId: string): Promise<void> => {
      const next = (writes.get(projectId) ?? Promise.resolve()).then(async () => {
        let failed = false;
        try {
          await storage.put(projectId, get().boards[projectId]);
        } catch {
          failed = true;
        }
        set((state) => ({ unsaved: { ...state.unsaved, [projectId]: failed } }));
      });
      writes.set(projectId, next);
      return next;
    };

    const apply = async (projectId: string, change: (board: TakeBoard) => TakeBoardResult) => {
      await load(projectId);
      const board = get().boards[projectId];
      const result = change(board);
      if (result.ok && result.board !== board) {
        set((state) => ({ boards: { ...state.boards, [projectId]: result.board } }));
        await save(projectId);
      }
      return result;
    };

    return {
      boards: {},
      unsaved: {},
      load,
      choose: (projectId, lines, takeId, by) => apply(projectId, (board) => chooseTake(board, lines, takeId, by)),
      move: (projectId, lines, lineId, toIndex, by) =>
        apply(projectId, (board) => moveTakeLine(board, lines, lineId, toIndex, by)),
      undoAgentChange: (projectId) => apply(projectId, undoAgentTakeBoardChange),
    };
  });
}

let singleton: StoreApi<TakesState> | null = null;

export function getTakesStore(): StoreApi<TakesState> {
  singleton ??= createTakesStore(indexedDbTakesStorage());
  return singleton;
}

export function useTakes<T>(selector: (state: TakesState) => T): T {
  return useStore(getTakesStore(), selector);
}
