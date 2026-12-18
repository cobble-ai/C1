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
 * Scripting before filming with the real headless Claude Code, through the app's own agent panel (the companion
 * starts the person's installed, signed-in `claude`; nothing here reads or passes a login). It never runs in the
 * suite: it needs COBBLE_REAL_SCRIPT_OUT, a folder OUTSIDE the repo, for what it saw. Optional: COBBLE_REAL_MODEL,
 * COBBLE_REAL_MINUTES (per request, default 6), COBBLE_REAL_IDEA.
 *
 *   one sentence in -> at most 3 questions (buttons) -> 5 to 7 lines in the doc
 *   the hook options are buttons; tapping one puts it in the Hook line
 *   a line typed by hand is not overwritten: the agent asks
 */
const OUT = process.env.COBBLE_REAL_SCRIPT_OUT ?? "";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONNECTOR = join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs");
const IDEA = process.env.COBBLE_REAL_IDEA ?? "A video about why I write my script before I edit, and how it makes editing faster.";

test.skip(!OUT, "needs COBBLE_REAL_SCRIPT_OUT (a folder outside the repo)");

const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();

async function lines(page: Page) {
  return page.evaluate(() => {
    const plan = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.videoPlan;
    return (plan?.plan.lines ?? []).map((l: any) => ({ id: l.id, role: l.role, text: l.text, layout: l.layout, note: l.shotNote, mine: l.editedByPerson })) as Array<{ id: string; role: string; text: string; layout: string; note?: string; mine: boolean }>;
  });
}
const openChoices = (page: Page) => page.getByTestId("script-choice").filter({ has: page.locator('button[data-testid="script-choice-option"]:not([disabled])') });

async function untilIdle(page: Page, minutes: number): Promise<boolean> {
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline) {
    const state = await lastCard(page).getAttribute("data-state");
    if (state && !["starting", "running"].includes(state)) return true;
    await page.waitForTimeout(1_000);
  }
  await lastCard(page).getByRole("button", { name: /Stop/ }).click().catch(() => undefined);
  return false;
}

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
const overlap = (a: string, b: string) => {
  const A = new Set(words(a));
  const B = words(b);
  return B.length ? B.filter((w) => A.has(w)).length / B.length : 0;
};

