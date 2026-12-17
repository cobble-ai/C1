import "../../test/install-local-storage-mock";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { noteOpened, openedTimes, type SavedProject } from "../../services/projects";
import { editedLabel, openedLabel, ProjectsPage, sortProjects, whenLabel } from "./ProjectsPage";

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

describe("ProjectsPage", () => {
  it("lists each project with its name, when it was last touched, and a picture or a placeholder", () => {
    render(<ProjectsPage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getAllByTestId("project-card")).toHaveLength(2);
    expect(card("Launch reel")).toHaveTextContent("Edited 5 min ago");
    expect(card("Launch reel").querySelector("img")).not.toBeNull();
    expect(card("Interview")).toHaveTextContent("No picture yet");
  });

  it("opens a project on click, and remembers when it was opened", async () => {
    const onOpen = vi.fn().mockResolvedValue(true);
    render(<ProjectsPage saves={saves} onOpen={onOpen} onNew={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Interview" }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("save-b"));
    await waitFor(() => expect(openedTimes().b).toBeGreaterThan(0));
    // Most recently opened comes first, and says so.
    await waitFor(() => expect(screen.getAllByTestId("project-card")[0]).toHaveTextContent("Opened just now"));
  });

  it("says so when a project could not be opened, and does not mark it opened", async () => {
    render(<ProjectsPage saves={saves} onOpen={() => false} onNew={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Interview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("“Interview” could not be opened.");
    expect(openedTimes().b).toBeUndefined();
  });

  it("starts a new project", () => {
    const onNew = vi.fn();
    render(<ProjectsPage saves={saves} onOpen={vi.fn()} onNew={onNew} />);
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    expect(onNew).toHaveBeenCalled();
  });

  it("renames a project", async () => {
    services.rename.mockResolvedValue(undefined);
    render(<ProjectsPage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    fireEvent.click(within(card("Interview")).getByRole("button", { name: "Rename" }));
    const field = screen.getByLabelText("Project name");
    fireEvent.change(field, { target: { value: "Interview cut" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(services.rename).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "Interview cut"));
  });

  it("asks before deleting, and keeps the project when told to", async () => {
    services.remove.mockResolvedValue(undefined);
    render(<ProjectsPage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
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
    render(<ProjectsPage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} openId="a" />);
    expect(within(card("Launch reel")).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(card("Interview")).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("shows an empty list in plain words", () => {
    render(<ProjectsPage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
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
