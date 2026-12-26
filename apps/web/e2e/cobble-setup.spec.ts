import { expect, test, type Page } from "@playwright/test";
import { openEditor, readState } from "./helpers";
import { backToEditor, openVideo, videoMenu } from "./home-doors";

/** Setting Cobble up, and coming back the next day. */

type Hook = { __openreelE2E: { project: { getState(): { project: { id: string; name: string; mediaLibrary: { items: Array<{ id: string; name: string; isPlaceholder?: boolean; blob?: Blob | null }> } }; forceSave(): Promise<void> } } } };
const project = (page: Page) => page.evaluate(() => {
  const { project: open } = (window as unknown as Hook).__openreelE2E.project.getState();
  return { id: open.id, name: open.name, media: open.mediaLibrary.items.map((item) => ({ id: item.id, name: item.name, ready: Boolean(item.blob) && !item.isPlaceholder })) };
});
const save = (page: Page) => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().forceSave());
const clips = async (page: Page) => (await readState(page)).tracks.flatMap((track) => track.clips);

async function comeBack(page: Page): Promise<void> {
  await save(page);
  await page.goto("/");
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
}

test("the projects page opens on launch, and a project can be opened, renamed, duplicated and deleted", async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page);
  const original = await project(page);
  const length = (await clips(page))[0].duration;
  // Let the preview draw, so there is a picture to show.
  await page.waitForTimeout(1_500);
  await comeBack(page);

  const cards = page.getByTestId("project-card");
  await expect(cards).toHaveCount(1);
  // Prompt 30: Home gives it a name from its clip, never "New Project", and says what to do next.
  await expect(cards.first()).not.toContainText(original.name);
  await expect(cards.first()).toContainText("Finish the cut");
  await expect(cards.first().getByTestId("project-next")).toHaveAttribute("title", /Today/);
  await expect(cards.first().locator("img")).toBeVisible();

  await videoMenu(page, "", "Rename");
  await page.getByLabel("Video name").fill("Launch reel");
  await page.getByLabel("Video name").press("Enter");
  await expect(cards.first()).toContainText("Launch reel");

  await videoMenu(page, "Launch reel", "Duplicate");
  await expect(cards).toHaveCount(2);
  const copy = cards.filter({ hasText: "Launch reel copy" });
  await videoMenu(page, "Launch reel copy", "Open");
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  const opened = await project(page);
  expect(opened.name).toBe("Launch reel copy");
  expect(opened.id).not.toBe(original.id);
  expect(opened.media.map((item) => item.name)).toEqual(original.media.map((item) => item.name));
  expect(opened.media.every((item) => item.ready)).toBe(true);
  expect(opened.media[0].id).not.toBe(original.media[0].id);
  expect((await clips(page))[0].duration).toBeCloseTo(length, 2);

  // From the editor, back to the list. The open project cannot be deleted; the other one can, after asking.
  // All projects is in the projects sidebar, folded by default.
  await page.getByTestId("toggle-projects-nav").click();
  await page.getByTestId("open-projects").click();
  await copy.getByTestId("project-more").click();
  await expect(copy.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(copy.getByRole("menuitem", { name: "Delete" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const first = cards.filter({ hasNotText: "copy" });
  await first.getByTestId("project-more").click();
  await first.getByRole("menuitem", { name: "Delete" }).click();
  await expect(cards).toHaveCount(2);
  await first.getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByTestId("project-delete-confirm")).toHaveCount(0);
  await first.getByTestId("project-more").click();
  await first.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByTestId("project-delete-confirm").click();
  await expect(cards).toHaveCount(1);
  await backToEditor(page);

  // The copy does not need the deleted original's media.
  await comeBack(page);
  await openVideo(page, "");
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  expect((await project(page)).media.every((item) => item.ready)).toBe(true);
});

test("versions are still there the next day, and a new project does not get them", async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page);
  const names = () => page.evaluate(async () => {
    const { useVersions } = await import("/src/stores/versions-store.ts" as string);
    return useVersions.getState().set.versions.map((version: { name: string }) => version.name);
  });
  const before = (await clips(page))[0].duration;
  await page.evaluate(async () => {
    const { forkOntoNewVersion } = await import("/src/agent-bridge/version-timeline.ts" as string);
    forkOntoNewVersion("Shorter");
  });
  await page.evaluate(async () => {
    const store = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState();
    const clip = store.project.timeline.tracks.flatMap((track: any) => track.clips)[0];
    await store.executeAction({ type: "clip/trim", id: "t", timestamp: Date.now(), params: { clipId: clip.id, outPoint: 1 } });
  });
  expect((await clips(page))[0].duration).toBeCloseTo(1, 1);

  await comeBack(page);
  await openVideo(page, "");
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  await expect.poll(names).toEqual(["Main", "Shorter"]);
  expect((await clips(page))[0].duration).toBeCloseTo(1, 1);
  await page.evaluate(async () => {
    const { switchToVersion } = await import("/src/agent-bridge/version-timeline.ts" as string);
    switchToVersion("v1");
  });
  expect((await clips(page))[0].duration).toBeCloseTo(before, 2);

  await page.evaluate(() => (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().createNewProject("Another"));
  expect(await names()).toEqual(["Main"]);
});
