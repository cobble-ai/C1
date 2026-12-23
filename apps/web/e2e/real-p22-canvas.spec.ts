import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort, readBridgeToken } from "./cobble-bridge";

/**
 * Prompt 22's real-agent views: the person's installed, signed-in `claude` (Sonnet), started by the app's own agent
 * panel, asked three things on Video 1's plan. Never in the suite: needs COBBLE_REAL_P22_OUT, a folder outside the repo.
 * For each ask it records which tools ran, whether the view came from a template or Claude's own page, whether it
 * called canvas_look before its last word, and a screenshot of the view.
 */
const OUT = process.env.COBBLE_REAL_P22_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONNECTOR = join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs");

test.skip(!OUT, "needs COBBLE_REAL_P22_OUT (a folder outside the repo)");

const VIDEO_1 = [
  { role: "hook", text: "I built my habit tracker in sixteen days. Here's what I cut.", layout: "face-close" },
  { role: "line", text: "The biggest cut was the backend. I never wrote one.", layout: "face-full" },
  { role: "line", text: "Everything runs on the phone, so there's no server to build or pay for.", layout: "face-top-screen-bottom", shotNote: "the app running on the phone, airplane mode on" },
  { role: "line", text: "Another cut: accounts. No sign-up, nothing to log in to.", layout: "face-close" },
  { role: "line", text: "People keep asking how, so that's the short version.", layout: "face-full" },
  { role: "end", text: "I shipped it this week. It's in my bio.", layout: "face-close" },
];

const ASKS = [
  { key: "storyboard", text: "make me a storyboard" },
  { key: "checklist", text: "make a shoot-day checklist I can tick on my phone" },
  { key: "captions", text: "show my hook in three caption styles" },
];

const lastCard = (page: Page) => page.getByTestId("agent-panel").getByTestId("agent-card").last();
async function untilIdle(page: Page, minutes: number): Promise<boolean> {
  const deadline = Date.now() + minutes * 60_000;
  await page.waitForTimeout(3_000);
  while (Date.now() < deadline) {
    const state = await lastCard(page).getAttribute("data-state").catch(() => null);
    if (state && !["starting", "running"].includes(state)) return true;
    await page.waitForTimeout(1_000);
  }
  return false;
}

/** Tool calls in a raw stream log, in order. */
function toolsIn(log: string): string[] {
  if (!existsSync(log)) return [];
  const out: string[] = [];
  for (const line of readFileSync(log, "utf8").split("\n")) {
    try {
      // COBBLE_RUN_LOG keeps each stream line as { runId, line }.
      const wrapped = JSON.parse(line);
      const event = typeof wrapped.line === "string" ? JSON.parse(wrapped.line) : wrapped;
      for (const part of event?.message?.content ?? []) if (part.type === "tool_use") out.push(String(part.name).replace("mcp__cobble__", ""));
    } catch { /* not json */ }
  }
  return out;
}

test("real agent: three views on Video 1's plan", async ({ page }) => {
  test.setTimeout(45 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p22-"));
  const port = await freePort();
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
  const token = await readBridgeToken(page, 60_000);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const results: Record<string, unknown>[] = [];
  try {
    // Video 1's plan, as the person left it at the shots stage.
    await page.evaluate(async (lines) => {
      const hook = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState();
      const made = lines.map((line: Record<string, unknown>, i: number) => ({ id: `v1-${i}`, editedByPerson: false, ...line }));
      await hook.executeAction({ type: "plan/set", id: "p22-real-set", timestamp: Date.now(), params: { plan: { id: "v1", version: 1, source: "agent", lines: made, updatedAt: Date.now() }, matches: [] } });
      await hook.executeAction({ type: "plan/setBrief", id: "p22-real-brief", timestamp: Date.now(), params: { patch: { story: { text: "I built a habit tracker in sixteen days by cutting the backend and accounts.", by: "person" }, angle: { text: "What I cut to ship in sixteen days", by: "person" }, format: { text: "Talking to camera", by: "person" }, hook: { text: lines[0].text, by: "person" }, stage: "shots" } } });
    }, VIDEO_1);
    await expect(page.getByTestId("script-dock").getByTestId("script-row")).toHaveCount(6, { timeout: 30_000 });
    for (const ask of ASKS) {
      const log = join(OUT, `${ask.key}-raw-stream.jsonl`);
      const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, `agent-${ask.key}`), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: log } });
      await expect(page.getByTestId("agent-bridge-chip").first()).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
      await runs.check();
      await page.evaluate(async (model) => {
        const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
        usePanel.getState().setModel(model);
      }, MODEL);
      const before = await page.evaluate(() => ((window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.planCanvases ?? []).length);
      const started = Date.now();
      await page.getByTestId("agent-panel-input").fill(ask.text);
      await page.getByTestId("agent-panel-send").click();
      const finished = await untilIdle(page, 12);
      const seconds = Math.round((Date.now() - started) / 1000);
      const canvases = await page.evaluate(() => ((window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.planCanvases ?? []).map((c: any) => ({ id: c.id, title: c.title, template: c.template ?? null, htmlChars: c.html?.length ?? 0 })));
      const made = canvases.slice(before);
      const tools = toolsIn(log);
      const lastCreate = Math.max(tools.lastIndexOf("canvas_create"), tools.lastIndexOf("canvas_update"));
      const lookedAfter = lastCreate >= 0 && tools.slice(lastCreate + 1).includes("canvas_look");
      const said = (await lastCard(page).innerText().catch(() => "")).slice(-1500);
      await page.waitForTimeout(800);
      const pane = page.getByTestId("canvas-pane");
      if (await pane.count()) await pane.screenshot({ path: join(OUT, `real-${ask.key}.png`) });
      await page.screenshot({ path: join(OUT, `real-${ask.key}-screen.png`) });
      const row = { ask: ask.text, finished, seconds, made, tools, lookedAfterMaking: lookedAfter, said };
      results.push(row);
      writeFileSync(join(OUT, "real-p22-result.json"), JSON.stringify({ model: MODEL, results }, null, 2));
      runs.stopAll();
    }
  } finally {
    await http.close();
  }
});
