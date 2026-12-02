/**
 * One headless first cut of the synthetic retakes shoot, through the companion.
 *
 * Claude Code is the editor. This script only opens the project, transcribes,
 * and writes down what the agent did. It does not choose takes.
 *
 *   node eval/drive.mjs
 *
 * Logs go to eval/runs/arrival/ (gitignored). A summary is printed.
 */
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const repo = fileURLToPath(new URL("..", import.meta.url));
const web = fileURLToPath(new URL("../apps/web", import.meta.url));
const out = fileURLToPath(new URL("./runs/arrival/", import.meta.url));
const shoot = "/tmp/cobble-test-shoot";
const editorPort = 5392;
const tools = [
  "read_project", "read_timeline", "read_media", "read_transcript", "read_takes", "read_frames",
  "edit_keep", "edit_cut", "edit_trim", "edit_split", "edit_reorder", "edit_delete", "edit_add_clip",
  "edit_add_overlay", "edit_captions", "edit_text", "edit_volume", "edit_speed", "undo", "redo",
  "play_range", "export_project", "list_overlay_examples", "create_code_overlay", "render_overlay_frames",
  "list_versions", "create_version", "switch_version", "diff_versions", "export_versions", "edit_opening",
  "what_can_you_do",
].map((name) => `mcp__cobble__${name}`).join(",");

mkdirSync(out, { recursive: true });
rmSync(`${out}/chrome`, { recursive: true, force: true });

function log(line) {
  console.log(`[drive] ${line}`);
}

const vite = spawn("pnpm", ["exec", "vite", "--port", String(editorPort), "--strictPort", "--host", "127.0.0.1"], {
  cwd: web,
  env: { ...process.env, VITE_OPENREEL_E2E: "1" },
  stdio: ["ignore", "pipe", "pipe"],
});
let viteLog = "";
vite.stderr.on("data", (chunk) => { viteLog += chunk; });
vite.stdout.on("data", (chunk) => { viteLog += chunk; });

