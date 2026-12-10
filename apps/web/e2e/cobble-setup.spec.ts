import { expect, test, type Page } from "@playwright/test";
import { startBridgeHttp, type BridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort } from "./cobble-bridge";
import { openEditor, readState } from "./helpers";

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
  await expect(cards.first()).toContainText(original.name);
  await expect(cards.first()).toContainText("Edited just now");
  await expect(cards.first().locator("img")).toBeVisible();

  await cards.first().getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("Project name").fill("Launch reel");
  await page.getByLabel("Project name").press("Enter");
  await expect(cards.first()).toContainText("Launch reel");

  await cards.first().getByRole("button", { name: "Duplicate" }).click();
  await expect(cards).toHaveCount(2);
  const copy = cards.filter({ hasText: "Launch reel copy" });
  await copy.getByRole("button", { name: "Open", exact: true }).click();
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  const opened = await project(page);
  expect(opened.name).toBe("Launch reel copy");
  expect(opened.id).not.toBe(original.id);
  expect(opened.media.map((item) => item.name)).toEqual(original.media.map((item) => item.name));
  expect(opened.media.every((item) => item.ready)).toBe(true);
  expect(opened.media[0].id).not.toBe(original.media[0].id);
  expect((await clips(page))[0].duration).toBeCloseTo(length, 2);

  // From the editor, back to the list. The open project cannot be deleted; the other one can, after asking.
  await page.getByTestId("open-projects").click();
  await expect(copy.getByRole("button", { name: "Delete" })).toHaveCount(0);
  const first = cards.filter({ hasNotText: "copy" });
  await first.getByRole("button", { name: "Delete" }).click();
  await expect(cards).toHaveCount(2);
  await first.getByRole("button", { name: "Keep it" }).click();
  await first.getByRole("button", { name: "Delete" }).click();
  await page.getByTestId("project-delete-confirm").click();
  await expect(cards).toHaveCount(1);
  await page.getByRole("button", { name: "Close projects" }).click();

  // The copy does not need the deleted original's media.
  await comeBack(page);
  await cards.first().getByRole("button", { name: "Open", exact: true }).click();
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
  await page.getByTestId("project-card").first().getByRole("button", { name: "Open", exact: true }).click();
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

test("the first-run steps turn green by themselves, and then the screen is gone for good", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto(`/?firstRun=1&bridgePort=${port}`);
  const step = (id: string) => page.getByTestId(`first-run-${id}`);
  await expect(page.getByRole("dialog", { name: "Set up Cobble" })).toBeVisible({ timeout: 30_000 });
  for (const id of ["agent", "skill", "footage"]) await expect(step(id)).toHaveAttribute("data-done", "false");
  for (const [button, command] of [["Claude Code", "claude mcp add"], ["Codex", "codex mcp add"], ["Cursor", "mcpServers"]]) {
    await step("agent").getByRole("button", { name: button }).click();
    await expect(step("agent")).toContainText(command);
  }

  // The companion this page would be paired with under pnpm cobble.
  const token = await page.evaluate(async () => (await import("/src/agent-bridge/client.ts" as string)).getBridgeSnapshot().token as string);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  let http: BridgeHttp | undefined;
  try {
    http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
    await expect(step("agent")).toContainText("Waiting for an agent", { timeout: 15_000 });
    relay.setSkills(["Claude Code"]);
    await expect(step("skill")).toHaveAttribute("data-done", "true");
    relay.agentSeen("one", "Claude Code");
    await expect(step("agent")).toHaveAttribute("data-done", "true");
    await expect(step("agent")).toContainText("Claude Code");
    await expect(step("footage")).toHaveAttribute("data-done", "false");

    await page.getByRole("button", { name: "Open the sample shoot" }).click();
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    await expect(page.getByTestId("first-run")).toBeHidden({ timeout: 15_000 });
    const opened = await project(page);
    expect(opened.media.map((item) => item.name).sort()).toEqual(["broll-battery.mp4", "broll-screen.mp4", "broll-street.mp4", "talking-head.mp4"]);
    expect(await clips(page)).toHaveLength(1);
    // Its words came with it: nothing was transcribed or downloaded.
    const status = await page.evaluate(async () => {
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      return Object.values(getSourceTranscriptStore().getState().entries).map((entry) => (entry as { status: string }).status);
    });
    expect(status).toContain("ready");
    expect(status).not.toContain("transcribing");
  } finally {
    await Promise.race([http?.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }

  await save(page);
  await page.goto("about:blank");
  await page.goto("/?firstRun=1");
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "New project" }).click();
  await expect(page.getByRole("button", { name: /Horizontal/ })).toBeVisible();
  await expect(page.getByTestId("first-run")).toHaveCount(0);
});
