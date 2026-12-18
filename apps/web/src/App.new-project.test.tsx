import "./test/install-local-storage-mock";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { useProjectStore } from "./stores/project-store";
import { useUIStore } from "./stores/ui-store";
import { useTimelineStore } from "./stores/timeline-store";
import { StrictMode } from "react";
import { createEmptyProject } from "./stores/project/project-helpers";
import type { AutoSaveMetadata } from "./services/auto-save";

const recovery = vi.hoisted(() => ({
  isChecking: false, showDialog: false, availableSaves: [] as AutoSaveMetadata[],
  recover: vi.fn(async (_saveId: string) => false), dismiss: vi.fn(), refresh: vi.fn(async () => undefined), clearAll: vi.fn(),
}));

vi.mock("./hooks/useProjectRecovery", () => ({
  useProjectRecovery: () => recovery,
}));
vi.mock("./hooks/useKieAIPoller", () => ({ useKieAIPoller: () => undefined }));
vi.mock("./components/MobileBlocker", () => ({ MobileBlocker: () => null }));
vi.mock("./components/Toast", () => ({ ToastContainer: () => null }));
vi.mock("./components/editor/EditorInterface", () => ({ EditorInterface: () => <p>Editor</p> }));
vi.mock("./pages/SharePage", () => ({ SharePage: () => <p>Shared video</p> }));
vi.mock("./components/home/HomePage", () => ({ HomePage: ({ saves, onOpen, onNew }: {
  saves: AutoSaveMetadata[]; onOpen: (id: string) => void; onNew: () => void;
}) => <div><p>Home</p><button onClick={() => onOpen(saves[0]?.id ?? "none")}>Recover Project</button><button onClick={onNew}>Start Fresh</button></div> }));

const savedProject: AutoSaveMetadata = {
  id: "saved-1", projectId: "restored-project", projectName: "Vacation edit",
  timestamp: 1, slot: 0, isRecovery: true,
};

