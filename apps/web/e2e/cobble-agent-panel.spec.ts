import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * The agent panel, end to end: the editor asks the companion to start an agent,
 * here a fake CLI (packages/agent-bridge/src/fixtures/fake-agent.mjs) that speaks
 * Claude Code's stream-json and calls tools through the real connector. The
 * mode is enforced by the companion, not by the fake.
 */

const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));

const clips = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  return (useProjectStore.getState().project.timeline.tracks as Array<{ clips: Array<{ id: string; startTime: number; volume: number }> }>)
    .flatMap((track) => track.clips).map((clip) => ({ id: clip.id, start: clip.startTime, volume: clip.volume }))
    .sort((a, b) => a.start - b.start);
});
/** Undo steps on screen: runs of one group id count once, as undo takes them. */
const undoSteps = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const entries = useProjectStore.getState().actionExecutor.getHistory().getHistoryEntries() as Array<{ groupId?: string }>;
  return entries.filter((entry, index) => !entry.groupId || entries[index + 1]?.groupId !== entry.groupId).map((entry) => entry.groupId ?? "");
});

const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();

async function ask(page: Page, mode: "ask" | "plan" | "agent", request: string): Promise<void> {
  // The mode is a menu under the composer.
  await panel(page).getByTestId("agent-panel-mode").click();
  await panel(page).getByTestId(`agent-panel-mode-${mode}`).click();
  await expect(panel(page).getByTestId("agent-panel-mode")).toHaveAttribute("data-value", mode);
  await panel(page).getByTestId("agent-panel-mode").click();
  await expect(panel(page).getByTestId(`agent-panel-mode-${mode}`)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(panel(page).getByTestId(`agent-panel-mode-${mode}`)).toBeHidden();
  const cards = await panel(page).getByTestId("agent-card").count();
  await panel(page).getByTestId("agent-panel-input").fill(request);
  await panel(page).getByTestId("agent-panel-send").click();
  await expect(panel(page).getByTestId("agent-card")).toHaveCount(cards + 1);
  await expect(lastCard(page)).toHaveAttribute("data-state", "done", { timeout: 60_000 });
}

test("Ask refuses an edit, Plan changes nothing until Apply, Apply is one undo step, Agent edits", async ({ page }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "cobble-panel-e2e-"));
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE } });
  try {
    await expectPaired(page);
    await runs.check();
    await expect(page.getByTestId("agent-bridge-chip")).toContainText("Connected · Claude Code");
    await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true");
    await expect(page.getByTestId("agent-connect")).toHaveCount(0);
    await expect(panel(page).getByTestId("agent-panel-empty")).toContainText("Ask anything, or start with:");

    const [whole] = await clips(page);
    const steps0 = await undoSteps(page);

    // Ask: the edit is refused by the companion, with the plain reason, and nothing changes.
    await ask(page, "ask", `call edit_split {"clipId":"${whole.id}","time":2}`);
    await expect(lastCard(page)).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    // The steps show inside the working line, opened, in small grey text.
    await lastCard(page).getByTestId("agent-work").click();
    await expect(lastCard(page).locator('[data-testid="agent-card-step"][data-state="refused"]')).toContainText("Splitting a clip");
    await expect(lastCard(page).locator('[data-testid="agent-card-step"][data-state="refused"]')).toContainText("Not done in Ask mode: this would change the edit.");
    expect(await clips(page)).toEqual([whole]);
    expect(await undoSteps(page)).toEqual(steps0);
    // Nothing raw reaches what the panel says (the request is the person's own words, here the fake's script).
    for (const said of [lastCard(page).getByTestId("agent-work-label"), lastCard(page).getByTestId("agent-card-step"), lastCard(page).getByTestId("agent-card-result")]) {
      for (const text of await said.allTextContents()) expect(text).not.toMatch(/edit_|read_|mcp__|[{}]/);
    }

    // Plan: the agent's own edit is refused; it proposes a plan; nothing changes until Apply.
    const plan = [
      `call edit_volume {\\"clipId\\":\\"${whole.id}\\",\\"volume\\":0.5}`,
      `call edit_split {\\"clipId\\":\\"${whole.id}\\",\\"time\\":2}`,
    ];
    await ask(page, "plan", [
      `call edit_volume {"clipId":"${whole.id}","volume":0.25}`,
      `call propose_plan {"summary":"Quieter, then split","steps":["${plan[0]}","${plan[1]}"]}`,
    ].join("\n"));
    const planCard = lastCard(page);
    await expect(planCard.getByTestId("agent-card-plan")).toContainText("Quieter, then split");
    await expect(planCard.getByTestId("agent-card-plan").locator("li")).toHaveCount(2);
    expect(await clips(page)).toEqual([whole]);
    expect(await undoSteps(page)).toEqual(steps0);

    // Apply: both steps happen, as one undo step.
    await planCard.getByTestId("agent-card-apply").click();
    await expect(panel(page).getByTestId("agent-card")).toHaveCount(3);
    const applied = lastCard(page);
    await expect(applied).toHaveAttribute("data-state", "done", { timeout: 60_000 });
    const runId = await applied.getAttribute("data-run-id");
    const after = await clips(page);
    expect(after).toHaveLength(2);
    expect(after.every((clip) => clip.volume === 0.5)).toBe(true);
    const steps1 = await undoSteps(page);
    expect(steps1).toEqual([...steps0, `agent-${runId}`]);
    await expect(applied.getByTestId("agent-card-change")).toHaveText("Now 2 clips (was 1).");
    // Prompt 24: no "Undo this request" chip; the editor's own undo takes the whole request back in one step.
    await page.evaluate(() => (window as unknown as { __openreelE2E: { project: { getState(): { undo(): void } } } }).__openreelE2E.project.getState().undo());
    await expect.poll(() => clips(page)).toEqual([whole]);
    expect(await undoSteps(page)).toEqual(steps0);

    // Agent: edits directly.
    await ask(page, "agent", `call edit_split {"clipId":"${whole.id}","time":1}`);
    await expect.poll(async () => (await clips(page)).length).toBe(2);
    await expect(lastCard(page).getByTestId("agent-card-result")).toHaveText("Finished.");
  } finally {
    runs.stopAll();
    await companion.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Stop ends a run that is still working, and the panel never looks frozen", async ({ page }) => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), "cobble-panel-e2e-"));
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE } });
  try {
    await expectPaired(page);
    await runs.check();
    await panel(page).getByTestId("agent-panel-input").fill("call read_timeline {}\nsleep 60000");
    await panel(page).getByTestId("agent-panel-send").click();
    await expect(lastCard(page).getByTestId("agent-work-label")).toContainText("Looking at the timeline");
    const time = lastCard(page).getByTestId("agent-work-time");
    const first = await time.textContent();
    // The elapsed time moves while it works.
    await expect.poll(() => time.textContent(), { timeout: 5_000 }).not.toBe(first);
    await panel(page).getByTestId("agent-panel-stop").click();
    await expect(lastCard(page)).toHaveAttribute("data-state", "stopped", { timeout: 10_000 });
    // Stopped early: one line and Continue; Retry is on the person's own message.
    await expect(lastCard(page).getByTestId("agent-card-cut-short")).toBeVisible();
    await expect(lastCard(page).getByTestId("agent-card-continue")).toBeEnabled();
    expect(runs.busy()).toBeNull();
  } finally {
    runs.stopAll();
    await companion.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
