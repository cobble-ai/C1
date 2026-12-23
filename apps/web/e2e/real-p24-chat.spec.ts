import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
import { countChat } from "./p24-counts";

/**
 * Prompt 24's real-agent proof: Peter's exact message on a fresh project, the person's installed, signed-in `claude`
 * (Sonnet) started by the app's own panel. Never in the suite: needs COBBLE_REAL_P24_OUT, a folder outside the repo.
 * Each time the agent stops, the first option of whatever card is open is taken (as real-script.spec.ts does); with
 * nothing open before the shots stage, "Looks good, carry on." is typed (at most three times). It ends when the agent
 * stops in the shots stage with nothing open.
 *
 * Pass: it never asks whether he wants a storyboard, a storyboard view exists by the end of the shots stage, no tool
 * is refused, and nothing it says asks him to "allow" anything. Also counted when the first run ends: reply text
 * lines and visible buttons (the "after" of the prompt's before/after).
 */
const OUT = process.env.COBBLE_REAL_P24_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const RUN = process.env.COBBLE_REAL_RUN ?? "run";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONNECTOR = join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs");
const PETER = "Let's plan a video. This guy called Cheesy Carl, he's telling me to fix my app, and I fix it. Can you use Cobble Canvas to make a few storyboards or something?";

test.skip(!OUT, "needs COBBLE_REAL_P24_OUT (a folder outside the repo)");

type Hook = { __openreelE2E: { project: { getState(): any } } };
const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();
const project = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as Hook).__openreelE2E.project.getState().project;
  return { stage: p.videoPlan?.plan.brief?.stage as string | undefined, lines: (p.videoPlan?.plan.lines ?? []).length as number, views: (p.planCanvases ?? []).map((c: { template?: string; title: string }) => ({ template: c.template ?? null, title: c.title })) };
});

async function untilIdle(page: Page, minutes: number): Promise<boolean> {
  const deadline = Date.now() + minutes * 60_000;
  await page.waitForTimeout(2_000);
  while (Date.now() < deadline) {
    const state = await lastCard(page).getAttribute("data-state").catch(() => null);
    if (state && !["starting", "running"].includes(state)) return true;
    await page.waitForTimeout(1_000);
  }
  await panel(page).getByTestId("agent-panel-stop").click().catch(() => undefined);
  return false;
}

/** Tools that ran, and those refused by the agent's permissions, from the raw stream log. */
function fromLog(log: string): { tools: string[]; refused: string[] } {
  const tools: string[] = [];
  const refused: string[] = [];
  if (!existsSync(log)) return { tools, refused };
  const names = new Map<string, string>();
  for (const raw of readFileSync(log, "utf8").split("\n")) {
    let line: any;
    try {
      const wrapped = JSON.parse(raw);
      line = typeof wrapped.line === "string" ? JSON.parse(wrapped.line) : wrapped;
    } catch {
      continue;
    }
    for (const c of line?.message?.content ?? []) {
      if (c?.type === "tool_use") { names.set(c.id, String(c.name).replace(/^mcp__cobble__/, "")); tools.push(String(c.name).replace(/^mcp__cobble__/, "")); }
      if (c?.type === "tool_result" && c.is_error) {
        const text = typeof c.content === "string" ? c.content : JSON.stringify(c.content);
        if (/permission|haven.t granted|not allowed/i.test(text)) refused.push(names.get(c.tool_use_id) ?? "?");
      }
    }
  }
  return { tools, refused };
}

