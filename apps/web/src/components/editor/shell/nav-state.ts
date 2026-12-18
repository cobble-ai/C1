import { create } from "zustand";

/** The projects sidebar at the left of the editor. Folded by default; the title bar's sidebar icon opens it. */
interface NavState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

const KEY = "cobble-projects-nav";

function remembered(): boolean {
  try {
    return localStorage.getItem(KEY) === "open";
  } catch {
    return false;
  }
}

export const useNavState = create<NavState>((set, get) => ({
  open: remembered(),
  setOpen: (open) => {
    try { localStorage.setItem(KEY, open ? "open" : "closed"); } catch { /* Holds until the page closes. */ }
    set({ open });
  },
  toggle: () => get().setOpen(!get().open),
}));

export const useNavOpen = () => useNavState((state) => state.open);

if (typeof window !== "undefined") window.addEventListener("cobble:toggle-nav", () => useNavState.getState().toggle());
