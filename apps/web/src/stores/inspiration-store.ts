import { create } from "zustand";
import { persist } from "zustand/middleware";
import { checkCardEdit, type CardKey, type InspirationCard } from "../services/inspiration/inspiration";

/**
 * The inspiration board. A video is read on this device and only its card is kept: the file itself is never
 * copied, uploaded or stored. A link is kept as text only and is never opened or downloaded by Cobble.
 */
export interface InspirationItem {
  id: string;
  kind: "video" | "link";
  /** The file name, or the link's title or address. */
  name: string;
  url?: string;
  note: string;
  addedAt: number;
  status: "reading" | "ready" | "failed";
  /** What went wrong, or what could not be read, in plain words. */
  notes: string[];
  card?: InspirationCard;
  /** Fields the person changed by hand; a new reading does not overwrite them. */
  edited: CardKey[];
}

interface InspirationState {
  items: InspirationItem[];
  addVideo: (name: string) => InspirationItem;
  addLink: (url: string, note?: string) => { error: string } | { item: InspirationItem };
  setReading: (id: string, card: InspirationCard, notes: string[]) => void;
  setFailed: (id: string, problem: string) => void;
  editCard: (id: string, fields: Record<string, unknown>) => { error: string } | { item: InspirationItem };
  setNote: (id: string, note: string) => void;
  remove: (id: string) => void;
}

const LIMIT = 200;
const newId = () => `insp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** A link worth keeping: http or https only, and nothing that carries a login. */
export function checkLink(raw: string): { url: string } | { error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: "That is not a link. Paste the whole address, starting with https://." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { error: "Only web links (https://) can be kept." };
  if (url.username || url.password) return { error: "That link has a login in it. Paste it without one." };
  return { url: url.toString() };
}

export const useInspirationStore = create<InspirationState>()(
  persist(
    (set, get) => ({
      items: [],
      addVideo: (name) => {
        const item: InspirationItem = { id: newId(), kind: "video", name: name.slice(0, 120), note: "", addedAt: Date.now(), status: "reading", notes: [], edited: [] };
        set((state) => ({ items: [...state.items, item].slice(-LIMIT) }));
        return item;
      },
      addLink: (raw, note = "") => {
        const checked = checkLink(raw);
        if ("error" in checked) return checked;
        const item: InspirationItem = {
          id: newId(),
          kind: "link",
          name: checked.url.slice(0, 120),
          url: checked.url,
          note: note.trim().slice(0, 500),
          addedAt: Date.now(),
          status: "ready",
          notes: [],
          edited: [],
        };
        set((state) => ({ items: [...state.items, item].slice(-LIMIT) }));
        return { item };
      },
      setReading: (id, card, notes) =>
        set((state) => ({
          items: state.items.map((item) => {
            if (item.id !== id) return item;
            const kept = Object.fromEntries(item.edited.map((key) => [key, item.card?.[key]]));
            return { ...item, status: "ready", notes, card: { ...card, ...kept } };
          }),
        })),
      setFailed: (id, problem) => set((state) => ({ items: state.items.map((item) => (item.id === id ? { ...item, status: "failed", notes: [problem] } : item)) })),
      editCard: (id, fields) => {
        const item = get().items.find((entry) => entry.id === id);
        if (!item) return { error: "That reference is not on the board." };
        if (!item.card) return { error: item.kind === "link" ? "A link has no card: Cobble does not open links. Add the video file to get one." : "This video has not been read yet." };
        const card = { ...item.card } as Record<string, unknown>;
        const edited = new Set(item.edited);
        for (const [key, value] of Object.entries(fields)) {
          const checked = checkCardEdit(key, value);
          if ("error" in checked) return checked;
          card[key] = checked.value;
          edited.add(key as CardKey);
        }
        const updated: InspirationItem = { ...item, card: card as unknown as InspirationCard, edited: [...edited] };
        set((state) => ({ items: state.items.map((entry) => (entry.id === id ? updated : entry)) }));
        return { item: updated };
      },
      setNote: (id, note) => set((state) => ({ items: state.items.map((item) => (item.id === id ? { ...item, note: note.slice(0, 500) } : item)) })),
      remove: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
    }),
    {
      name: "cobble-inspiration",
      version: 1,
      // A reading that was under way when the page closed will not finish.
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        state.items = state.items.map((item) => (item.status === "reading" ? { ...item, status: "failed", notes: ["Reading stopped when the page closed. Add the video again."] } : item));
      },
    },
  ),
);

export function findInspiration(items: readonly InspirationItem[], idOrName: string | undefined): InspirationItem | undefined {
  if (!idOrName) return undefined;
  const wanted = idOrName.trim().toLowerCase();
  return items.find((item) => item.id === idOrName) ?? items.find((item) => item.name.toLowerCase() === wanted);
}
