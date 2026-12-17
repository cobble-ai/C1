import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Screenshots for the UI review (prompt 8, part 3), at 1440×900. Not a pass/fail test: it records what a person sees.
 *   SHOTS=before|after pnpm exec playwright test -c playwright.audit.config.ts e2e/cobble-ui-shots.spec.ts
 */
const phase = process.env.SHOTS ?? "before";
const dir = fileURLToPath(new URL(`../../../docs/ui/p8/${phase}/`, import.meta.url));
mkdirSync(dir, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: `${dir}${name}.png` });
type Hook = { __openreelE2E: Record<string, { getState(): any }> };
const select = (page: Page, item: { type: string; id: string; trackId?: string }) =>
  page.evaluate((value) => (window as unknown as Hook).__openreelE2E.ui.getState().select(value), item);

test.use({ viewport: { width: 1440, height: 900 } });

test("screenshots of each state", async ({ page }) => {
  test.setTimeout(240_000);
  // Home, on a fresh browser.
  await page.goto("/");
  await page.waitForTimeout(2_500);
  await shot(page, "01-home");

  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  await page.evaluate(async () => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items[0];
    const words = ["The", "camera", "has", "a", "bright", "screen.", "It", "lasts", "nine", "hours."].map((text, index) => ({ text, start: 0.2 + index * 0.35, end: 0.5 + index * 0.35 }));
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
  });
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    await page.waitForTimeout(1_500);
    await shot(page, "02-loaded-cut");

    const agent = companion.mcp("shots");
    await agent.call("edit_captions", { style: "bold", wordsPerCaption: 2 });
    await agent.call("place_overlay_template", { template: "counting-number", start: 0.5, duration: 2, params: { to: 23, label: "users" } });
    await page.waitForTimeout(1_000);
    await shot(page, "03-captions-and-overlay");

    const state = await page.evaluate(() => {
      const { project } = (window as unknown as Hook).__openreelE2E.project.getState();
      const clipTrack = project.timeline.tracks.find((track: any) => track.clips.length);
      return {
        clip: clipTrack ? { id: clipTrack.clips[0].id, trackId: clipTrack.id } : null,
        subtitle: project.timeline.subtitles?.[0]?.id ?? null,
        overlay: project.codeOverlays?.[0]?.id ?? null,
      };
    });
    if (state.clip) {
      await select(page, { type: "clip", ...state.clip });
      await page.waitForTimeout(800);
      await shot(page, "04-inspector-clip");
    }
    if (state.subtitle) {
      await select(page, { type: "subtitle", id: state.subtitle });
      await page.waitForTimeout(800);
      await shot(page, "05-inspector-caption");
    }
    if (state.overlay) {
      await select(page, { type: "motion-instance", id: state.overlay });
      await page.waitForTimeout(800);
      await shot(page, "06-inspector-overlay");
    }
    await agent.call("create_variations", { variations: [{ spec: "Opens with a question", name: "Question hook" }, { spec: "Faster pace", name: "Faster" }] });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cobble:variations")));
    await page.waitForTimeout(2_000);
    await shot(page, "07-variations");
    await page.keyboard.press("Escape");
    // The agent panel, if this build has one.
    const panel = page.getByTestId("agent-panel-open");
    if (await panel.count()) {
      await panel.click();
      await page.waitForTimeout(800);
      await shot(page, "08-agent-panel");
    }
  } finally {
    await companion.close();
  }
});
