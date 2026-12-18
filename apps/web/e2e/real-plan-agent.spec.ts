import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { SpeechEngine } from "../../../packages/agent-bridge/src/speech-engine";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort } from "./cobble-bridge";
import { importInput } from "./helpers";
import { makeLineClips, REPO, transcriptStates } from "./plan-flow-lib";

/**
 * Prompt 11, part 10, item 3: the plan flow with the in-editor agent, the real headless Claude Code through the app's
 * own agent panel (the companion starts the person's installed, signed-in `claude`; nothing here reads or passes a
 * login). It never runs in the suite: it needs COBBLE_REAL_PLAN_OUT, a folder OUTSIDE the repo, for what it saw.
 *
 *   1. "Write me a script about why I built my own editor" on the Script screen (its questions answered with the first
 *      button, as real-script.spec.ts does).
 *   2. Talking clips that say the script's lines are generated (`say`), with a screen recording and B-roll, and
 *      imported in the editor; transcribed by whisper.cpp through this companion (COBBLE_SPEECH_ROOT, else the repo),
 *      or their words adopted when that engine is not set up.
 *   3. "Make the cut" in the editor's chat.  4. "What doesn't match my plan?"
 *
 * For each request: tool calls (from the agent's raw stream, COBBLE_RUN_LOG), the context ring's numbers and wall time.
 * Optional: COBBLE_REAL_MODEL, COBBLE_REAL_MINUTES (per request, default 8).
 */
const OUT = process.env.COBBLE_REAL_PLAN_OUT ? resolve(process.env.COBBLE_REAL_PLAN_OUT) : "";
const CONNECTOR = join(REPO, "packages/agent-bridge/bin/cobble-mcp.mjs");
const SPEECH_ROOT = (process.env.COBBLE_SPEECH_ROOT ?? REPO).replace(/\/$/, "");

test.skip(!OUT, "needs COBBLE_REAL_PLAN_OUT (a folder outside the repo)");

const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();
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

const planLines = (page: Page) => page.evaluate(() => {
  const plan = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.videoPlan;
  return (plan?.plan.lines ?? []).map((l: any) => ({ id: l.id, role: l.role, text: l.text, layout: l.layout, note: l.shotNote })) as Array<{ id: string; role: string; text: string; layout: string; note?: string }>;
});

/** The context ring and the panel's cards, as the person sees them. */
const panelState = (page: Page) => page.evaluate(async () => {
  const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
  const ring = document.querySelector('[data-testid="context-ring"]');
  return {
    ring: ring ? { used: ring.getAttribute("data-used"), window: ring.getAttribute("data-window"), level: ring.getAttribute("data-level"), title: ring.getAttribute("title") } : null,
    cards: usePanel.getState().cards.map((c: any) => ({ id: c.id, prompt: String(c.prompt).slice(0, 100), state: c.state, seconds: c.endedAt ? (c.endedAt - c.startedAt) / 1000 : null, steps: c.steps.map((s: any) => `${s.state}: ${s.words}`), edits: c.edits, scriptEdits: c.scriptEdits, result: c.result, usage: c.usage })),
  };
});

/** Tool calls and the run's own result line, from the raw stream written since `from` lines. */
function runsSince(log: string, from: number) {
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
  const tools: string[] = [];
  const results: Array<Record<string, unknown>> = [];
  for (const raw of lines.slice(from)) {
    let line: { type?: string; message?: { content?: Array<{ type: string; name?: string }> }; [k: string]: unknown };
    try { line = JSON.parse((JSON.parse(raw) as { line: string }).line); } catch { continue; }
    if (line.type === "assistant") for (const part of line.message?.content ?? []) if (part.type === "tool_use" && part.name) tools.push(part.name.replace(/^mcp__cobble__/, ""));
    if (line.type === "result") results.push({ duration_ms: line.duration_ms, num_turns: line.num_turns, usage: line.usage, is_error: line.is_error });
  }
  return { tools, results, lines: lines.length };
}

