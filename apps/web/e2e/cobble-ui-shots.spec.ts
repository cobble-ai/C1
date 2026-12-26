import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));

/**
 * Screenshots for the UI review (prompt 8, part 3), at 1440×900. Not a pass/fail test: it records what a person sees.
 *   SHOTS=before|after|after2 pnpm exec playwright test -c playwright.audit.config.ts e2e/cobble-ui-shots.spec.ts
 */
const phase = process.env.SHOTS;
// Without SHOTS (an ordinary test run) the pictures go to a temporary folder, so the reviewed ones stay as they are.
const dir = phase ? fileURLToPath(new URL(`../../../docs/ui/p8/${phase}/`, import.meta.url)) : `${mkdtempSync(join(tmpdir(), "cobble-ui-shots-"))}/`;
mkdirSync(dir, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: `${dir}${name}.png` });
type Hook = { __openreelE2E: Record<string, { getState(): any }> };
// The Media card's header switches between the media and the lines (the clips of each spoken line).
const mediaView = (page: Page, view: "lines" | "all") => page.getByTestId(`media-${view}`).click();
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
    // Zoom in with the playhead part way along: the playhead must stay in view.
    await page.evaluate(() => {
      const { timeline } = (window as unknown as Hook).__openreelE2E;
      timeline.getState().seekTo(3);
      timeline.getState().setZoom(Math.max(timeline.getState().pixelsPerSecond * 4, 160));
    });
    await page.waitForTimeout(600);
    await shot(page, "03b-timeline-zoomed");
    await page.evaluate(() => (window as unknown as Hook).__openreelE2E.timeline.getState().seekTo(0));
    // Back to the fitted zoom the project opened with.
    await page.evaluate(() => {
      const { timeline, project } = (window as unknown as Hook).__openreelE2E;
      timeline.getState().zoomToFit(project.getState().getTimelineDuration());
    });

    // The Footage panel: a line said three times, then one said once. The cached transcript is put back afterwards.
    const saved = await page.evaluate(async () => {
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const store = getSourceTranscriptStore();
      const before = store.getState().entries;
      const [id] = Object.keys(before);
      const said = ["The camera has a", "The camera has a bright screen.", "The camera has a bright screen.", "It lasts nine hours."];
      const words: Array<{ text: string; start: number; end: number }> = [];
      let at = 0.1;
      for (const line of said) {
        for (const text of line.split(" ")) { words.push({ text, start: at, end: at + 0.22 }); at += 0.25; }
        at += 0.6;
      }
      (window as unknown as { __shotsEntries?: unknown }).__shotsEntries = before;
      store.setState({ refreshAll: async () => undefined, entries: { ...before, [id]: { ...before[id], transcript: { words } } } });
      return id;
    });
    await mediaView(page, "lines");
    await expect(page.getByTestId("take-line").first()).toBeVisible();
    await page.getByTestId("take").nth(1).hover();
    await page.waitForTimeout(800);
    await shot(page, "02b-footage-panel");
    await page.mouse.move(700, 300);
    await mediaView(page, "all");
    await page.evaluate(async (id) => {
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const before = (window as unknown as { __shotsEntries: Record<string, unknown> }).__shotsEntries;
      getSourceTranscriptStore().setState({ entries: { ...before, [id]: before[id] } });
    }, saved);

    if (state.clip) {
      await agent.call("edit_fades", { clipId: state.clip.id, fadeIn: 0.5, fadeOut: 0.8 });
      await select(page, { type: "clip", ...state.clip });
      await page.waitForTimeout(800);
      await shot(page, "04-inspector-clip");
      // The rest of the clip inspector, scrolled to the fades.
      await page.getByTestId("inspector-volume").getByRole("button", { name: "Volume and fades" }).click();
      await page.getByTestId("inspector-fades").scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await shot(page, "04b-inspector-clip-fades");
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
    const made = await agent.call("create_variations", { variations: [{ spec: "Opens with a question", name: "Question hook" }, { spec: "Faster pace", name: "Faster" }] });
    const ids = [...made.matchAll(/^(\S+) “([^”]+)”/gm)].map((match) => match[1]);
    // One real change per variation, so "what differs" has something to say.
    await agent.call("edit_pace", { factor: 1.2, versionId: ids[1] });
    await agent.call("edit_opening", { opening: "Is this the best screen you can buy?", versionId: ids[0] });
    await agent.call("switch_version", { versionId: ids[1] });
    await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState());
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window as unknown as Hook).__openreelE2E.ui.getState().clearSelection());
    await page.waitForTimeout(1_000);
    await shot(page, "08-inspector-version");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cobble:variations")));
    await page.waitForTimeout(2_000);
    await shot(page, "07-variations");
    await page.keyboard.press("Escape");
    // The agent panel while a request is running, with a stand-in CLI that looks at the timeline and then waits.
    const work = mkdtempSync(join(tmpdir(), "cobble-shots-"));
    const sessionFile = join(work, "session.json");
    writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
    const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE } });
    try {
      await runs.check();
      const panel = page.getByTestId("agent-panel");
      await panel.getByTestId("agent-panel-mode").click();
      await panel.getByTestId("agent-panel-mode-agent").click();
      await expect(panel.getByTestId("agent-panel-mode")).toHaveAttribute("data-value", "agent");
      await panel.getByTestId("agent-panel-input").fill("call read_timeline {}\nsleep 60000");
      await panel.getByTestId("agent-panel-send").click();
      await expect(panel.getByTestId("agent-card").last().getByTestId("agent-work-label")).toContainText("Looking at the timeline", { timeout: 30_000 });
      await page.waitForTimeout(1_500);
      await shot(page, "09-agent-panel-running");
      await panel.getByTestId("agent-panel-stop").click();
    } finally {
      runs.stopAll();
      rmSync(work, { recursive: true, force: true });
    }
  } finally {
    await companion.close();
  }
});
