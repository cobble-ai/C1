import "../../test/install-local-storage-mock";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { noteOpened, openedTimes, type SavedProject } from "../../services/projects";
import { editedLabel, FIRST_VIDEOS, HomePage, lengthLabel, openedLabel, sortProjects, whenLabel } from "./HomePage";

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
  it("lists each project with its name, what's next, a picture or its words, and when on the pointer", () => {
    render(<HomePage saves={saves} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getAllByTestId("project-card")).toHaveLength(2);
    expect(within(card("Launch reel")).getByTitle("Launch reel · Edited 5 min ago")).toBeInTheDocument();
    expect(card("Launch reel").querySelector("img")).not.toBeNull();
    expect(card("Interview").querySelector("img")).toBeNull();
    expect(within(card("Interview")).getByTestId("project-hook")).toHaveTextContent("Interview");
  });

  it("opens a project on click, and remembers when it was opened", async () => {
    const onOpen = vi.fn().mockResolvedValue(true);
    render(<HomePage saves={saves} onOpen={onOpen} onNew={vi.fn()} />);
    fireEvent.click(within(card("Interview")).getByTestId("project-next"));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("save-b"));
    await waitFor(() => expect(openedTimes().b).toBeGreaterThan(0));
    // It says when it was opened, and stays in its place: looking is not changing.
    await waitFor(() => expect(within(card("Interview")).getByTitle("Interview · Opened just now")).toBeInTheDocument());
    expect(screen.getAllByTestId("project-card")[1]).toBe(card("Interview"));
  });

  it("says so when a project could not be opened, and does not mark it opened", async () => {
    render(<HomePage saves={saves} onOpen={() => false} onNew={vi.fn()} />);
    fireEvent.click(within(card("Interview")).getByTestId("project-next"));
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

  it("the arrow sends what was typed, and does nothing with an empty box", async () => {
    const onPlanVideo = vi.fn().mockResolvedValue(undefined);
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} onPlanVideo={onPlanVideo} />);
    expect(screen.getByTestId("home-plan-video")).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId("home-words"), { key: "Enter" });
    expect(onPlanVideo).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("home-words"), { target: { value: "My app got banned" } });
    fireEvent.click(screen.getByTestId("home-plan-video"));
    await waitFor(() => expect(onPlanVideo).toHaveBeenCalledWith("My app got banned", []));
  });

  it("starts with nothing from the + menu", async () => {
    const onPlanVideo = vi.fn().mockResolvedValue(undefined);
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} onPlanVideo={onPlanVideo} />);
    fireEvent.click(screen.getByTestId("home-more"));
    fireEvent.click(screen.getByTestId("home-nothing"));
    await waitFor(() => expect(onPlanVideo).toHaveBeenCalledWith());
  });

  it("one slot asks: one question, one Cobble, three rows; a tap puts the row's question there, Escape takes it back", async () => {
    const { container } = render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByTestId("home-question")).toHaveTextContent("What are we making?");
    expect(container.querySelectorAll("[data-mascot]")).toHaveLength(1);
    await waitFor(() => expect(screen.getAllByTestId("home-row")).toHaveLength(3));
    const [first] = screen.getAllByTestId("row-question").map((row) => row.textContent!);
    fireEvent.click(screen.getAllByTestId("row-ask")[0]);
    expect(screen.getByTestId("home-question")).toHaveTextContent(first);
    expect(screen.getByTestId("home-words")).toHaveFocus();
    expect(screen.queryByTestId("home-rows")).toBeNull();
    fireEvent.click(screen.getByTestId("slot-else"));
    expect(screen.getByTestId("home-question")).not.toHaveTextContent(first);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("home-question")).toHaveTextContent("What are we making?");
    expect(screen.getAllByTestId("row-question").map((row) => row.textContent)).toContain(first);
  });

  it("what was typed at rest is still there after a look at a row", async () => {
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    fireEvent.change(await screen.findByTestId("home-words"), { target: { value: "Half a thought" } });
    fireEvent.click((await screen.findAllByTestId("row-ask"))[0]);
    expect(screen.getByTestId("home-words")).toHaveValue("");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("home-words")).toHaveValue("Half a thought");
  });

  it("✕ is for good, and another takes its place", async () => {
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    const gone = (await screen.findAllByTestId("home-row"))[1].dataset.key!;
    fireEvent.click(screen.getAllByTestId("row-no")[1]);
    const keys = () => screen.getAllByTestId("home-row").map((row) => row.dataset.key);
    expect(keys()).toHaveLength(3);
    expect(keys()).not.toContain(gone);
    cleanup();
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    await screen.findAllByTestId("home-row");
    expect(keys()).not.toContain(gone);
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

  it("has no videos section without videos, and puts empty ones behind one line", () => {
    const { rerender } = render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByText("Your videos")).toBeNull();
    rerender(<HomePage saves={[{ ...save("e", "Untitled video", 3), plan: { lines: 0, clips: 0, matched: 0, tagged: 0, timelineClips: 0 } }]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByTestId("project-card")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 empty draft" }));
    expect(screen.getByTestId("project-card")).toHaveTextContent("Nothing in it yet");
    expect(document.body).not.toHaveTextContent("Untitled video");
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
  it("says each project's length with when it was edited", () => {
    const withLength = [{ ...save("a", "Launch reel", 5), preview: { thumbnailUrl: "x", duration: 83 } } as never as AutoSaveMetadata];
    render(<HomePage saves={withLength} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(within(card("Launch reel")).getByTitle("Launch reel · Edited 5 min ago · 1:23")).toBeInTheDocument();
  });

  it("formats lengths", () => {
    expect(lengthLabel(undefined)).toBe("");
    expect(lengthLabel(0)).toBe("");
    expect(lengthLabel(9.4)).toBe("0:09");
    expect(lengthLabel(3725)).toBe("1:02:05");
  });

  it("shows two rows of videos, and the rest with a search one tap away", () => {
    const six = Array.from({ length: FIRST_VIDEOS }, (_, index) => save(`p${index}`, `Reel ${index}`, index + 1));
    const { rerender } = render(<HomePage saves={six} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByTestId("videos-all")).toBeNull();
    rerender(<HomePage saves={[...six, save("x", "Interview", 20)]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.getAllByTestId("project-card")).toHaveLength(FIRST_VIDEOS);
    expect(screen.queryByTestId("home-search")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All 7 videos" }));
    expect(screen.getAllByTestId("project-card")).toHaveLength(7);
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

  it("says what to do next on each video, and a tap does it", () => {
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
          withPlan("e", "Made it", { lines: 6, clips: 4, matched: 5, tagged: 6, timelineClips: 7 }),
        ]}
        onOpen={vi.fn()}
        onNew={vi.fn()}
        onAddClips={onAddClips}
        onNext={onNext}
      />,
    );
    const shown = (name: string) => [within(card(name)).getByTestId("project-stage").textContent, within(card(name)).getByTestId("project-next").dataset.action];
    expect(shown("Writing")).toEqual(["Finish the script", "script"]);
    expect(shown("Script only")).toEqual(["Ready to film", "film"]);
    expect(shown("Filmed")).toEqual(["Make the cut", "make-cut"]);
    expect(shown("Cut")).toEqual(["Finish the cut", "open"]);
    expect(shown("Made it")).toEqual(["Done", "open"]);
    choose("Script only", "Add clips");
    expect(onAddClips).toHaveBeenCalledWith(expect.objectContaining({ id: "b", planLines: 6, clipCount: 0 }));
    fireEvent.click(within(card("Script only")).getByTestId("project-next"));
    expect(onNext).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "film");
  });

  it("has no file picker where nothing can start from footage", () => {
    render(<HomePage saves={[]} onOpen={vi.fn()} onNew={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Choose files" })).toBeNull();
  });
});
