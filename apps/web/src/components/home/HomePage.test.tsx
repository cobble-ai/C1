import "../../test/install-local-storage-mock";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { noteOpened, openedTimes, type SavedProject } from "../../services/projects";
import { editedLabel, HomePage, lengthLabel, openedLabel, SEARCH_AFTER, sortProjects, whenLabel } from "./HomePage";

const services = vi.hoisted(() => ({ rename: vi.fn(), remove: vi.fn(), duplicate: vi.fn(), list: vi.fn() }));
vi.mock("../../services/projects", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/projects")>();
  return {
    ...actual,
    renameProject: services.rename,
    deleteProject: services.remove,
    duplicateProject: services.duplicate,
    listProjects: services.list,
  };
});

const NOW = Date.now();
const save = (projectId: string, name: string, minutesAgo: number, thumbnailUrl?: string): AutoSaveMetadata => ({
  id: `save-${projectId}`, projectId, projectName: name, timestamp: NOW - minutesAgo * 60_000, slot: 0, isRecovery: false,
  preview: thumbnailUrl ? { thumbnailUrl } as never : undefined,
});
const saves = [save("a", "Launch reel", 5, "data:image/png;base64,AAAA"), save("b", "Interview", 90)];
const card = (name: string) => screen.getAllByTestId("project-card").find((item) => item.textContent?.includes(name))!;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  services.list.mockResolvedValue([]);
});
afterEach(() => cleanup());