async function waitForEditor() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${editorPort}/`);
      if (response.ok) return;
    } catch { /* still starting */ }
    await delay(250);
  }
  throw new Error(`editor did not start\n${viteLog.slice(-800)}`);
}

let browser;
let companion;
try {
  await waitForEditor();
  log("editor up");
  browser = await chromium.launchPersistentContext(`${out}/chrome`, {
    channel: "chrome",
    headless: true,
    args: ["--enable-gpu", "--use-angle=metal", "--enable-unsafe-webgpu"],
    viewport: { width: 1440, height: 900 },
  });
  const page = browser.pages()[0] ?? await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message.slice(0, 300)));
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`http://127.0.0.1:${editorPort}/`);
  await page.getByRole("button", { name: /Horizontal/ }).click();
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 120_000 });
  await page.locator('[data-tour="assets"] input[type="file"]').setInputFiles([
    `${shoot}/talking-head.wav`,
    `${shoot}/broll-blue-street.mp4`,
    `${shoot}/broll-test-pattern.mp4`,
  ]);
  await page.getByLabel("Select media talking-head.wav").waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: "Media actions for talking-head.wav" }).click();
  await page.getByRole("menuitem", { name: "Add to timeline" }).click();
  await page.getByRole("button", { name: "Match Video" }).click({ timeout: 8_000 }).catch(() => undefined);
  log("clip on the timeline");

  await page.getByRole("button", { name: "Takes", exact: true }).click({ timeout: 60_000 });
  const panel = page.getByTestId("takes-panel");
  const transcribe = panel.getByRole("listitem").filter({ hasText: "talking-head.wav" }).getByTestId("takes-transcribe");
  await transcribe.waitFor({ timeout: 60_000 });
  const started = Date.now();
  await transcribe.click();
  const lines = panel.getByTestId("take-line");
  for (;;) {
    if (await lines.first().isVisible().catch(() => false)) break;
    const alert = await panel.getByRole("alert").allInnerTexts().catch(() => []);
    if (alert.length && !/transcrib|load|model|%/i.test(alert.join(" "))) {
      throw new Error(`transcription failed: ${alert.join(" ")}`);
    }
    if (Date.now() - started > 20 * 60_000) throw new Error(`transcription still running after 20 min. ${alert.join(" ")}`);
    if (Math.floor((Date.now() - started) / 1000) % 15 === 0) log(`transcribing ${((Date.now() - started) / 1000).toFixed(0)}s ${alert.join(" ").slice(0, 160)}`);
    await delay(500);
  }
  log(`takes ready in ${((Date.now() - started) / 1000).toFixed(1)}s, ${await lines.count()} lines`);

  const token = (await page.getByTestId("agent-bridge-chip").locator("code").innerText()).trim();
  if (token.length < 16) throw new Error("the editor did not show a pairing token");
  companion = spawn("pnpm", ["--filter", "@openreel/agent-bridge", "start", "--", "--token", token], {
    cwd: repo,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let companionLog = "";
  companion.stderr.on("data", (chunk) => { companionLog += chunk; });
  for (let i = 0; i < 40; i += 1) {
    if ((await page.getByTestId("agent-bridge-chip").innerText()).includes("Paired")) break;
    if (companion.exitCode !== null) throw new Error(`companion exited\n${companionLog}`);
    await delay(250);
  }
  const chip = await page.getByTestId("agent-bridge-chip").innerText();
  if (!chip.includes("Paired")) throw new Error(`editor did not pair. chip: ${chip.replace(token, "[token]")}\n${companionLog}`);
  log("paired");

  const mcpPath = `${out}/mcp.json`;
  writeFileSync(mcpPath, JSON.stringify({
    mcpServers: {
      cobble: {
        type: "http",
        url: "http://127.0.0.1:47321/mcp",
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  }));
  const skill = readFileSync(`${repo}/skill/SKILL.md`, "utf8");
  const claude = spawn("claude", [
    "-p", "Make the first cut. The shoot is the clip on the timeline. B-roll is already imported. Report in one line.",
    "--output-format", "stream-json",
    "--verbose",
    "--mcp-config", mcpPath,
    "--strict-mcp-config",
    "--append-system-prompt", skill,
    "--allowedTools", tools,
    "--permission-mode", "dontAsk",
    "--permission-prompts", "none",
  ], { cwd: repo, stdio: ["ignore", "pipe", "pipe"] });
  let raw = "";
  claude.stdout.on("data", (chunk) => { raw += chunk; });
  let err = "";
  claude.stderr.on("data", (chunk) => { err += chunk; });
  const timer = setTimeout(() => claude.kill("SIGTERM"), 12 * 60_000);
  const [code] = await once(claude, "exit");
  clearTimeout(timer);
  const redacted = raw.replaceAll(token, "[token]");
  writeFileSync(`${out}/claude.stream.jsonl`, redacted);
  writeFileSync(`${out}/claude.stderr.txt`, err.replaceAll(token, "[token]"));
  const calls = [];
  for (const line of redacted.split("\n")) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const content = event.message?.content ?? event.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type === "tool_use") calls.push({ name: block.name, input: block.input });
      if (block.type === "tool_result") calls.push({ result: typeof block.content === "string" ? block.content.slice(0, 500) : block.content });
    }
  }
  writeFileSync(`${out}/calls.json`, JSON.stringify(calls, null, 2));
  const takesText = await panel.innerText();
  writeFileSync(`${out}/takes.txt`, takesText);
  const summary = {
    claudeExit: code,
    toolCalls: calls.filter((call) => call.name).length,
    paired: true,
    lines: await lines.count(),
    pageErrors: pageErrors.slice(0, 5),
    result: redacted.split("\n").filter((line) => line.includes('"type":"result"')).slice(-1)[0]?.slice(0, 800) ?? "",
  };
  writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2));
  log(JSON.stringify(summary));
} finally {
  await browser?.close().catch(() => undefined);
  companion?.kill("SIGTERM");
  vite.kill("SIGTERM");
}