test("the plan flow with the real in-editor agent: write the script, make the cut, what doesn't match", async ({ page, baseURL }) => {
  const minutes = Number(process.env.COBBLE_REAL_MINUTES ?? 8);
  test.setTimeout((minutes * 10 + 20) * 60_000);
  expect(OUT.startsWith(REPO), "COBBLE_REAL_PLAN_OUT must be outside the repo").toBe(false);
  mkdirSync(OUT, { recursive: true });
  const rawLog = join(OUT, "raw-stream.jsonl");
  writeFileSync(rawLog, "");
  const report: Record<string, unknown> = { baseURL, model: process.env.COBBLE_REAL_MODEL ?? "the panel's default", requests: [] };
  const save = () => writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-plan-"));
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-transcribe-engine", "companion");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByRole("button", { name: "New project", exact: true }).first().click({ timeout: 30_000 });
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  const projectId = await page.evaluate(async () => {
    const store = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState();
    await store.forceSave();
    return store.project.id as string;
  });
  // Pair from the Script screen (as real-script.spec.ts): the token it shows is the one the companion arms.
  await page.evaluate((id) => { location.hash = `#/project/${id}/script`; }, projectId);
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  const token = (await page.getByTestId("agent-bridge-token").first().textContent({ timeout: 60_000 }) ?? "").trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const speech = new SpeechEngine({ root: SPEECH_ROOT });
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], speech });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(REPO.replace(/\/$/, "")), env: { ...process.env, COBBLE_RUN_LOG: rawLog } });

  /** One request: typed into the panel, waited for, then its tool calls, ring and time written down. */
  const request = async (name: string, words: string, after?: () => Promise<void>) => {
    const from = runsSince(rawLog, 0).lines;
    const started = Date.now();
    const cards = await panel(page).getByTestId("agent-card").count();
    await panel(page).getByTestId("agent-panel-input").fill(words);
    await panel(page).getByTestId("agent-panel-send").click();
    await expect(panel(page).getByTestId("agent-card")).toHaveCount(cards + 1);
    const finished = await untilIdle(page, minutes);
    if (after) await after();
    const seen = runsSince(rawLog, from);
    const state = await panelState(page);
    const entry = { name, words, finished, wallSeconds: (Date.now() - started) / 1000, toolCalls: seen.tools.length, tools: seen.tools, runs: seen.results, ring: state.ring, card: state.cards.at(-1) };
    (report.requests as unknown[]).push(entry);
    save();
    console.log(`[real-plan-agent] ${name}: ${entry.wallSeconds.toFixed(0)} s, ${entry.toolCalls} tool calls, ring ${JSON.stringify(state.ring)}`);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    return entry;
  };

  try {
    await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await runs.check();
    if (process.env.COBBLE_REAL_MODEL) await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, process.env.COBBLE_REAL_MODEL);
    await expect(panel(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("agent-panel-input")).toBeEnabled({ timeout: 60_000 });

    // ---- 1. The script: questions answered with the first button until the doc has its lines ------------------------
    const scriptStarted = Date.now();
    await request("01-script", "Write me a script about why I built my own editor", async () => {
      for (let round = 0; round < 5; round += 1) {
        if ((await planLines(page)).length >= 5) break;
        const open = openChoices(page);
        if ((await open.count()) === 0) break;
        const card = open.last();
        const question = (await card.locator("p").first().innerText()).trim();
        const options = await card.getByTestId("script-choice-option").allInnerTexts();
        appendFileSync(join(OUT, "questions.txt"), `${question}\n  ${options.join("\n  ")}\n  tapped: ${options[0]}\n`);
        const before = await panel(page).getByTestId("agent-card").count();
        await card.getByTestId("script-choice-option").first().click();
        await expect(panel(page).getByTestId("agent-card")).toHaveCount(before + 1, { timeout: 30_000 }).catch(() => undefined);
        await untilIdle(page, minutes);
      }
    });
    const lines = await planLines(page);
    report.script = { lines, secondsToScript: (Date.now() - scriptStarted) / 1000, questions: existsSync(join(OUT, "questions.txt")) ? readFileSync(join(OUT, "questions.txt"), "utf8") : "" };
    save();
    expect(lines.length, "the agent wrote the script into the doc").toBeGreaterThanOrEqual(3);

    // ---- 2. The clips: each line said once, a screen recording and B-roll, into the editor ---------------------------
    const shoot = makeLineClips(dir, lines.map((l) => l.text));
    await page.evaluate(() => { location.hash = "#/editor"; });
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await importInput(page).setInputFiles(shoot.files);
    for (const file of shoot.files) await page.getByLabel(`Select media ${file.split("/").pop()}`).waitFor({ timeout: 120_000 });
    const names = shoot.talking.map((t) => t.file.split("/").pop()!);
    const transcribeStarted = Date.now();
    if (speech.status().ready) {
      await expect.poll(async () => { const s = await transcriptStates(page); return names.filter((n) => s[n] !== "ready"); }, { timeout: 15 * 60_000, intervals: [2_000] }).toEqual([]);
      report.words = { by: "whisper.cpp through the companion", seconds: (Date.now() - transcribeStarted) / 1000 };
    } else {
      await page.evaluate(async (talking) => {
        const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
        const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
        for (const item of useProjectStore.getState().project.mediaLibrary.items as Array<{ id: string; name: string }>) {
          const t = talking.find((x) => x.file.endsWith(`/${item.name}`));
          if (!t) continue;
          const tokens = t.text.split(/\s+/).filter(Boolean);
          const step = (t.end - t.start) / tokens.length;
          const words = tokens.map((text, i) => ({ text, startTime: t.start + i * step, endTime: t.start + (i + 1) * step - 0.02 }));
          await getSourceTranscriptStore().getState().adopt(item, [{ id: "c0", text: t.text, startTime: t.start, endTime: t.end, words }], "e2e-said");
        }
      }, shoot.talking);
      report.words = { by: "adopted (the speech engine is not set up at COBBLE_SPEECH_ROOT)" };
    }
    save();

    // ---- 3. Make the cut, from the chat ----------------------------------------------------------------------------
    const cut = await request("02-make-the-cut", "Make the cut");
    const placed = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const project = useProjectStore.getState().project;
      const clips = project.timeline.tracks.flatMap((t: { clips: Array<{ metadata?: Record<string, unknown> }> }) => t.clips);
      return { tagged: [...new Set(clips.map((c: { metadata?: Record<string, unknown> }) => c.metadata?.planLineId).filter(Boolean))].length, clips: clips.length, built: Boolean(project.videoPlan?.built) };
    });
    report.cut = placed;
    save();
    expect(cut.tools, "the cut was built by the plan tool").toContain("build_cut_from_plan");
    expect(placed.tagged, "lines are on the timeline").toBeGreaterThan(0);

    // ---- 4. What doesn't match my plan? -------------------------------------------------------------------------------
    const check = await request("03-what-does-not-match", "What doesn't match my plan?");
    expect(check.tools, "it asked the plan check").toContain("plan_check");
    report.summary = (report.requests as Array<{ name: string; wallSeconds: number; toolCalls: number; ring: unknown }>).map((r) => ({ name: r.name, wallSeconds: r.wallSeconds, toolCalls: r.toolCalls, ring: r.ring }));
    save();
    console.log(`[real-plan-agent] ${JSON.stringify(report.summary)}`);
  } finally {
    runs.stopAll();
    speech.download.stop();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
    rmSync(dir, { recursive: true, force: true });
  }
});