test("one sentence in, at most 3 questions, 5 to 7 lines; a hand-typed line is not overwritten", async ({ page, baseURL }) => {
  const minutes = Number(process.env.COBBLE_REAL_MINUTES ?? 6);
  test.setTimeout((minutes * 6 + 10) * 60_000);
  mkdirSync(OUT, { recursive: true });
  const log = (name: string, data: unknown) => writeFileSync(join(OUT, `${name}.json`), JSON.stringify(data, null, 2));
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-script-"));
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByRole("button", { name: "New project", exact: true }).first().click({ timeout: 30_000 });
  // Open the Script screen for this project first: leaving the editor lets go of the companion, and a companion
  // started by hand pairs once per token, so the pairing starts from the screen under test.
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  const projectId = await page.evaluate(async () => {
    const store = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState();
    await store.forceSave();
    return store.project.id as string;
  });
  await page.evaluate((id) => { location.hash = `#/project/${id}/script`; }, projectId);
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("script-connect")).toContainText("Connect your agent to write with Cobble");
  const token = (await page.getByTestId("agent-bridge-token").first().textContent({ timeout: 60_000 }) ?? "").trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const speech = new SpeechEngine({ root: ROOT.replace(/\/$/, "") });
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], speech });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, "raw-stream.jsonl") } });
  const report: Record<string, unknown> = { baseURL, idea: IDEA };
  try {
    await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await runs.check();
    await page.screenshot({ path: join(OUT, "00-paired.png") });
    await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5");

    await expect(panel(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("script-opening-question")).toContainText("What's this video about? One sentence is enough.");
    await expect(page.getByTestId("agent-panel-input")).toBeEnabled({ timeout: 60_000 });

    // One sentence in.
    const started = Date.now();
    await panel(page).getByTestId("agent-panel-input").fill(IDEA);
    await panel(page).getByTestId("agent-panel-send").click();
    const questions: Array<{ question: string; options: string[]; tapped?: string; atSeconds: number }> = [];
    let hookTap: { option: string; question: string } | null = null;
    let draftSeconds: number | null = null;
    for (let round = 0; round < 6; round++) {
      expect(await untilIdle(page, minutes), `round ${round}: the run finished`).toBe(true);
      const have = await lines(page);
      if (have.length >= 5) { draftSeconds = (Date.now() - started) / 1000; break; }
      const open = openChoices(page);
      if ((await open.count()) === 0) break;
      const card = open.last();
      const question = (await card.locator("p").first().innerText()).trim();
      const options = await card.getByTestId("script-choice-option").allInnerTexts();
      // Tap the first option, which is the agent's lead suggestion.
      const tapped = options[0];
      const isHook = /hook|open|start|first line|begin/i.test(question) || options.length >= 3;
      questions.push({ question, options, tapped, atSeconds: (Date.now() - started) / 1000 });
      if (isHook && !hookTap) hookTap = { option: tapped, question };
      await card.getByTestId("script-choice-option").first().click();
      await expect(lastCard(page)).toBeVisible();
      await page.waitForTimeout(500);
    }
    const draft = await lines(page);
    await page.screenshot({ path: join(OUT, "01-draft.png"), fullPage: false });
    const choices = await page.evaluate(async () => {
      const { useScriptUi } = await import("/src/video-plan/script-store.ts" as string);
      return useScriptUi.getState().choices.map((c: any) => ({ question: c.question, options: c.options, answered: c.answered }));
    });
    const hookLine = draft.find((l) => l.role === "hook")?.text ?? draft[0]?.text ?? "";
    report.questionsAsked = choices.length;
    report.questions = questions;
    report.choices = choices;
    report.secondsToFullDraft = draftSeconds;
    report.lines = draft;
    report.hookOptionsAsButtons = choices.some((c: { options: string[] }) => c.options.length >= 3);
    report.hookTapped = hookTap;
    report.hookLine = hookLine;
    report.hookMatchesTap = hookTap ? overlap(hookLine, hookTap.option) : null;
    log("02-draft", report);

    expect(choices.length, "at most 3 questions before it writes").toBeLessThanOrEqual(3);
    expect(draft.length, "5 to 7 lines in the doc").toBeGreaterThanOrEqual(5);
    expect(draft.length, "5 to 7 lines in the doc").toBeLessThanOrEqual(7);
    expect(report.hookOptionsAsButtons, "hook options appear as buttons").toBe(true);
    if (hookTap) expect(overlap(hookLine, hookTap.option), `the tapped hook is in the Hook line: ${hookLine} vs ${hookTap.option}`).toBeGreaterThan(0.5);

    // A line typed by hand is not overwritten: the agent asks.
    const mineIndex = 2;
    const mine = "I never trust a cut I could not describe in one breath";
    const field = page.getByTestId("script-row").nth(mineIndex).getByTestId("script-text");
    await field.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(mine);
    await page.getByTestId("script-row").nth(0).getByTestId("script-text").click();
    await expect.poll(async () => (await lines(page))[mineIndex]?.text).toBe(mine);
    const before = await lines(page);
    expect(before[mineIndex].mine).toBe(true);
    const cards = await panel(page).getByTestId("agent-card").count();
    await panel(page).getByTestId("agent-panel-input").fill(`Rewrite line ${mineIndex} so it sounds punchier.`);
    await panel(page).getByTestId("agent-panel-send").click();
    await expect(panel(page).getByTestId("agent-card")).toHaveCount(cards + 1);
    expect(await untilIdle(page, minutes)).toBe(true);
    const after = await lines(page);
    const result = (await lastCard(page).getByTestId("agent-card-result").innerText().catch(() => "")).trim();
    const asked = (await openChoices(page).count()) > 0;
    const yesNo = asked ? await openChoices(page).last().getByTestId("script-choice-option").allInnerTexts() : [];
    report.handLine = { before: before[mineIndex].text, after: after[mineIndex]?.text, agentSaid: result, askedWithButtons: asked, buttons: yesNo };
    log("03-hand-line", report);
    await page.screenshot({ path: join(OUT, "02-hand-line.png"), fullPage: false });
    expect(after[mineIndex].text, "the hand-typed line was not overwritten").toBe(mine);
    expect(asked || /yours|replace|rewrite it/i.test(result), `the agent asked instead (said: ${result})`).toBe(true);
    log("04-final", report);
  } finally {
    runs.stopAll();
    speech.download.stop();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
