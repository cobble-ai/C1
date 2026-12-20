import { beforeEach, describe, expect, it } from "vitest";
import { collapseDock, DEFAULT_LAYOUT, dockShown, expandDock, isAskKey, isViewToggleKey, SCRIPT_VIEW_KEY, sidebarOpen, toggleView, useScriptView } from "./script-view-store";

describe("the script dock", () => {
  it("is hidden until the first line, then slides in at the side width by itself", () => {
    expect(dockShown(DEFAULT_LAYOUT, 0)).toBe("hidden");
    expect(dockShown(DEFAULT_LAYOUT, 1)).toBe("side");
  });
  it("has three widths: closed, side and full (Doc view)", () => {
    expect(dockShown({ view: "chat", dock: "closed" }, 5)).toBe("closed");
    expect(dockShown({ view: "chat", dock: "side" }, 5)).toBe("side");
    expect(dockShown({ view: "doc", dock: "side" }, 5)).toBe("full");
  });
  it("expands closed → side → full and collapses back", () => {
    const closed = { ...DEFAULT_LAYOUT, dock: "closed" as const };
    const side = expandDock(closed);
    expect(dockShown(side, 3)).toBe("side");
    const full = expandDock(side);
    expect(full.view).toBe("doc");
    expect(dockShown(collapseDock(full), 3)).toBe("side");
    expect(dockShown(collapseDock(collapseDock(full)), 3)).toBe("closed");
  });
});

describe("the view toggle", () => {
  it("switches Chat ↔ Doc, and back to Chat with the dock open", () => {
    const doc = toggleView(DEFAULT_LAYOUT);
    expect(doc.view).toBe("doc");
    expect(toggleView({ ...doc, dock: "closed" })).toMatchObject({ view: "chat", dock: "side" });
  });
  it("is ⌘\\ or Ctrl+\\, and ⌘K or Ctrl+K asks", () => {
    expect(isViewToggleKey({ key: "\\", metaKey: true, ctrlKey: false, altKey: false })).toBe(true);
    expect(isViewToggleKey({ key: "\\", metaKey: false, ctrlKey: true, altKey: false })).toBe(true);
    expect(isViewToggleKey({ key: "\\", metaKey: false, ctrlKey: false, altKey: false })).toBe(false);
    expect(isAskKey({ key: "K", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false })).toBe(true);
    expect(isAskKey({ key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toBe(false);
  });
});

describe("the sidebar", () => {
  it("is open from 1200 px and collapsed below by default; the person's choice wins", () => {
    expect(sidebarOpen("auto", 1440)).toBe(true);
    expect(sidebarOpen("auto", 1280)).toBe(true);
    expect(sidebarOpen("auto", 1100)).toBe(false);
    expect(sidebarOpen("closed", 1440)).toBe(false);
    expect(sidebarOpen("open", 1100)).toBe(true);
    expect(sidebarOpen("auto", 390)).toBe(false);
  });
});

describe("remembered per person", () => {
  beforeEach(() => { localStorage.clear(); useScriptView.setState(DEFAULT_LAYOUT); });
  it("a new person starts in Chat view; the last view is kept on this device", () => {
    expect(useScriptView.getState().view).toBe("chat");
    useScriptView.getState().toggle();
    expect(JSON.parse(localStorage.getItem(SCRIPT_VIEW_KEY)!).state).toMatchObject({ view: "doc" });
  });
});
