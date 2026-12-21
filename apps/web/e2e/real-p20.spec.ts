import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { SpeechEngine } from "../../../packages/agent-bridge/src/speech-engine";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort } from "./cobble-bridge";

/**
 * Prompt 20's real-agent runs, with the person's installed, signed-in `claude` started by the app's own agent panel
 * (nothing here reads or passes a login). Never in the suite: needs COBBLE_REAL_P20_OUT, a folder outside the repo.
 *   1. a bug screenshot dropped on Plan: treated as information (read_reference), never imported as media or clips
 *   2. a pasted script, "Use it as my script": the words are not rewritten
 */
const OUT = process.env.COBBLE_REAL_P20_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONNECTOR = join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs");

test.skip(!OUT, "needs COBBLE_REAL_P20_OUT (a folder outside the repo)");

const lastCard = (page: Page) => page.getByTestId("agent-panel").getByTestId("agent-card").last();

async function untilIdle(page: Page, minutes: number): Promise<boolean> {
  const deadline = Date.now() + minutes * 60_000;
  await page.waitForTimeout(2_000);
  while (Date.now() < deadline) {
    const state = await lastCard(page).getAttribute("data-state").catch(() => null);
    if (state && !["starting", "running"].includes(state)) return true;
    await page.waitForTimeout(1_000);
  }
  return false;
}

const projectNow = (page: Page) => page.evaluate(() => {
  const project = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project;
  return {
    media: project.mediaLibrary.items.length,
    clips: project.timeline.tracks.reduce((n: number, track: any) => n + track.clips.length, 0),
    lines: (project.videoPlan?.plan.lines ?? []).map((line: any) => line.text) as string[],
    brief: project.videoPlan?.plan.brief ?? null,
  };
});

async function withRealAgent(page: Page, run: string, body: (said: () => Promise<string>) => Promise<Record<string, unknown>>) {
  mkdirSync(OUT, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p20-"));
  const port = await freePort();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
  const token = (await page.getByTestId("agent-bridge-token").first().textContent({ timeout: 60_000 }) ?? "").trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const speech = new SpeechEngine({ root: ROOT.replace(/\/$/, "") });
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], speech });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, `${run}-raw-stream.jsonl`) } });
  try {
    await expect(page.getByTestId("agent-bridge-chip").first()).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await runs.check();
    await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, MODEL);
    await expect(page.getByTestId("script-start-input")).toBeEnabled({ timeout: 60_000 });
    const said = async () => (await page.getByTestId("agent-panel").innerText().catch(() => "")).slice(-4000);
    const report = await body(said);
    writeFileSync(join(OUT, `${run}-result.json`), JSON.stringify({ model: MODEL, ...report }, null, 2));
    await page.screenshot({ path: join(OUT, `${run}.png`) });
  } finally {
    runs.stopAll();
    await http.close();
  }
}

test("real agent 1: a bug screenshot dropped on Plan is information, not footage", async ({ page, browser }) => {
  test.setTimeout(15 * 60_000);
  // A stand-in bug screenshot: an export error dialog, drawn here.
  const shotPage = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await shotPage.setContent(`<body style="margin:0;font:16px system-ui;background:#1b1b1f;color:#eee;display:grid;place-items:center;height:100vh">
    <div style="background:#2a2a30;border-radius:12px;padding:24px 28px;width:460px"><b style="font-size:18px">Export failed</b>
    <p>Error 0x80070005: the file "launch-final.mp4" could not be written. Access is denied.</p>
    <p style="color:#aaa">Export · 1080×1920 · 00:00:42</p></div></body>`);
  const png = join(mkdtempSync(join(tmpdir(), "cobble-bug-")), "bug-export.png");
  await shotPage.screenshot({ path: png });
  await shotPage.close();
  await withRealAgent(page, "bug-screenshot", async (said) => {
    const before = await projectNow(page);
    await page.getByTestId("plan-box-media-input").setInputFiles(png);
    await expect(page.getByTestId("plan-attachment")).toHaveCount(1);
    await page.getByTestId("script-start-input").fill("a user DM'd me this yesterday, export broke for them on windows");
    await page.getByTestId("script-start-send").click();
    const finished = await untilIdle(page, 8);
    const after = await projectNow(page);
    const text = await said();
    expect(finished).toBe(true);
    expect(after.media).toBe(before.media);
    expect(after.clips).toBe(before.clips);
    return { finished, before, after, text };
  });
});

const SCRIPT = [
  "I launched last week and nobody came.",
  "Zero signups. Not even my mum.",
  "So I DM'd the ten people who said they'd use it.",
  "Nine said it was too slow to start.",
  "This week I cut the setup from five steps to one.",
].join("\n");

test("real agent 2: a pasted script, Use it as my script, is not rewritten", async ({ page }) => {
  test.setTimeout(15 * 60_000);
  await withRealAgent(page, "own-script", async (said) => {
    await page.getByTestId("script-start-input").fill(SCRIPT);
    await expect(page.getByTestId("script-bar")).toContainText("5 lines");
    await page.getByTestId("script-bar-use").click();
    await expect.poll(async () => (await projectNow(page)).lines.length, { timeout: 30_000 }).toBe(5);
    const parsed = (await projectNow(page)).lines;
    const finished = await untilIdle(page, 8);
    const after = await projectNow(page);
    const text = await said();
    const kept = SCRIPT.split("\n").every((line, i) => after.lines[i] === line);
    expect(finished).toBe(true);
    expect(parsed).toEqual(SCRIPT.split("\n"));
    expect(kept).toBe(true);
    return { finished, parsed, after: after.lines, brief: after.brief, kept, text };
  });
});