test("Peter's message, from a fresh project to the end of the shots stage", async ({ page }) => {
  const minutes = Number(process.env.COBBLE_REAL_MINUTES ?? 8);
  test.setTimeout(60 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const rawLog = join(OUT, `${RUN}-raw-stream.jsonl`);
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p24-"));
  const port = await freePort();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    // Init scripts run in every frame; a sandboxed view has no storage, and touching it there is a script error.
    if (window !== window.top) return;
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
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: rawLog } });
  const report: Record<string, unknown> = { model: MODEL, message: PETER };
  const started = Date.now();
  try {
    await expect(page.getByTestId("agent-bridge-chip").first()).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await runs.check();
    await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, MODEL);
    await expect(page.getByTestId("script-start-input")).toBeEnabled({ timeout: 60_000 });
    await page.getByTestId("script-start-input").fill(PETER);
    await page.getByTestId("script-start-send").click();
    await expect(panel(page)).toBeVisible({ timeout: 30_000 });

    const taken: Array<{ kind: string; text: string; options?: string[]; picked: string; atSeconds: number }> = [];
    let nudges = 0;
    for (let round = 0; round < 16; round++) {
      expect(await untilIdle(page, minutes), `round ${round}: the run finished`).toBe(true);
      if (round === 0) {
        report.firstRunSeconds = (Date.now() - started) / 1000;
        report.countsAfterFirstRun = await countChat(page);
        await page.screenshot({ path: join(OUT, `${RUN}-first-run.png`) });
      }
      const at = (Date.now() - started) / 1000;
      const tiny = page.getByTestId("tiny-question");
      if (await tiny.count()) {
        const card = tiny.first();
        const options = await card.getByTestId("tiny-question-option").allInnerTexts();
        taken.push({ kind: "question", text: (await card.locator(".cb-tiny-q").innerText()).trim(), options, picked: options[0], atSeconds: at });
        await card.getByTestId("tiny-question-option").first().click();
        continue;
      }
      const angles = page.locator('[data-testid="angle-offer"][data-open]');
      if (await angles.count()) {
        const first = angles.last().getByTestId("angle-card").first();
        taken.push({ kind: "angles", text: "Which way in?", picked: (await first.innerText()).split("\n").slice(0, 2).join(" "), atSeconds: at });
        await first.click();
        continue;
      }
      const formats = page.locator('[data-testid="format-offer"][data-open]');
      if (await formats.count()) {
        taken.push({ kind: "formats", text: "Which format, and which hook?", picked: (await formats.last().getByTestId("format-card").first().locator("strong").innerText()), atSeconds: at });
        await formats.last().getByTestId("format-pick").first().click();
        continue;
      }
      const choice = page.getByTestId("script-choice").filter({ has: page.locator('button[data-testid="script-choice-option"]:not([disabled])') });
      if (await choice.count()) {
        const card = choice.last();
        const options = await card.getByTestId("script-choice-option").allInnerTexts();
        taken.push({ kind: "choice", text: (await card.innerText()).split("\n")[0], options, picked: options[0], atSeconds: at });
        await card.getByTestId("script-choice-option").first().click();
        continue;
      }
      const now = await project(page);
      if (now.stage === "shots" && now.lines > 0) break;
      if (nudges >= 3) break;
      nudges += 1;
      taken.push({ kind: "typed", text: "", picked: "Looks good, carry on.", atSeconds: at });
      await panel(page).getByTestId("agent-panel-input").fill("Looks good, carry on.");
      await panel(page).getByTestId("agent-panel-send").click();
    }
    const end = await project(page);
    const transcript = await page.evaluate(async () => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      return usePanel.getState().cards.map((c: any) => ({ prompt: c.prompt, result: c.result ?? null, notes: c.notes ?? [], state: c.state, denied: Boolean(c.denied), steps: (c.steps ?? []).map((s: any) => `${s.state}: ${s.words}`) }));
    });
    const said = transcript.map((c: any) => [c.result ?? "", ...c.notes].join("\n")).join("\n");
    const asks = taken.filter((t) => t.kind !== "typed").map((t) => `${t.text} ${(t.options ?? []).join(" ")}`);
    const { tools, refused } = fromLog(rawLog);
    report.seconds = (Date.now() - started) / 1000;
    report.taken = taken;
    report.end = end;
    report.tools = tools;
    report.refused = refused;
    report.transcript = transcript;
    report.pass = {
      neverAskedForAStoryboard: !asks.some((a) => /storyboard/i.test(a)) && !/(want|like|shall I|should I|do you)[^.?]*storyboard[^.]*\?/i.test(said),
      storyboardView: end.views.some((v: { template: string | null; title: string }) => v.template === "storyboard" || /storyboard/i.test(v.title)),
      noRefusedTools: refused.length === 0 && !transcript.some((c: any) => c.denied),
      noAllowWording: !/\ballow\b|\bgrant\b|\bapprove\b/i.test(said),
      reachedShots: end.stage === "shots",
    };
    await page.screenshot({ path: join(OUT, `${RUN}-end.png`) });
    writeFileSync(join(OUT, `${RUN}-result.json`), JSON.stringify(report, null, 2));
    console.log(`P24 REAL ${RUN} ${JSON.stringify(report.pass)} ${JSON.stringify(report.countsAfterFirstRun)} ${Math.round(Number(report.seconds))}s`);
  } finally {
    runs.stopAll();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
