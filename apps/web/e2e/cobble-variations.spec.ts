import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion, type Companion } from "./cobble-bridge";

async function start(page: Page): Promise<Companion> {
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  // What transcribing the clip would give.
  await page.evaluate(async () => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items[0];
    const words = ["The", "camera", "has", "a", "bright", "screen."].map((text, index) => ({ text, start: 0.2 + index * 0.4, end: 0.5 + index * 0.4 }));
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
  });
  const companion = await startCompanion(page, port);
  await expectPaired(page);
  // The Variations view opens by itself only when nobody has touched the editor for a moment.
  await page.waitForTimeout(3_200);
  return companion;
}

/** Every byte of a version that a viewer or an export could see. */
const cutOf = (page: Page, id: string) => page.evaluate(async (versionId) => {
  const { projectOfVersion } = await import("/src/agent-bridge/version-timeline.ts" as string);
  const { mediaLibrary: _media, modifiedAt: _modified, cutVersions: _cuts, ...rest } = projectOfVersion(versionId);
  return JSON.stringify(rest);
}, id);

const openProject = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const { timeline, textClips, codeOverlays } = useProjectStore.getState().project;
  return JSON.stringify({ timeline, textClips, codeOverlays });
});

test("four agents build four variations at once: nothing leaks, main is untouched, and the exports are named", async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const companion = await start(page);
  try {
    const lead = companion.mcp("lead");
    expect(await lead.call("edit_captions", { style: "bold", wordsPerCaption: 2 })).toMatch(/^Done/);
    const mainBefore = await cutOf(page, "v1");
    const screenBefore = await openProject(page);

    const made = await lead.call("create_variations", { variations: [
      { spec: "Opens with a question", name: "Question hook" },
      { spec: "Opens with a bold claim", name: "Bold claim" },
      { spec: "Faster pace", name: "Faster" },
      { spec: "Bigger captions", name: "Big captions" },
    ] });
    expect(made).toMatch(/^Done\. Created 4 variations/);
    for (const id of ["v2", "v3", "v4", "v5"]) expect(made).toContain(id);
    // It opens by itself when the person's hands are off.
    const view = page.getByTestId("variations-view");
    await expect(view).toBeVisible();
    await expect(view.getByTestId("variation-card")).toHaveCount(5);

    // An edit that does not say which version could land in main, so it is refused.
    expect(await lead.call("edit_pace", { factor: 1.5 })).toMatch(/^Not done.*versionId/);

    const work: Array<[string, Array<[string, Record<string, unknown>]>]> = [
      ["v2", [["read_timeline", {}], ["edit_opening", { opening: "Is your screen too dim?" }], ["read_frames", { times: [0.5] }], ["read_timeline", {}]]],
      ["v3", [["read_timeline", {}], ["edit_opening", { opening: "This screen beats the sun." }], ["read_frames", { times: [0.5] }], ["read_timeline", {}]]],
      ["v4", [["read_timeline", {}], ["edit_pace", { factor: 1.25 }], ["read_frames", { times: [0.5] }], ["read_timeline", {}]]],
      ["v5", [["read_timeline", {}], ["edit_captions", { size: 90 }], ["read_frames", { times: [0.5] }], ["read_timeline", {}]]],
    ];
    const replies = await Promise.all(work.map(async ([versionId, calls]) => {
      const mcp = companion.mcp(`helper-${versionId}`);
      const out: string[] = [];
      for (const [tool, args] of calls) out.push(await mcp.call(tool, { ...args, versionId }));
      return out;
    }));
    for (const [, edit, frame] of replies) {
      expect(edit).toMatch(/^Done/);
      expect(frame).toContain("[image");
    }
    // Each helper reads back its own version and no one else's.
    expect(replies[0][3]).toContain("Is your screen too dim?");
    expect(replies[0][3]).not.toContain("beats the sun");
    expect(replies[1][3]).toContain("This screen beats the sun.");
    expect(replies[2][3]).not.toContain("too dim");
    expect(replies[3][3]).not.toContain("beats the sun");

    // Main: byte for byte what it was, and still what is on screen.
    expect(await cutOf(page, "v1")).toBe(mainBefore);
    expect(await openProject(page)).toBe(screenBefore);

    const [v2, v3, v4, v5] = await Promise.all(["v2", "v3", "v4", "v5"].map((id) => cutOf(page, id)));
    const parts = (json: string) => JSON.parse(json) as { timeline: any; textClips: any[] };
    // The clips of each track that has some. (A hook's title makes a Titles track in that version only: a new project has only Main.)
    const clips = (json: string) => parts(json).timeline.tracks.filter((track: any) => track.clips.length).map((track: any) => track.clips.map((clip: any) => ({ ...clip, speed: clip.speed ?? 1 })));
    const cues = (json: string) => parts(json).timeline.subtitles;
    for (const json of [v2, v3]) {
      expect(clips(json)).toEqual(clips(mainBefore));
      expect(cues(json)).toEqual(cues(mainBefore));
      expect(parts(json).textClips).toHaveLength(1);
    }
    expect(parts(v4).textClips).toHaveLength(0);
    expect(cues(v4).map((cue: any) => cue.text)).toEqual(cues(mainBefore).map((cue: any) => cue.text));
    expect(clips(v4)).not.toEqual(clips(mainBefore));
    expect(clips(v5)).toEqual(clips(mainBefore));
    expect(cues(v5).map((cue: any) => [cue.text, cue.startTime])).toEqual(cues(mainBefore).map((cue: any) => [cue.text, cue.startTime]));
    expect(cues(v5)[0].style.fontSize).toBe(90);

    // Undo belongs to its own version, also when two undo at once.
    const a = companion.mcp("helper-v2");
    const b = companion.mcp("helper-v4");
    const undone = await Promise.all([a.call("undo", { versionId: "v2" }), b.call("undo", { versionId: "v4" })]);
    for (const reply of undone) expect(reply).toMatch(/^Done/);
    expect(clips(await cutOf(page, "v4"))).toEqual(clips(mainBefore));
    expect(parts(await cutOf(page, "v2")).textClips).toHaveLength(0);
    expect(await cutOf(page, "v3")).toBe(v3);
    expect(await cutOf(page, "v5")).toBe(v5);
    expect(await cutOf(page, "v1")).toBe(mainBefore);
    await Promise.all([a.call("redo", { versionId: "v2" }), b.call("redo", { versionId: "v4" })]);
    expect(await cutOf(page, "v2")).toBe(v2);
    expect(await cutOf(page, "v4")).toBe(v4);

    // The cards say what differs, in one line, and loop their opening.
    const card = (id: string) => view.locator(`[data-version-id="${id}"]`);
    await expect(card("v2").getByTestId("variation-difference")).toHaveText("Opens with “Is your screen too dim?”");
    await expect(card("v3").getByTestId("variation-difference")).toHaveText("Opens with “This screen beats the sun.”");
    await expect(card("v4").getByTestId("variation-difference")).toContainText(/^[\d.]+ s, was [\d.]+ s$/);
    await expect(card("v5").getByTestId("variation-difference")).toContainText("Captions bigger (90, was");
    for (const id of ["v1", "v2", "v3", "v4", "v5"]) await expect(card(id).getByTestId("variation-opening")).toHaveAttribute("data-frames", /^(2\d|30)$/, { timeout: 60_000 });
    const picture = (id: string) => card(id).getByTestId("variation-opening").evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL("image/jpeg", 0.4));
    const first = await picture("v1");
    await expect.poll(() => picture("v1"), { timeout: 5_000 }).not.toBe(first);
    expect(await cutOf(page, "v1")).toBe(mainBefore);

    // Export selected: the four variations, with the existing names.
    const downloads: Array<{ name: string; bytes: Buffer }> = [];
    page.on("download", (download) => void download.path().then((path) => downloads.push({ name: download.suggestedFilename(), bytes: readFileSync(path) })));
    await view.getByTestId("variations-export").click();
    await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(5);
    const videos = downloads.filter((file) => file.name.endsWith(".mp4"));
    expect(videos.map((file) => file.name.replace(/^.*?-(v\d)/, "$1")).sort()).toEqual(["v2-question-hook.mp4", "v3-bold-claim.mp4", "v4-faster.mp4", "v5-big-captions.mp4"]);
    for (const file of videos) expect(file.bytes.subarray(4, 8).toString("ascii"), file.name).toBe("ftyp");
    expect(new Set(videos.map((file) => file.bytes.toString("base64"))).size).toBe(4);
    expect(await cutOf(page, "v1")).toBe(mainBefore);
    expect(errors).toEqual([]);
  } finally {
    await companion.close();
  }
});

