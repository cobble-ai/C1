import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { SpeechEngine } from "../../../packages/agent-bridge/src/speech-engine";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort, Mcp } from "./cobble-bridge";

/**
 * The person's real brief on their real footage, with the real headless Claude Code, in Chrome. It never runs in
 * the suite: it needs COBBLE_REAL_FILES (a file listing absolute footage paths, one per line), COBBLE_REAL_BRIEF
 * (the brief) and COBBLE_REAL_OUT (a folder outside the repo for what it saw). Nothing it reads is written to the
 * repo. Optional: COBBLE_REAL_FOLLOWUPS (one follow-up per line), COBBLE_REAL_MINUTES (per request, default 10),
 * COBBLE_REAL_MODEL, COBBLE_REAL_MODE (agent|plan|ask).
 */
const FILES = process.env.COBBLE_REAL_FILES ?? "";
const BRIEF = process.env.COBBLE_REAL_BRIEF ?? "";
const OUT = process.env.COBBLE_REAL_OUT ?? "";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONNECTOR = join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs");

test.skip(!FILES || !BRIEF || !OUT, "needs COBBLE_REAL_FILES, COBBLE_REAL_BRIEF and COBBLE_REAL_OUT");

const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
    const project = useProjectStore.getState().project;
    const entries = getSourceTranscriptStore().getState().entries as Record<string, { status: string; transcript?: { words: unknown[] }; error?: string }>;
    const ring = document.querySelector('[data-testid="context-ring"]');
    return {
      ring: ring ? { used: ring.getAttribute("data-used"), window: ring.getAttribute("data-window"), level: ring.getAttribute("data-level"), title: ring.getAttribute("title") } : null,
      projectId: project.id,
      projectName: project.name,
      canvas: project.settings,
      media: project.mediaLibrary.items.map((item: { id: string; name: string; type: string; metadata: Record<string, unknown> }) => ({
        name: item.name, type: item.type, channels: item.metadata?.channels, duration: item.metadata?.duration, width: item.metadata?.width, height: item.metadata?.height,
        transcript: entries[item.id]?.status ?? "none", words: entries[item.id]?.transcript?.words.length ?? 0, error: entries[item.id]?.error,
      })),
      tracks: project.timeline.tracks.map((track: { type: string; clips: unknown[] }) => ({ type: track.type, clips: track.clips.length })),
      cards: usePanel.getState().cards.map((card: Record<string, unknown>) => ({
        prompt: String(card.prompt).slice(0, 120), promptChars: String(card.prompt).length, state: card.state, resume: card.resume, sessionId: card.sessionId,
        result: card.result, said: card.said, steps: (card.steps as Array<{ words: string; state: string; reason?: string }>).map((s) => `${s.state}: ${s.words}${s.reason ? ` (${s.reason})` : ""}`),
        usage: card.usage,
      })),
    };
  });
}

async function request(page: Page, words: string, minutes: number, log: (name: string, data: unknown) => void, name: string) {
  const before = await panel(page).getByTestId("agent-card").count();
  await panel(page).getByTestId("agent-panel-input").fill(words);
  await panel(page).getByTestId("agent-panel-send").click();
  await expect(panel(page).getByTestId("agent-card")).toHaveCount(before + 1);
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline) {
    const state = await lastCard(page).getAttribute("data-state");
    if (state && !["starting", "running"].includes(state)) break;
    await page.waitForTimeout(5_000);
  }
  if (["starting", "running"].includes((await lastCard(page).getAttribute("data-state")) ?? "")) {
    await lastCard(page).getByRole("button", { name: /Stop/ }).click().catch(() => undefined);
    await expect(lastCard(page)).not.toHaveAttribute("data-state", /starting|running/, { timeout: 30_000 });
  }
  log(name, await snapshot(page));
}