describe("new-project links", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recovery.isChecking = false; recovery.showDialog = false; recovery.availableSaves = [];
    recovery.recover.mockResolvedValue(false);
    recovery.dismiss.mockImplementation(() => { recovery.showDialog = false; });
    useProjectStore.setState({ hasOpenProject: false, project: createEmptyProject("Unopened placeholder") });
    vi.spyOn(useProjectStore.getState(), "forceSave").mockResolvedValue();
    useUIStore.setState({ activeModal: null });
    useUIStore.setState({ exportState: { ...useUIStore.getState().exportState, isExporting: false } });
    useTimelineStore.setState({ playbackLockedReason: null });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.location.hash = ""; });

  it.each(["#/home", "#/share/video-1"])("does not enter the editor on Escape from %s", async hash => {
    window.location.hash = hash;
    const view = render(<App />);
    await view.findByText(hash.startsWith("#/share") ? "Shared video" : "Home");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(window.location.hash).toBe(hash);
    expect(view.queryByText("Editor")).toBeNull();
  });

  it("saves the open project before New, keeps its editor mounted, and creates once in StrictMode", async () => {
    const original = createEmptyProject("Current unsaved edit");
    useProjectStore.setState({ hasOpenProject: true, project: original });
    let finish!: () => void;
    vi.mocked(useProjectStore.getState().forceSave).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    window.location.hash = "#/new?dimensions=1080x1920&fps=24";
    const view = render(<StrictMode><App /></StrictMode>);
    expect(await view.findByText("Editor")).toBeInTheDocument();
    expect(useProjectStore.getState().forceSave).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
    expect(useProjectStore.getState().project).toBe(original);
    await act(async () => finish());
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(useProjectStore.getState().project.settings).toMatchObject({ width: 1080, height: 1920, frameRate: 24 });
  });

  it("keeps current edits and returns to the editor when saving before New fails", async () => {
    const original = createEmptyProject("Keep my edit");
    useProjectStore.setState({ hasOpenProject: true, project: original });
    vi.mocked(useProjectStore.getState().forceSave).mockRejectedValueOnce(new Error("Storage full"));
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    window.location.hash = "#/new";
    render(<App />);
    await waitFor(() => expect(window.location.hash).toBe("#/editor"));
    expect(create).not.toHaveBeenCalled();
    expect(useProjectStore.getState().project).toBe(original);
  });

  it("does not create a delayed New after the user leaves that route", async () => {
    const original = createEmptyProject("Continue editing");
    useProjectStore.setState({ hasOpenProject: true, project: original });
    let finish!: () => void;
    vi.mocked(useProjectStore.getState().forceSave).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    window.location.hash = "#/new";
    const view = render(<App />);
    await waitFor(() => expect(useProjectStore.getState().forceSave).toHaveBeenCalledOnce());
    window.location.hash = "#/home";
    await view.findByText("Home");
    await act(async () => finish());
    expect(create).not.toHaveBeenCalled();
    expect(useProjectStore.getState().project).toBe(original);
    expect(window.location.hash).toBe("#/home");
  });

  it("honors the latest requested dimensions when New changes during a save", async () => {
    useProjectStore.setState({ hasOpenProject: true, project: createEmptyProject("Current") });
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    vi.mocked(useProjectStore.getState().forceSave).mockReturnValue(saving);
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    window.location.hash = "#/new?dimensions=1080x1920&fps=24";
    render(<App />);
    await waitFor(() => expect(useProjectStore.getState().forceSave).toHaveBeenCalledOnce());
    window.location.hash = "#/new?dimensions=1920x1080&fps=60";
    await waitFor(() => expect(useProjectStore.getState().forceSave).toHaveBeenCalledTimes(2));
    await act(async () => finish());
    expect(create).toHaveBeenCalledOnce();
    expect(useProjectStore.getState().project.settings).toMatchObject({ width: 1920, height: 1080, frameRate: 60 });
  });

  it.each([
    ["#/new?dimensions=1920x1080&fps=24", 1920, 1080, 24],
    ["#/new?preset=youtube-video&fps=60", 1920, 1080, 60],
    ["#/new?preset=youtube-video", 1920, 1080, 30],
  ])("honors explicit frame rates in %s", async (hash, width, height, frameRate) => {
    window.location.hash = String(hash);
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    render(<App />);
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith(expect.any(String), { width, height, frameRate });
    expect(useProjectStore.getState().hasOpenProject).toBe(true);
  });

  it("opens a real fresh project for a bare editor URL once recovery checking settles", async () => {
    window.location.hash = "#/editor"; recovery.isChecking = true;
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    const view = render(<App />);
    expect(create).not.toHaveBeenCalled(); expect(view.queryByText("Editor")).toBeNull();
    recovery.isChecking = false; view.rerender(<App />);
    await waitFor(() => expect(useProjectStore.getState().hasOpenProject).toBe(true));
    expect(create).toHaveBeenCalledOnce();
    expect(await view.findByText("Editor")).toBeInTheDocument();
    view.rerender(<App />);
    expect(create).toHaveBeenCalledOnce();
  });

  it("sends a bare editor URL home when projects were saved and none is open", async () => {
    window.location.hash = "#/editor"; recovery.showDialog = true;
    recovery.availableSaves = [savedProject];
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    const view = render(<App />);
    expect(await view.findByText("Home")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/home");
    expect(create).not.toHaveBeenCalled();
    expect(view.queryByText("Editor")).toBeNull();
    expect(recovery.clearAll).not.toHaveBeenCalled();
  });

  it("opens a saved project from home, and New project from home makes a fresh one", async () => {
    window.location.hash = "#/home";
    recovery.availableSaves = [savedProject];
    recovery.recover.mockImplementation(async () => {
      useProjectStore.setState({ hasOpenProject: true, project: { ...createEmptyProject("Vacation edit"), id: savedProject.projectId } });
      return true;
    });
    const view = render(<App />);
    await act(async () => { fireEvent.click(await view.findByRole("button", { name: "Recover Project" })); });
    expect(await view.findByText("Editor")).toBeInTheDocument();
    expect(window.location.hash).toBe("#/editor");
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    window.location.hash = "#/home";
    fireEvent.click(await view.findByRole("button", { name: "Start Fresh" }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(window.location.hash).toBe("#/editor");
  });

  it("creates a new project on every separate New action after visiting Home", async () => {
    window.location.hash = "#/welcome";
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    const view = render(<App />);
    expect(await view.findByText("Home")).toBeInTheDocument();
    window.location.hash = "#/new?dimensions=1080x1920&fps=24";
    await waitFor(() => expect(window.location.hash).toBe("#/editor"));
    expect(await view.findByText("Editor")).toBeInTheDocument();
    const firstId = useProjectStore.getState().project.id;
    window.location.hash = "#/new?dimensions=1920x1080&fps=60";
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(await view.findByText("Editor")).toBeInTheDocument();
    expect(useProjectStore.getState().project.id).not.toBe(firstId);
    expect(useProjectStore.getState().project.settings).toMatchObject({ width: 1920, height: 1080, frameRate: 60 });
    view.rerender(<App />);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("preserves an already open project at a bare editor URL", async () => {
    window.location.hash = "#/editor";
    const opened = createEmptyProject("Already open");
    useProjectStore.setState({ hasOpenProject: true, project: opened });
    const create = vi.spyOn(useProjectStore.getState(), "createNewProject");
    const view = render(<App />);
    expect(await view.findByText("Editor")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled(); expect(useProjectStore.getState().project).toBe(opened);
  });
});
