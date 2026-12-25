import { expect, test } from "@playwright/test";
import { showAllFindings } from "./check-kit";
import { importInput, openEditor } from "./helpers";
import { buildCut, LINES, makeShoot, setPlan } from "./plan-shoot";

/**
 * Prompt 21, part 2 and part 3: the founder run's worst moments, on the generated plan shoot (plan-shoot.ts).
 *
 *  1. Captions are in the plan's writing when the transcriber drops capitals and full stops, and no caption runs from
 *     one line into the next. Every Check the cut item says the moment it is about. The app never scrolls itself up.
 *  2. A style note said out loud shows in Your style and can be deleted.
 */

test.describe.configure({ mode: "serial" });

test("captions in the plan's writing, check items at a moment, the app stays put", async ({ page }) => {
  test.setTimeout(300_000);
  const shoot = makeShoot();
  // openShoot's steps, with the transcript as a recogniser often gives it: no capitals, no punctuation.
  await openEditor(page, shoot.talking, "/");
  await importInput(page).setInputFiles([shoot.screen, shoot.broll]);
  await page.getByLabel("Select media screen.mp4").waitFor({ timeout: 90_000 });
  await page.getByLabel("Select media broll.mp4").waitFor({ timeout: 90_000 });
  await page.evaluate(async (words) => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items.find((item: { name: string }) => item.name === "talking.mp4");
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
  }, shoot.words.map((word) => ({ ...word, text: word.text.toLowerCase().replace(/[.,]/g, "") })));
  await setPlan(page, shoot);
  await buildCut(page);

  const { cues, lines } = await page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const project = useProjectStore.getState().project;
    return {
      cues: (project.timeline.subtitles ?? []).map((cue: { text: string; startTime: number; endTime: number }) => ({ text: cue.text, start: cue.startTime, end: cue.endTime })),
      // Each placed line's span on the timeline, from its speech clips.
      lines: Object.values(
        project.timeline.tracks
          .flatMap((track: { clips: Array<{ startTime: number; duration: number; metadata?: Record<string, unknown> }> }) => track.clips)
          .filter((clip: { metadata?: Record<string, unknown> }) => clip.metadata?.planPart === "speech")
          .reduce((spans: Record<string, { start: number; end: number }>, clip: { startTime: number; duration: number; metadata?: Record<string, unknown> }) => {
            const id = String(clip.metadata?.planLineId);
            const span = spans[id] ?? { start: Infinity, end: -Infinity };
            spans[id] = { start: Math.min(span.start, clip.startTime), end: Math.max(span.end, clip.startTime + clip.duration) };
            return spans;
          }, {}),
      ) as Array<{ start: number; end: number }>,
    };
  });
  const said = LINES.filter((line) => line.filmed).map((line) => line.text);
  // Every filmed line reads as the plan wrote it, capitals and full stop included.
  expect(cues.map((cue) => cue.text).join(" ")).toBe(said.join(" "));
  // No cue starts in one line and ends in the next.
  const spans = lines;
  expect(spans.length).toBeGreaterThan(0);
  for (const cue of cues) {
    expect(spans.some((span) => cue.start >= span.start - 0.05 && cue.end <= span.end + 0.05), `"${cue.text}" stays inside one line`).toBe(true);
  }

  // Check the cut: an item about a moment in the cut says when (a line never filmed has no moment).
  await page.getByTestId("plan-check-button").click();
  await expect(page.getByTestId("check-item").first()).toBeVisible();
  await showAllFindings(page);
  const at = page.getByTestId("check-item-at");
  await expect(at.first()).toBeVisible();
  for (const text of await at.allTextContents()) expect(text).toMatch(/^\d+:\d{2}\.\d$/);

  // Nothing scrolled the app: the top bar is still at the top of the window.
  const scrolled = await page.evaluate(() => [document.scrollingElement?.scrollTop ?? 0, document.getElementById("root")?.scrollTop ?? 0, (document.getElementById("root")?.firstElementChild as HTMLElement | null)?.scrollTop ?? 0]);
  expect(scrolled).toEqual([0, 0, 0]);
});

test("a style note said out loud shows in Your style and can be deleted", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-profile", JSON.stringify({ state: { name: "Sam", makes: ["talking"], cadence: "weekly", firstRunDone: true, firstRunStep: "welcome", connectSkipped: true, updatedAt: 1 }, version: 1 }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/home");
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  const id = await page.evaluate(async () => {
    const { noteSaid } = await import("/src/services/style-notes.ts" as string);
    noteSaid("always keep my pauses in");
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    useProjectStore.getState().createNewProject("Notes test");
    await useProjectStore.getState().forceSave();
    return useProjectStore.getState().project.id as string;
  });
  await page.evaluate((next) => { location.hash = next; }, `#/project/${id}/script`);
  await page.getByTestId("script-sidebar-open").click();
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-style").click();
  const notes = page.getByTestId("style-note");
  await expect(notes).toHaveCount(1);
  await expect(notes.first()).toContainText("Always keep my pauses in.");
  await notes.first().getByTestId("style-note-delete").click();
  await expect(notes).toHaveCount(0);
  // Deleted for good: saying it again does not bring it back.
  expect(await page.evaluate(async () => {
    const { noteSaid, styleNotes } = await import("/src/services/style-notes.ts" as string);
    noteSaid("always keep my pauses in");
    return styleNotes().length;
  })).toBe(0);
});
