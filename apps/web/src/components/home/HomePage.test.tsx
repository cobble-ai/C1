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
/** A choice behind a video's "…". */
const choose = (name: string, choice: string) => {
  fireEvent.click(within(card(name)).getByRole("button", { name: `More for ${name}` }));
  fireEvent.click(within(card(name)).getByRole("menuitem", { name: choice }));
};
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
    expect(within(card("Launch reel")).getByTitle("Edited 5 min ago")).toBeInTheDocument();
    expect(card("Launch reel").querySelector("img")).not.toBeNull();
    expect(card("Interview").querySelector("img")).toBeNull();
  });

  it("opens a project on click, and remembers when it was opened", async () => {
    const onOpen = vi.fn().mockResolvedValue(true);
    render(<HomePage saves={saves} onOpen={onOpen} onNew={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Interview" }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("save-b"));
    await waitFor(() => expect(openedTimes().b).toBeGreaterThan(0));
    // It says when it was opened, and stays in its place: looking is not changing.
    await waitFor(() => expect(within(card("Interview")).getByTitle("Opened just now")).toBeInTheDocument());
    expect(screen.getAllByTestId("project-card")[1]).toBe(card("Interview"));
  });

  it("says so when a project could not be opened, and does not mark it opened", async () => {
    render(<HomePage saves={saves} onOpen={() => false} onNew={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Interview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("“Interview” could not be opened.");
    expect(openedTimes().b).toBeUndefined();
  });

  it("opens a blank editor from the start box menu", () => {
    const onNew = vi.fn();
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={onNew} />);
    fireEvent.click(screen.getByTestId("home-more"));
    fireEvent.click(screen.getByTestId("home-new"));
    expect(onNew).toHaveBeenCalled();
  });

  it("Plan a video starts a plan-first video", async () => {
    const onPlanVideo = vi.fn().mockResolvedValue(undefined);
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} onPlanVideo={onPlanVideo} />);
    fireEvent.click(screen.getByTestId("home-plan-video"));
    await waitFor(() => expect(onPlanVideo).toHaveBeenCalledTimes(1));
  });

  it("opens with one thing from Cobble, and one Cobble", () => {
    const { container } = render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getAllByTestId("cobble-line")).toHaveLength(1);
    expect(container.querySelectorAll("[data-mascot]")).toHaveLength(1);
  });

  it("renames a project", async () => {
    services.rename.mockResolvedValue(undefined);
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    choose("Interview", "Rename");
    const field = screen.getByLabelText("Video name");
    fireEvent.change(field, { target: { value: "Interview cut" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(services.rename).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "Interview cut"));
  });

  it("asks before deleting, and keeps the project when told to", async () => {
    services.remove.mockResolvedValue(undefined);
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    choose("Interview", "Delete");
    expect(card("Interview")).toHaveTextContent("Delete for good? Your clips stay.");
    expect(services.remove).not.toHaveBeenCalled();
    fireEvent.click(within(card("Interview")).getByRole("button", { name: "Keep it" }));
    expect(services.remove).not.toHaveBeenCalled();
    choose("Interview", "Delete");
    fireEvent.click(screen.getByTestId("project-delete-confirm"));
    await waitFor(() => expect(services.remove).toHaveBeenCalledWith(expect.objectContaining({ id: "b" })));
  });

  it("does not offer to delete the project that is open", () => {
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} openId="a" />);
    fireEvent.click(within(card("Launch reel")).getByTestId("project-more"));
    expect(within(card("Launch reel")).getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(within(card("Launch reel")).queryByRole("menuitem", { name: "Delete" })).toBeNull();
    fireEvent.click(within(card("Interview")).getByTestId("project-more"));
    expect(within(card("Interview")).getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
  });

  it("shows an empty list in plain words", () => {
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getByTestId("home-empty")).toHaveTextContent("Your videos will show up here");
    expect(screen.queryByText(/No projects yet/)).toBeNull();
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

  it("sorts by when it was last changed: opening an old one to look moves nothing", () => {
    const b: SavedProject = { id: "b", saveId: "t", name: "B", editedAt: NOW - 60_000 };
    expect(sortProjects([project, b]).map((item) => item.id)).toEqual(["b", "a"]);
    expect(sortProjects([b, { ...project, editedAt: NOW }]).map((item) => item.id)).toEqual(["a", "b"]);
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
    expect(screen.getByText("No video matches that.")).toBeInTheDocument();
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

  it("shows each video's stage and the one next-step button that matches it", () => {
    const withPlan = (id: string, name: string, plan: AutoSaveMetadata["plan"] | undefined): AutoSaveMetadata => ({ ...save(id, name, 5), ...(plan ? { plan } : {}) });
    localStorage.setItem("cobble-journey", JSON.stringify({
      a: { start: "plan" },
      b: { start: "plan", scriptDoneAt: 1 },
      e: { start: "plan", scriptDoneAt: 1, exports: [{ at: 2, file: "e.mp4", delivery: "download", seconds: 30 }] },
    }));
    const onAddClips = vi.fn();
    const onNext = vi.fn();
    render(
      <HomePage
        saves={[
          withPlan("a", "Writing", { lines: 6, clips: 0 }),
          withPlan("b", "Script only", { lines: 6, clips: 0 }),
          withPlan("c", "Filmed", { lines: 6, clips: 4, matched: 5, tagged: 0, timelineClips: 0 }),
          withPlan("d", "Cut", { lines: 6, clips: 4, matched: 5, tagged: 6, timelineClips: 7 }),
          withPlan("e", "Done", { lines: 6, clips: 4, matched: 5, tagged: 6, timelineClips: 7 }),
        ]}
        onOpen={vi.fn()}
        onNew={vi.fn()}
        onAddClips={onAddClips}
        onNext={onNext}
      />,
    );
    const shown = (name: string) => [within(card(name)).getByTestId("project-stage").textContent, within(card(name)).queryByTestId("project-next")?.getAttribute("aria-label")];
    expect(shown("Writing")).toEqual(["Planning", "Continue the script: Writing"]);
    expect(shown("Script only")).toEqual(["Needs clips", "Add clips: Script only"]);
    expect(shown("Filmed")).toEqual(["Ready to cut", "Make the cut: Filmed"]);
    expect(shown("Cut")).toEqual(["Editing", undefined]);
    expect(shown("Done")).toEqual(["Exported", "Plan the next video: Done"]);
    fireEvent.click(within(card("Script only")).getByTestId("project-next"));
    expect(onAddClips).toHaveBeenCalledWith(expect.objectContaining({ id: "b", planLines: 6, clipCount: 0 }));
    fireEvent.click(within(card("Filmed")).getByTestId("project-next"));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ id: "c" }), "make-cut");
  });

  it("has no file picker where nothing can start from footage", () => {
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Choose files" })).toBeNull();
  });
});
