/**
 * How the Script screen is laid out (prompt 17), remembered on this device for the person: Chat or Doc view, the
 * script dock's width, the sidebar. Nobody arranges panels by hand: these three are the only layout there is.
 *
 *   view     chat (the default for a new person) or doc (the script as a page, the chat folded away)
 *   dock     auto until the person picks: hidden while there is no line, then it slides in at "side"
 *            closed (a small "Script · 5" button stays in the header) or side (about 45% of the width)
 *   sidebar  auto (collapsed: the work comes first; the header's panel button opens it), or what the person last chose
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ScriptView = "chat" | "doc";
export type DockWidth = "auto" | "closed" | "side";
export type SidebarChoice = "auto" | "open" | "closed";
export type DockTab = "script" | "shots" | "inspiration" | "canvas" | "video";

export const PHONE_MAX_WIDTH = 720;

export interface ScriptLayout {
  view: ScriptView;
  dock: DockWidth;
  sidebar: SidebarChoice;
  tab: DockTab;
  /** The canvas shown when tab is "canvas" (prompt 22). */
  canvasId?: string;
}

export const DEFAULT_LAYOUT: ScriptLayout = { view: "chat", dock: "auto", sidebar: "auto", tab: "script" };

/** The dock as shown: hidden with no line; "auto" opens at side once a line exists; Doc view is the dock at full width. */
export function dockShown(layout: Pick<ScriptLayout, "view" | "dock">, lines: number): "hidden" | "closed" | "side" | "full" {
  if (lines === 0) return "hidden";
  if (layout.view === "doc") return "full";
  return layout.dock === "closed" ? "closed" : "side";
}

/** Collapsed until the person opens it, at every width; then what they last chose. */
export function sidebarOpen(choice: SidebarChoice, _width?: number): boolean {
  return choice === "open";
}

/** ⌘\ and the header toggle: Chat ↔ Doc. Leaving Doc view puts the dock back at its side width. */
export function toggleView(layout: ScriptLayout): ScriptLayout {
  return layout.view === "chat" ? { ...layout, view: "doc" } : { ...layout, view: "chat", dock: layout.dock === "closed" ? "side" : layout.dock };
}

/** The dock's expand button: side → full (Doc view); closed → side. Collapse: full → side (Chat view); side → closed. */
export function expandDock(layout: ScriptLayout): ScriptLayout {
  if (layout.view === "doc") return layout;
  return layout.dock === "closed" ? { ...layout, dock: "side" } : { ...layout, view: "doc" };
}
export function collapseDock(layout: ScriptLayout): ScriptLayout {
  if (layout.view === "doc") return { ...layout, view: "chat", dock: "side" };
  return { ...layout, dock: "closed" };
}

interface ScriptViewState extends ScriptLayout {
  /** The Inspiration tab was asked for (a link was pasted): the dock shows even with no line yet. Not remembered. */
  inspirationOpen: boolean;
  set: (next: Partial<ScriptLayout>) => void;
  toggle: () => void;
  expand: () => void;
  collapse: () => void;
  setSidebar: (open: boolean) => void;
}

export const SCRIPT_VIEW_KEY = "cobble-script-view";

const pick = (s: ScriptLayout): ScriptLayout => ({ view: s.view, dock: s.dock, sidebar: s.sidebar, tab: s.tab, ...(s.canvasId ? { canvasId: s.canvasId } : {}) });

export const useScriptView = create<ScriptViewState>()(
  persist(
    (set, get) => ({
      ...DEFAULT_LAYOUT,
      inspirationOpen: false,
      set: (next) => set(next),
      toggle: () => set(toggleView(pick(get()))),
      expand: () => set(expandDock(pick(get()))),
      collapse: () => set(collapseDock(pick(get()))),
      setSidebar: (open) => set({ sidebar: open ? "open" : "closed" }),
    }),
    { name: SCRIPT_VIEW_KEY, version: 1, partialize: (s) => pick(s) },
  ),
);

/** ⌘\ on a Mac, Ctrl+\ elsewhere. */
export const isViewToggleKey = (event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">): boolean =>
  event.key === "\\" && (event.metaKey || event.ctrlKey) && !event.altKey;

/** ⌘K on a Mac, Ctrl+K elsewhere. */
export const isAskKey = (event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): boolean =>
  event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;

/** Open the script dock on its Inspiration tab (prompt 19): beside the chat, even before the script has a line. */
export function openInspirationTab(): void {
  const { dock } = useScriptView.getState();
  useScriptView.setState({ tab: "inspiration", inspirationOpen: true, view: "chat", dock: dock === "closed" ? "side" : dock });
}

/** "Study reels I like": the Inspiration tab, with its paste field focused once it is on screen. */
export function focusInspirationPaste(): void {
  openInspirationTab();
  let tries = 0;
  const focus = () => {
    const field = document.getElementById("cb-ig-paste") as HTMLInputElement | null;
    if (field) field.focus();
    else if (++tries < 30) requestAnimationFrame(focus);
  };
  requestAnimationFrame(focus);
}