test("the real brief on the real footage", async ({ page: throwaway, baseURL }) => {
  const minutes = Number(process.env.COBBLE_REAL_MINUTES ?? 10);
  test.setTimeout((minutes * 6 + 20) * 60_000);
  mkdirSync(OUT, { recursive: true });
  // COBBLE_REAL_PERSISTENT: a browser profile on disk, which gets the normal storage quota. A throwaway context gets
  // a small one, and a shoot of several GB does not fit.
  const profile = process.env.COBBLE_REAL_PERSISTENT ? mkdtempSync(join(tmpdir(), "cobble-real-profile-")) : "";
  const persistent = profile ? await chromium.launchPersistentContext(profile, { baseURL, acceptDownloads: true }) : null;
  const page = persistent ? await persistent.newPage() : throwaway;
  const log = (name: string, data: unknown) => writeFileSync(join(OUT, `${name}.json`), JSON.stringify(data, null, 2));
  const files = readFileSync(FILES, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-"));

  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  // Exports the agent makes are browser downloads: kept only in COBBLE_REAL_EXPORT_DIR (outside the repo), if given.
  const exportDir = process.env.COBBLE_REAL_EXPORT_DIR;
  const saved: string[] = [];
  page.on("download", (download) => {
    if (!exportDir) return;
    mkdirSync(exportDir, { recursive: true });
    const target = join(exportDir, download.suggestedFilename().replace(/[/\\]/g, "_"));
    void download.saveAs(target).then(() => saved.push(target));
  });
  await page.goto(`/?bridgePort=${port}`);
  // Home: start a new project (prompt 10, part 4 removed the format picker).
  const fresh = page.getByRole("button", { name: "New project", exact: true }).first();
  if (await fresh.waitFor({ timeout: 30_000 }).then(() => true, () => false)) await fresh.click();
  const token = (await page.getByTestId("agent-bridge-token").first().textContent({ timeout: 60_000 }) ?? "").trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const speech = new SpeechEngine({ root: ROOT.replace(/\/$/, "") });
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], speech });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, "raw-stream.jsonl") } });
  const mcp = new Mcp(`http://127.0.0.1:${port}/mcp`, token, "real-brief-check");
  try {
    await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await runs.check();
    if (process.env.COBBLE_REAL_MODEL) await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, process.env.COBBLE_REAL_MODEL);
    if (process.env.COBBLE_REAL_MODE) await page.evaluate(async (mode) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setMode(mode);
    }, process.env.COBBLE_REAL_MODE);

    // The person adds the footage the way they did: into the chat, which also puts it in the project. With
    // COBBLE_REAL_NO_ATTACH the agent makes the project and imports by path itself, as the brief asks.
    const startedAt = Date.now();
    if (!process.env.COBBLE_REAL_NO_ATTACH) {
      await page.getByTestId("chat-attach-input").setInputFiles(files);
      await expect.poll(async () => (await snapshot(page)).media.length, { timeout: 300_000 }).toBe(files.length);
      log("00-imported", { seconds: (Date.now() - startedAt) / 1000, ...(await snapshot(page)) });
      await page.waitForTimeout(Number(process.env.COBBLE_REAL_WAIT ?? 60) * 1000);
    }
    log("01-before-brief", await snapshot(page));
    // Transcription of every clip with sound, then what the agent's own tool returns.
    const transcribeMinutes = Number(process.env.COBBLE_REAL_TRANSCRIBE_MINUTES ?? 0);
    if (transcribeMinutes > 0) {
      const until = Date.now() + transcribeMinutes * 60_000;
      const timeline: Array<{ at: number; states: Record<string, string> }> = [];
      while (Date.now() < until) {
        const now = await snapshot(page);
        timeline.push({ at: Math.round((Date.now() - startedAt) / 1000), states: Object.fromEntries(now.media.filter((m) => m.type !== "image").map((m) => [m.name, `${m.transcript}:${m.words}`])) });
        if (now.media.filter((m) => m.type !== "image" && (m.channels ?? 0) > 0).every((m) => ["ready", "error"].includes(m.transcript))) break;
        await page.waitForTimeout(15_000);
      }
      log("01b-transcription", { timeline, final: await snapshot(page) });
      const status = await mcp.call("read_transcript", { statusOnly: true });
      const full = await mcp.call("read_transcript", {}, 300_000);
      writeFileSync(join(OUT, "01c-read-transcript-status.txt"), status);
      writeFileSync(join(OUT, "01d-read-transcript-sizes.json"), JSON.stringify({ chars: full.length, perClip: [...full.matchAll(/Source transcript for (\S+) “([^”]+)”/g)].map((m) => m[2]) }, null, 2));
    }
    if (process.env.COBBLE_REAL_SKIP_BRIEF) return;

    await request(page, readFileSync(BRIEF, "utf8"), minutes, log, "02-brief");
    const followUps = (process.env.COBBLE_REAL_FOLLOWUPS ?? "").split("|").map((line) => line.trim()).filter(Boolean);
    for (const [index, words] of followUps.entries()) await request(page, words, minutes, log, `0${3 + index}-follow-up`);
    if (process.env.COBBLE_REAL_RELOAD_FOLLOWUP) {
      const name = (await snapshot(page)).projectName as string;
      await page.waitForTimeout(2000);
      await page.reload();
      const tile = page.locator("article, li, div").filter({ hasText: name }).filter({ has: page.getByRole("button", { name: "Open", exact: true }) }).last();
      await tile.getByRole("button", { name: "Open", exact: true }).click({ timeout: 60_000 });
      const fresh = (await page.getByTestId("agent-bridge-token").first().textContent({ timeout: 60_000 }) ?? "").trim();
      gate.rotate(fresh);
      writeSession(sessionFile, { token: fresh, bridgePort: port, editorUrl: page.url(), pid: process.pid });
      await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
      if (process.env.COBBLE_REAL_MODE) await page.evaluate(async (mode) => {
        const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
        usePanel.getState().setMode(mode);
      }, process.env.COBBLE_REAL_MODE);
      log("08-reloaded", await snapshot(page));
      await request(page, process.env.COBBLE_REAL_RELOAD_FOLLOWUP, minutes, log, "09-after-reload");
    }
    log("10-exports", { saved });
  } finally {
    await persistent?.close().catch(() => undefined);
    // The profile holds copies of the footage: delete it.
    if (profile) rmSync(profile, { recursive: true, force: true });
    runs.stopAll();
    speech.download.stop();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
