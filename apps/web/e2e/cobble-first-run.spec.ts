import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { startBridgeHttp, type BridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { AGENT_HEADER, AGENT_PATH, CLIENT_HEADER } from "../../../packages/agent-bridge/src/protocol";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort, Mcp } from "./cobble-bridge";

/**
 * The first-run tutorial: connect the agent, open the sample, make a first cut. Each step turns green by itself,
 * from what really happened through the bridge, and once all three are done the screen never comes back.
 *   SHOTS=after … e2e/cobble-first-run.spec.ts also saves docs/ui/p8/after/10-first-run.png (step one done).
 */
const shots = process.env.SHOTS;

type Hook = { __openreelE2E: { project: { getState(): { project: { timeline: { tracks: Array<{ clips: unknown[] }> } }; forceSave(): Promise<void> } } } };
const clipCount = (page: Page) => page.evaluate(() =>
  (window as unknown as Hook).__openreelE2E.project.getState().project.timeline.tracks.reduce((sum, track) => sum + track.clips.length, 0));

test.use({ viewport: { width: 1440, height: 900 } });

test("connect, open the sample, make a first cut: each step ticks itself, then the tutorial is gone for good", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto(`/?firstRun=1&bridgePort=${port}`);
  const step = (id: string) => page.getByTestId(`first-run-${id}`);
  await expect(page.getByRole("dialog", { name: "Set up Cobble" })).toBeVisible({ timeout: 30_000 });
  for (const id of ["agent", "sample", "cut"]) await expect(step(id)).toHaveAttribute("data-done", "false");
  // The old steps are gone; the editing skill is a note inside step one.
  await expect(step("footage")).toHaveCount(0);
  await expect(step("agent").getByTestId("first-run-skill")).toBeVisible();
  for (const [button, command] of [["Claude Code", "claude mcp add"], ["Codex", "codex mcp add"], ["Cursor", "mcpServers"]]) {
    await step("agent").getByRole("button", { name: button }).click();
    await expect(step("agent")).toContainText(command);
  }

  // The companion `pnpm cobble` would start, with the token this page shows.
  const token = await page.evaluate(async () => (await import("/src/agent-bridge/client.ts" as string)).getBridgeSnapshot().token as string);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  let http: BridgeHttp | undefined;
  try {
    http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
    await expect(step("agent")).toContainText("Waiting for an agent", { timeout: 15_000 });

    // 1. The agent's connector checks in, as it does when Claude Code starts, and the agent makes a call.
    const checkIn = await fetch(`http://127.0.0.1:${port}${AGENT_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, [CLIENT_HEADER]: "first-run", [AGENT_HEADER]: "Claude Code" },
    });
    expect(checkIn.status).toBe(204);
    const agent = new Mcp(`http://127.0.0.1:${port}/mcp`, token, "first-run");
    await agent.call("what_can_you_do");
    await expect(step("agent")).toHaveAttribute("data-done", "true", { timeout: 15_000 });
    await expect(step("agent")).toContainText("Your agent is connected (Claude Code)");
    relay.setSkills(["Claude Code"]);
    await expect(step("agent").getByTestId("first-run-skill")).toHaveCount(0);
    await expect(step("sample")).toHaveAttribute("data-done", "false");
    await expect(step("cut")).toHaveAttribute("data-done", "false");
    if (shots) {
      const dir = fileURLToPath(new URL(`../../../docs/ui/p8/${shots}/`, import.meta.url));
      mkdirSync(dir, { recursive: true });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${dir}10-first-run.png` });
    }

    // 2. The sample shoot opens in a project; the steps left move to a corner of the editor.
    await page.getByRole("button", { name: "Open the sample shoot" }).click();
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    await expect(page.getByTestId("first-run")).toHaveAttribute("data-corner", "true");
    await expect(step("sample")).toHaveAttribute("data-done", "true", { timeout: 15_000 });
    await expect(step("agent")).toHaveAttribute("data-done", "true");
    await expect(step("cut")).toHaveAttribute("data-done", "false");
    expect(await clipCount(page)).toBe(1);
    const media = await page.evaluate(() => (window as unknown as { __openreelE2E: { project: { getState(): { project: { mediaLibrary: { items: Array<{ name: string }> } } } } } })
      .__openreelE2E.project.getState().project.mediaLibrary.items.map((item) => item.name).sort());
    expect(media).toEqual(["broll-battery.mp4", "broll-screen.mp4", "broll-street.mp4", "talking-head.mp4"]);
    // The talking head's words came with it: it was not transcribed. (The other clips with sound are, on their own.)
    const status = await page.evaluate(async () => {
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const head = useProjectStore.getState().project.mediaLibrary.items.find((item: { name: string }) => item.name === "talking-head.mp4");
      return (getSourceTranscriptStore().getState().entries[head.id] as { status: string } | undefined)?.status;
    });
    expect(status).toBe("ready");

    // Looking is not cutting.
    expect(await agent.call("read_timeline")).not.toMatch(/^Not done/);
    await page.waitForTimeout(500);
    await expect(step("cut")).toHaveAttribute("data-done", "false");

    // 3. The agent's first cut lands on the timeline, then it says the cut is done.
    expect(await agent.call("edit_keep", { ranges: [{ start: 0.5, end: 3 }, { start: 5, end: 8 }] })).toMatch(/^Done/);
    expect(await clipCount(page)).toBeGreaterThan(1);
    await expect(step("cut")).toHaveAttribute("data-done", "true", { timeout: 15_000 });
    for (const id of ["agent", "sample", "cut"]) await expect(step(id)).toHaveAttribute("data-done", "true");
    await expect(page.getByTestId("first-run")).toContainText("All set.");
    expect(await agent.call("mark_first_cut")).toMatch(/^Done/);
    await expect(page.getByTestId("first-run")).toBeHidden({ timeout: 15_000 });
    expect(await page.evaluate(() => localStorage.getItem("cobble-first-run-done"))).toBe("1");
  } finally {
    await Promise.race([http?.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }

  // Never again: not on the projects page, and not in a new project.
  await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().forceSave());
  await page.goto("about:blank");
  await page.goto("/?firstRun=1");
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "New project" }).click();
  await expect(page.getByRole("button", { name: /Horizontal/ })).toBeVisible();
  await expect(page.getByTestId("first-run")).toHaveCount(0);
});
