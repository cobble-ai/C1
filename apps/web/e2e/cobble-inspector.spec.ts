import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * The inspector and the agent tools reach the same edits. Each control is driven in the real editor, and the
 * agent tool of the same name is read back to prove it saw the change (and the other way round).
 */
type Hook = { __openreelE2E: Record<string, { getState(): any }> };
const select = (page: Page, item: { type: string; id: string; trackId?: string }) =>
  page.evaluate((value) => (window as unknown as Hook).__openreelE2E.ui.getState().select(value), item);

test.use({ viewport: { width: 1440, height: 900 } });

test("every inspector control and its agent tool change the same thing", async ({ page }) => {
  test.setTimeout(240_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  await page.evaluate(async () => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items[0];
    const words = ["The", "camera", "has", "a", "bright", "screen."].map((text, index) => ({ text, start: 0.2 + index * 0.4, end: 0.5 + index * 0.4 }));
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
  });
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    const agent = companion.mcp("inspector");
    const timeline = () => agent.call("read_timeline");

    // Clip: the inspector shows trim, speed, volume and fades, and no ids.
    const clip = await page.evaluate(() => {
      const { project } = (window as unknown as Hook).__openreelE2E.project.getState();
      const track = project.timeline.tracks.find((item: any) => item.clips.length);
      return { id: track.clips[0].id as string, trackId: track.id as string };
    });
    await select(page, { type: "clip", ...clip });
    const inspector = page.getByTestId("cobble-clip-inspector");
    await expect(inspector).toBeVisible();
    for (const name of ["Trim", "Speed", "Volume and fades"]) await expect(inspector.getByRole("region", { name })).toBeVisible();
    await expect(inspector.getByRole("group", { name: "Fades" })).toBeVisible();
    await expect(inspector).not.toContainText(clip.id);
    // The fades can be scrolled into view, and then nothing below the inspector (the agent panel or strip) covers them.
    const fadeOut = inspector.getByLabel("Fade out");
    await fadeOut.scrollIntoViewIfNeeded();
    const covered = await fadeOut.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return !(top && (element === top || element.contains(top) || top.contains(element)));
    });
    expect(covered, "the Fade out slider is covered").toBe(false);

    // Control -> tool: the fade slider, then the agent reads it.
    await inspector.getByLabel("Fade in").fill("1");
    await inspector.getByLabel("Fade in").dispatchEvent("pointerup");
    await expect.poll(timeline, { timeout: 10_000 }).toMatch(/sound fades in over 1s/);
    // Tool -> control: the agent sets a fade out and the inspector shows it.
    expect(await agent.call("edit_fades", { clipId: clip.id, fadeOut: 0.8 })).toMatch(/^Done/);
    await expect(inspector.getByLabel("Fade out")).toHaveValue("0.8");
    expect(await agent.call("edit_fades", { clipId: clip.id, fadeIn: 99 })).toMatch(/^(Not done|Input validation error)/);

    // Speed: the preset button calls edit_speed.
    await inspector.getByRole("radio", { name: "2×" }).click();
    await expect.poll(timeline, { timeout: 10_000 }).toMatch(/speed 2/);

    // Captions: position, through the tool, shows in the inspector.
    expect(await agent.call("edit_captions", { style: "bold", wordsPerCaption: 2 })).toMatch(/^Done/);
    expect(await agent.call("edit_captions", { position: "top" })).toMatch(/^Done/);
    const cue = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.timeline.subtitles[0].id as string);
    await select(page, { type: "subtitle", id: cue });
    const captions = page.getByTestId("cobble-caption-inspector");
    await expect(captions.getByRole("radio", { name: "Top" })).toHaveAttribute("aria-checked", "true");
    await captions.getByRole("radio", { name: "Bottom" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.timeline.subtitles.every((item: any) => item.style.position === "bottom"))).toBe(true);
    await expect(page.getByTestId("lane-captions")).toBeVisible();

    // Motion graphic: its parameters in the inspector change what the agent reads back.
    expect(await agent.call("place_overlay_template", { template: "counting-number", start: 0.5, duration: 2, params: { to: 23, label: "users" } })).toMatch(/^Done/);
    const overlay = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.codeOverlays[0].id as string);
    await select(page, { type: "motion-instance", id: overlay });
    const motion = page.getByTestId("cobble-overlay-inspector");
    await expect(motion.getByTestId("inspector-overlay-preview")).toBeVisible();
    await motion.getByLabel("To").fill("40");
    await motion.getByLabel("To").blur();
    await expect.poll(() => agent.call("list_code_overlays"), { timeout: 10_000 }).toMatch(/"to":40/);
    await expect(page.getByTestId("lane-motion")).toBeVisible();

    // Nothing selected: the project and its captions, and what to do.
    await page.evaluate(() => (window as unknown as Hook).__openreelE2E.ui.getState().clearSelection());
    const project = page.getByTestId("cobble-project-inspector");
    await expect(project).toBeVisible();
    await expect(project.getByRole("button", { name: "Project" })).toHaveAttribute("aria-expanded", "true");
    await expect(project.getByRole("button", { name: "Captions" })).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("panel-empty")).toContainText("Click a clip");
  } finally {
    await companion.close();
  }
});

test("the agent strip never shows a token", async ({ page }) => {
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const chip = page.getByTestId("agent-bridge-chip");
  await expect(chip).toBeVisible();
  const token = (await chip.locator("code").first().textContent() ?? "").trim();
  expect(token.length).toBeGreaterThan(16);
  // The token is in the DOM only for the companion's own handshake; it is not on screen.
  await expect(chip.getByText(token, { exact: false }).first()).toHaveClass(/sr-only/);
  for (const text of ["Show token", "New token"]) await expect(chip.getByText(text)).toHaveCount(0);
  await chip.getByRole("button", { name: "Connect an agent" }).click();
  await expect(page.getByText("Copy connect command")).toBeVisible();
  await expect(page.getByText(token, { exact: false })).toHaveCount(1);
});