test("a card can be played, made main, and deleted, and the editor's keys do nothing behind the view", async ({ page }) => {
  test.setTimeout(180_000);
  const companion = await start(page);
  try {
    const lead = companion.mcp("lead");
    await lead.call("create_variations", { variations: [{ spec: "Short", name: "Short" }, { spec: "Titled", name: "Titled" }] });
    await lead.call("edit_opening", { opening: "Hello there", versionId: "v3" });
    const view = page.getByTestId("variations-view");
    await expect(view).toBeVisible();
    const card = (id: string) => view.locator(`[data-version-id="${id}"]`);
    const state = () => page.evaluate(async () => {
      const { useVersions } = await import("/src/stores/versions-store.ts" as string);
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const { set } = useVersions.getState();
      return { main: set.mainId, current: set.currentId, ids: set.versions.map((v: { id: string }) => v.id), playing: useTimelineStore.getState().playbackState };
    });
    const before = await openProject(page);
    await page.keyboard.press("Meta+a");
    await page.keyboard.press("Backspace");
    expect(await openProject(page)).toBe(before);

    // From the start, wherever the playhead was.
    const playhead = () => page.evaluate(async () => (await import("/src/stores/timeline-store.ts" as string)).useTimelineStore.getState().playheadPosition as number);
    await page.evaluate(async () => (await import("/src/stores/timeline-store.ts" as string)).useTimelineStore.getState().seekTo(4));
    await page.waitForTimeout(800);
    await card("v3").getByRole("button", { name: "Play it all" }).click();
    await expect.poll(playhead).toBeLessThan(3);
    await expect.poll(playhead, { timeout: 5_000 }).toBeGreaterThan(0.1);
    expect(await playhead()).toBeLessThan(3);
    await expect(view).toBeHidden();
    await expect.poll(async () => (await state()).playing).toBe("playing");
    expect(await state()).toMatchObject({ main: "v1", current: "v3" });

    await page.getByTestId("version-picker").click();
    await page.getByTestId("open-variations").click();
    expect((await state()).playing).not.toBe("playing");
    await card("v3").getByRole("button", { name: "Make main" }).click();
    expect(await state()).toMatchObject({ main: "v3", current: "v3" });
    await card("v1").getByRole("button", { name: "Delete", exact: true }).click();
    await card("v1").getByRole("button", { name: "Keep it" }).click();
    await card("v1").getByRole("button", { name: "Delete", exact: true }).click();
    await card("v1").getByTestId("variation-delete-confirm").click();
    expect((await state()).ids).toEqual(["v2", "v3"]);
    await page.keyboard.press("Escape");
    await expect(view).toBeHidden();
    expect(JSON.parse(await openProject(page)).textClips).toHaveLength(1);
  } finally {
    await companion.close();
  }
});