describe("HomePage", () => {
  it("lists each project with its name, when it was last touched, and a picture or a placeholder", () => {
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getAllByTestId("project-card")).toHaveLength(2);
    expect(card("Launch reel")).toHaveTextContent("Edited 5 min ago");
    expect(card("Launch reel").querySelector("img")).not.toBeNull();
    expect(card("Interview")).toHaveTextContent("No picture yet");
  });

  it("opens a project on click, and remembers when it was opened", async () => {
    const onOpen = vi.fn().mockResolvedValue(true);
    render(<HomePage saves={saves} onOpen={onOpen} onNew={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Interview" }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("save-b"));
    await waitFor(() => expect(openedTimes().b).toBeGreaterThan(0));
    // Most recently opened comes first, and says so.
    await waitFor(() => expect(screen.getAllByTestId("project-card")[0]).toHaveTextContent("Opened just now"));
  });

  it("says so when a project could not be opened, and does not mark it opened", async () => {
    render(<HomePage saves={saves} onOpen={() => false} onNew={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Interview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("“Interview” could not be opened.");
    expect(openedTimes().b).toBeUndefined();
  });

  it("starts a new project", () => {
    const onNew = vi.fn();
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={onNew} />);
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    expect(onNew).toHaveBeenCalled();
  });

  it("renames a project", async () => {
    services.rename.mockResolvedValue(undefined);
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    fireEvent.click(within(card("Interview")).getByRole("button", { name: "Rename" }));
    const field = screen.getByLabelText("Project name");
    fireEvent.change(field, { target: { value: "Interview cut" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(services.rename).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "Interview cut"));
  });

  it("asks before deleting, and keeps the project when told to", async () => {
    services.remove.mockResolvedValue(undefined);
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    fireEvent.click(within(card("Interview")).getByRole("button", { name: "Delete" }));
    expect(card("Interview")).toHaveTextContent("This cannot be undone.");
    expect(services.remove).not.toHaveBeenCalled();
    fireEvent.click(within(card("Interview")).getByRole("button", { name: "Keep it" }));
    expect(services.remove).not.toHaveBeenCalled();
    fireEvent.click(within(card("Interview")).getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByTestId("project-delete-confirm"));
    await waitFor(() => expect(services.remove).toHaveBeenCalledWith(expect.objectContaining({ id: "b" })));
  });

  it("does not offer to delete the project that is open", () => {
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} openId="a" />);
    expect(within(card("Launch reel")).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(card("Interview")).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("shows an empty list in plain words", () => {
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getByText("No projects yet. Start a new one.")).toBeInTheDocument();
  });
});

describe("project times", () => {
  const project: SavedProject = { id: "a", saveId: "s", name: "A", editedAt: NOW - 10 * 60_000 };
  it("says the newer of opened and edited", () => {
    expect(whenLabel(project, undefined, NOW)).toBe("Edited 10 min ago");
    expect(whenLabel(project, NOW - 2 * 60_000, NOW)).toBe("Opened 2 min ago");
    expect(whenLabel(project, NOW - 20 * 60_000, NOW)).toBe("Edited 10 min ago");
    expect(editedLabel(NOW, NOW)).toBe("Edited just now");
    expect(openedLabel(NOW, NOW)).toBe("Opened just now");
  });

  it("sorts by the newer of opened and edited", () => {
    const b: SavedProject = { id: "b", saveId: "t", name: "B", editedAt: NOW - 60_000 };
    expect(sortProjects([b, project], {}).map((item) => item.id)).toEqual(["b", "a"]);
    expect(sortProjects([b, project], { a: NOW }).map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("keeps opened times in this browser, ignoring anything broken", () => {
    noteOpened("x", 5);
    expect(openedTimes()).toEqual({ x: 5 });
    localStorage.setItem("cobble-projects-opened", "{\"x\":\"no\",\"y\":3}");
    expect(openedTimes()).toEqual({ y: 3 });
    localStorage.setItem("cobble-projects-opened", "not json");
    expect(openedTimes()).toEqual({});
  });
});

describe("Home", () => {
  it("shows each project's length next to when it was edited", () => {
    const withLength = [{ ...save("a", "Launch reel", 5), preview: { thumbnailUrl: "x", duration: 83 } } as never as AutoSaveMetadata];
    render(<HomePage saves={withLength} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(within(card("Launch reel")).getByTestId("project-length")).toHaveTextContent("1:23");
  });

  it("formats lengths", () => {
    expect(lengthLabel(undefined)).toBe("");
    expect(lengthLabel(0)).toBe("");
    expect(lengthLabel(9.4)).toBe("0:09");
    expect(lengthLabel(3725)).toBe("1:02:05");
  });

  it("offers search only with more than 8 projects, and filters by name", () => {
    const eight = Array.from({ length: SEARCH_AFTER }, (_, index) => save(`p${index}`, `Reel ${index}`, index + 1));
    const { rerender } = render(<HomePage saves={eight} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByTestId("home-search")).toBeNull();
    rerender(<HomePage saves={[...eight, save("x", "Interview", 20)]} onOpen={vi.fn()} onNew={vi.fn()} />);
    fireEvent.change(screen.getByTestId("home-search"), { target: { value: "intervi" } });
    expect(screen.getAllByTestId("project-card")).toHaveLength(1);
    expect(screen.getByTestId("project-card")).toHaveTextContent("Interview");
    fireEvent.change(screen.getByTestId("home-search"), { target: { value: "zzz" } });
    expect(screen.getByText("No project matches that.")).toBeInTheDocument();
  });

  it("starts a project from dropped footage, and says when that fails", async () => {
    const onFootage = vi.fn().mockRejectedValueOnce(new Error("None of those files could be read.")).mockResolvedValue(undefined);
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} onFootage={onFootage} />);
    const file = new File(["x"], "a.mp4", { type: "video/mp4" });
    fireEvent.drop(screen.getByTestId("home-drop"), { dataTransfer: { files: [file] } });
    await waitFor(() => expect(onFootage).toHaveBeenCalledWith([file]));
    expect(await screen.findByRole("alert")).toHaveTextContent("None of those files could be read.");
  });

  it("New video opens the New video screen", () => {
    const onNewVideo = vi.fn();
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} onNewVideo={onNewVideo} />);
    fireEvent.click(screen.getByTestId("home-new-video"));
    expect(onNewVideo).toHaveBeenCalledTimes(1);
  });

  it("offers Add clips only for a project that has a plan and no clips", () => {
    const withPlan = (id: string, name: string, plan: { lines: number; clips: number } | undefined): AutoSaveMetadata => ({ ...save(id, name, 5), ...(plan ? { plan } : {}) });
    const onAddClips = vi.fn();
    render(
      <HomePage
        saves={[withPlan("a", "Script only", { lines: 6, clips: 0 }), withPlan("b", "Filmed", { lines: 6, clips: 4 }), withPlan("c", "No plan", { lines: 0, clips: 0 }), withPlan("d", "Old save", undefined)]}
        onOpen={vi.fn()}
        onNew={vi.fn()}
        onAddClips={onAddClips}
      />,
    );
    expect(screen.getAllByTestId("project-add-clips")).toHaveLength(1);
    fireEvent.click(within(card("Script only")).getByTestId("project-add-clips"));
    expect(onAddClips).toHaveBeenCalledWith(expect.objectContaining({ id: "a", planLines: 6, clipCount: 0 }));
    expect(within(card("Filmed")).queryByTestId("project-add-clips")).toBeNull();
    expect(within(card("No plan")).queryByTestId("project-add-clips")).toBeNull();
    expect(within(card("Old save")).queryByTestId("project-add-clips")).toBeNull();
  });

  it("has no drop zone where nothing can start from footage", () => {
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByTestId("home-drop")).toBeNull();
  });
});
