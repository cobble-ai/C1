import { useStyleStore, type NamedStyle } from "../../stores/style-store";
import { useTrialStore, type TrialSet } from "../../stores/trial-store";
import { useInspirationStore, type InspirationItem } from "../../stores/inspiration-store";
import type { LocalItems, SyncKind } from "./records";

/** The three stores sync reads and writes. Nothing else on this device is ever sent. */
export interface SyncedStores {
  read(): LocalItems;
  /** Put records into the stores: data, or null to remove. */
  apply(changes: Array<{ kind: SyncKind; id: string; data: Record<string, unknown> | null }>): void;
  subscribe(listener: () => void): () => void;
}

function upsert<T extends { id: string }>(list: readonly T[], id: string, data: T | null): T[] {
  if (data === null) return list.filter((item) => item.id !== id);
  const at = list.findIndex((item) => item.id === id);
  if (at === -1) return [...list, data];
  const next = list.slice();
  next[at] = data;
  return next;
}

/** An inspiration card arrives with no video: the file never leaves the device it was read on. */
const asInspiration = (data: Record<string, unknown>) => data as unknown as InspirationItem;

export const appStores: SyncedStores = {
  read: () => ({
    style: useStyleStore.getState().styles as unknown as LocalItems["style"],
    trial: useTrialStore.getState().sets as unknown as LocalItems["trial"],
    inspiration: useInspirationStore.getState().items as unknown as LocalItems["inspiration"],
  }),
  apply: (changes) => {
    const of = (kind: SyncKind) => changes.filter((change) => change.kind === kind);
    if (of("style").length) {
      useStyleStore.setState((state) => {
        let styles = state.styles;
        for (const change of of("style")) styles = upsert(styles, change.id, change.data as unknown as NamedStyle | null);
        const activeId = state.activeId && !styles.some((style) => style.id === state.activeId) ? styles[0]?.id ?? null : state.activeId;
        return { styles, activeId };
      });
    }
    if (of("trial").length) {
      useTrialStore.setState((state) => {
        let sets = state.sets;
        for (const change of of("trial")) sets = upsert(sets, change.id, change.data as unknown as TrialSet | null);
        return { sets };
      });
    }
    if (of("inspiration").length) {
      useInspirationStore.setState((state) => {
        let items = state.items;
        for (const change of of("inspiration")) items = upsert(items, change.id, change.data ? asInspiration(change.data) : null);
        return { items };
      });
    }
  },
  subscribe: (listener) => {
    const off = [
      useStyleStore.subscribe((state, prev) => state.styles !== prev.styles && listener()),
      useTrialStore.subscribe((state, prev) => state.sets !== prev.sets && listener()),
      useInspirationStore.subscribe((state, prev) => state.items !== prev.items && listener()),
    ];
    return () => off.forEach((stop) => stop());
  },
};
