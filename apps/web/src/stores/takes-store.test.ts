import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTakeLines, buildTranscript, resolveTakeBoard, type TakeLine } from "@openreel/core";
import { memoryTakesStorage, type TakesStorage } from "../services/takes/storage";
import { undoAgentTakeChange } from "../services/takes/bridge";
import { useProjectStore } from "./project-store";
import { createTakesStore, getTakesStore } from "./takes-store";

const say = (text: string, at: number) => ({
  id: text + at,
  text,
  startTime: at,
  endTime: at + 2,
  words: text.split(" ").map((word, i, all) => ({
    text: word,
    startTime: at + (i * 2) / all.length,
    endTime: at + ((i + 1) * 2) / all.length,
  })),
});

const lines: TakeLine[] = buildTakeLines([
  {
    mediaId: "m",
    mediaHash: "H",
    mediaName: "a.mp4",
    duration: 30,
    words: buildTranscript([
      say("This is the first line.", 0),
      say("This is the first line.", 4),
      say("Now the second one begins.", 8),
    ]).words,
  },
]);
const [first, second] = lines;

const shown = (projectId: string, store = getTakesStore()) => resolveTakeBoard(lines, store.getState().boards[projectId]);

describe("takes store", () => {
  it("saves each project's choices and reads them back in a new session", async () => {
    const values = new Map<string, string>();
    const session = createTakesStore(memoryTakesStorage(values));
    await session.getState().choose("p1", lines, first.takes[0].id, "manual");
    await session.getState().move("p1", lines, second.id, 0, "manual");

    const later = createTakesStore(memoryTakesStorage(values));
    await later.getState().load("p1");
    expect(shown("p1", later).map((line) => line.id)).toEqual([second.id, first.id]);
    expect(shown("p1", later)[1]).toMatchObject({ chosenBy: "manual", chosen: { id: first.takes[0].id } });
    await later.getState().load("p2");
    expect(later.getState().boards.p2.choices).toEqual([]);
  });

  it("applies changes made before the saved board has loaded on top of it", async () => {
    const values = new Map<string, string>();
    await createTakesStore(memoryTakesStorage(values)).getState().choose("p1", lines, first.takes[0].id, "manual");
    const later = createTakesStore(memoryTakesStorage(values));
    const results = await Promise.all([
      later.getState().choose("p1", lines, first.takes[1].id, "agent"),
      later.getState().move("p1", lines, second.id, 0, "agent"),
    ]);
    expect(results.map((result) => result.ok)).toEqual([false, true]);
    expect(shown("p1", later)[1].chosen.id).toBe(first.takes[0].id);
  });

  it("never overwrites saved choices it could not read", async () => {
    const put = vi.fn();
    const broken: TakesStorage = { get: async () => Promise.reject(new Error("blocked")), put };
    const store = createTakesStore(broken);
    await expect(store.getState().choose("p1", lines, first.takes[0].id, "manual")).rejects.toThrow("blocked");
    expect(put).not.toHaveBeenCalled();
  });

  it("keeps the choice for the session and says so when it cannot be written", async () => {
    const store = createTakesStore({ get: async () => undefined, put: async () => Promise.reject(new Error("full")) });
    await store.getState().choose("p1", lines, first.takes[0].id, "manual");
    expect(store.getState().unsaved.p1).toBe(true);
    expect(shown("p1", store)[0].chosenBy).toBe("manual");
  });
});

describe("the manual lock and undo", () => {
  beforeEach(() => {
    useProjectStore.getState().createNewProject();
  });

  it("is untouched by the project's undo and redo", async () => {
    const projectId = useProjectStore.getState().project.id;
    await useProjectStore.getState().addMarker(1, "Before");
    await getTakesStore().getState().choose(projectId, lines, first.takes[0].id, "manual");
    await getTakesStore().getState().move(projectId, lines, second.id, 0, "manual");
    await useProjectStore.getState().addMarker(2, "After");
    const board = getTakesStore().getState().boards[projectId];
    const historyLength = useProjectStore.getState().actionHistory.getUndoStackSize();
    expect(historyLength).toBe(2);

    // Undo everything the project history holds, then redo it.
    while (useProjectStore.getState().canUndo()) await useProjectStore.getState().undo();
    expect(useProjectStore.getState().project.timeline.markers).toEqual([]);
    expect(getTakesStore().getState().boards[projectId]).toBe(board);
    while (useProjectStore.getState().canRedo()) await useProjectStore.getState().redo();
    expect(getTakesStore().getState().boards[projectId]).toBe(board);
  });

  it("makes the bridge refuse to undo a manual take choice", async () => {
    const projectId = useProjectStore.getState().project.id;
    await getTakesStore().getState().choose(projectId, lines, first.takes[0].id, "manual");
    expect(await undoAgentTakeChange()).toEqual({ ok: false, reason: "manual" });
    expect(shown(projectId)[0]).toMatchObject({ chosenBy: "manual", chosen: { id: first.takes[0].id } });
  });

  it("lets the bridge undo the agent's change and nothing made by hand before it", async () => {
    const projectId = useProjectStore.getState().project.id;
    await getTakesStore().getState().choose(projectId, lines, first.takes[0].id, "manual");
    await getTakesStore().getState().move(projectId, lines, second.id, 0, "agent");
    expect((await undoAgentTakeChange()).ok).toBe(true);
    expect(shown(projectId).map((line) => line.id)).toEqual([first.id, second.id]);
    expect(await undoAgentTakeChange()).toEqual({ ok: false, reason: "manual" });
  });
});
