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
 * Prompt 17's real-agent proof: the Script screen's start with the real headless Claude Code, through the app's own
 * agent panel (the companion starts the person's installed, signed-in `claude`; nothing here reads or passes a
 * login). It never runs in the suite: it needs COBBLE_REAL_SCRIPT_OUT, a folder OUTSIDE the repo, for what it saw.
 * Optional: COBBLE_REAL_MODEL (default claude-sonnet-5-5), COBBLE_REAL_MINUTES (per request, default 6),
 * COBBLE_REAL_IDEA, COBBLE_REAL_RUN (a label for the output files).
 *
 *   one idea typed on the start -> tiny questions, one at a time, answered by their first chip -> a draft in the dock
 *   it records every question, the lines, their gaps and what the agent said, for counting invented facts by hand
 */
const OUT = process.env.COBBLE_REAL_SCRIPT_OUT ?? "";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONNECTOR = join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs");
const IDEA = process.env.COBBLE_REAL_IDEA ?? "a video about what I'd do differently after launching my app";
const RUN = process.env.COBBLE_REAL_RUN ?? "run";

test.skip(!OUT, "needs COBBLE_REAL_SCRIPT_OUT (a folder outside the repo)");

const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();

async function lines(page: Page) {
  return page.evaluate(() => {
    const plan = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.videoPlan;
    return (plan?.plan.lines ?? []).map((l: any) => ({ role: l.role, text: l.text, layout: l.layout, note: l.shotNote, gaps: l.gaps })) as Array<{ role: string; text: string; layout: string; note?: string; gaps?: unknown[] }>;
  });
}

async function untilIdle(page: Page, minutes: number): Promise<boolean> {
  const deadline = Date.now() + minutes * 60_000;
  await page.waitForTimeout(1_500);
  while (Date.now() < deadline) {
    const state = await lastCard(page).getAttribute("data-state").catch(() => null);
    if (state && !["starting", "running"].includes(state)) return true;
    await page.waitForTimeout(1_000);
  }
  await lastCard(page).getByRole("button", { name: /Stop/ }).click().catch(() => undefined);
  return false;
}

test("an idea in, tiny questions one at a time, a draft with no invented facts", async ({ page }) => {
  const minutes = Number(process.env.COBBLE_REAL_MINUTES ?? 6);
  test.setTimeout((minutes * 6 + 10) * 60_000);
  mkdirSync(OUT, { recursive: true });
  const log = (name: string, data: unknown) => writeFileSync(join(OUT, `${RUN}-${name}.json`), JSON.stringify(data, null, 2));
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-script-"));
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
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, `${RUN}-raw-stream.jsonl`) } });
  const report: Record<string, unknown> = { idea: IDEA, model: process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5" };
  try {
    await expect(page.getByTestId("agent-bridge-chip").first()).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await runs.check();
    await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, String(report.model));
    await expect(page.getByTestId("script-start-input")).toBeEnabled({ timeout: 60_000 });
    const started = Date.now();
    await page.getByTestId("script-start-input").fill(IDEA);
    await page.getByTestId("script-start-send").click();
    await expect(panel(page)).toBeVisible({ timeout: 30_000 });

    const questions: Array<{ question: string; options: string[]; tapped: string; lineId?: string; atSeconds: number; waitingAtOnce: number }> = [];
    let draftSeconds: number | null = null;
    for (let round = 0; round < 8; round++) {
      expect(await untilIdle(page, minutes), `round ${round}: the run finished`).toBe(true);
      const have = await lines(page);
      const open = page.getByTestId("tiny-question");
      const waiting = await open.count();
      if (have.length >= 5 && draftSeconds === null) draftSeconds = (Date.now() - started) / 1000;
      if (waiting === 0) {
        // A craft choice in the thread: take the first.
        const choice = page.getByTestId("script-choice").filter({ has: page.locator('button[data-testid="script-choice-option"]:not([disabled])') });
        if (have.length < 5 && (await choice.count())) { await choice.last().getByTestId("script-choice-option").first().click(); continue; }
        break;
      }
      const card = open.first();
      const question = (await card.locator(".cb-tiny-q").innerText()).trim();
      const options = await card.getByTestId("tiny-question-option").allInnerTexts();
      const tapped = options[0];
      questions.push({ question, options, tapped, lineId: (await card.getAttribute("data-line-id")) ?? undefined, atSeconds: (Date.now() - started) / 1000, waitingAtOnce: waiting });
      await card.getByTestId("tiny-question-option").first().click();
    }
    await page.screenshot({ path: join(OUT, `${RUN}-draft.png`) });
    const transcript = await page.evaluate(async () => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      return usePanel.getState().cards.map((c: any) => ({ prompt: c.prompt, said: c.said, result: c.result, tools: (c.steps ?? []).map((s: any) => s.words) }));
    });
    report.questions = questions;
    report.secondsToDraft = draftSeconds;
    report.lines = await lines(page);
    report.transcript = transcript;
    log("result", report);
    expect(questions.length, "at least one tiny question").toBeGreaterThanOrEqual(1);
    expect(questions.every((q) => q.waitingAtOnce === 1), "never more than one question waiting").toBe(true);
    expect((report.lines as unknown[]).length, "a draft in the dock").toBeGreaterThanOrEqual(5);
    await expect(page.getByTestId("script-dock")).toBeVisible();
  } finally {
    runs.stopAll();
    speech.download.stop();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
