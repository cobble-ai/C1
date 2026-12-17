/**
 * One scored run of one shoot: the prompt 4 driver (eval/drive.mjs) with the
 * shoot, ports and scoring made explicit. Claude Code headless is the editor.
 * This script imports the shoot, transcribes it, sends the seven prompts, reads
 * the editor after each one, and scores with eval/score.ts and eval/follow-ups.ts.
 *
 *   COBBLE_ROUND=1 COBBLE_SHOOT=retakes COBBLE_SHOOTS=<dir from make-shoots.mjs> node eval/loop.mjs
 *
 * Ports are picked free at start. The default companion port is never used.
 * Logs go to eval/runs/<round>/<shoot>/ (gitignored). score.json is the result.
 */
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, cpSync, existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { scoreRun, splitVoice, NUMBERS } from "./snap.ts";
import { scoreVisible } from "./visible.mjs";
import { spawnSync } from "node:child_process";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const repo = fileURLToPath(new URL("..", import.meta.url));
const web = fileURLToPath(new URL("../apps/web", import.meta.url));
const round = process.env.COBBLE_ROUND ?? "x";
const shootId = process.env.COBBLE_SHOOT ?? "retakes";
const shootsDir = process.env.COBBLE_SHOOTS;
if (!shootsDir) throw new Error("Set COBBLE_SHOOTS to the folder eval/make-shoots.mjs wrote.");
const shoot = join(shootsDir, shootId);
const key = JSON.parse(readFileSync(new URL(`./shoots/${shootId}.json`, import.meta.url), "utf8"));
const rawManifest = JSON.parse(readFileSync(join(shoot, "manifest.json"), "utf8"));
// Silences inside each voice piece, from its own audio, so the scorer sees pauses inside a line (snap.ts splitVoice).
function silencesIn(file) {
  // silencedetect reports on stderr.
  const text = spawnSync("ffmpeg", ["-v", "info", "-i", file, "-af", "silencedetect=noise=-40dB:d=0.12", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const out = [];
  let start = null;
  for (const line of text.split("\n")) {
    const a = /silence_start: ([\d.]+)/.exec(line);
    const b = /silence_end: ([\d.]+)/.exec(line);
    if (a) start = Number(a[1]);
    if (b && start !== null) { out.push({ start, end: Number(b[1]) }); start = null; }
  }
  return out;
}
const speechFile = join(shoot, "talking-head.wav");
const manifest = splitVoice(rawManifest, silencesIn(speechFile));
const out = fileURLToPath(new URL(`./runs/${round}/${shootId}/`, import.meta.url));
// Each run gets its own copy of the profile that already holds the speech model.
const baseProfile = fileURLToPath(new URL("./runs/arrival/chrome/", import.meta.url));
const profile = join(out, "chrome");

const [numberWord] = NUMBERS[shootId];

const tools = [
  "read_project", "read_timeline", "read_media", "read_transcript", "read_takes", "read_frames",
  "edit_keep", "edit_cut", "edit_trim", "edit_split", "edit_reorder", "edit_delete", "edit_add_clip",
  "edit_add_overlay", "edit_captions", "edit_text", "edit_volume", "edit_speed", "undo", "redo",
  "play_range", "export_project", "list_overlay_examples", "place_overlay_template", "create_code_overlay",
  "edit_code_overlay", "remove_code_overlay", "list_code_overlays", "read_overlay_error", "read_overlay_code",
  "render_overlay_frames", "read_export_frames",
  "list_versions", "create_version", "switch_version", "diff_versions", "export_versions", "edit_opening",
  "what_can_you_do",
].map((name) => `mcp__cobble__${name}`).join(",");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

let editorPort = await freePort();
let bridgePort = await freePort();
while (bridgePort === 47321 || bridgePort === editorPort) bridgePort = await freePort();
while (editorPort === 47321) editorPort = await freePort();

mkdirSync(out, { recursive: true });
if (!existsSync(profile)) cpSync(baseProfile, profile, { recursive: true, filter: (src) => !/Singleton|lockfile/i.test(src) });

const t0 = Date.now();
function log(line) {
  console.log(`[${round}/${shootId} ${((Date.now() - t0) / 1000).toFixed(0)}s] ${line}`);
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
  for (let i = 0; i < 240; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${editorPort}/`);
      if (response.ok) return;
    } catch { /* still starting */ }
    await delay(250);
  }
  throw new Error(`editor did not start\n${viteLog.slice(-800)}`);
}

async function readState(page) {
  return page.evaluate(async () => {
    const hook = window.__openreelE2E;
    const project = hook?.project?.getState?.().project;
    if (!project) return null;
    const { useVersions } = await import("/src/stores/versions-store.ts");
    const names = new Map((project.mediaLibrary?.items ?? []).map((item) => [item.id, item.name]));
    const clips = project.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({
      id: clip.id, track: track.id, trackType: track.type, mediaId: clip.mediaId, media: names.get(clip.mediaId) ?? clip.mediaId,
      start: clip.startTime, duration: clip.duration, inPoint: clip.inPoint, speed: clip.speed ?? 1,
    })));
    const captions = (project.timeline.subtitles ?? []).map((cue) => ({ text: cue.text ?? "", start: cue.startTime, end: cue.endTime }));
    const set = useVersions.getState().set;
    const versions = set.versions.map((version) => ({
      id: version.id, name: version.name, opening: version.edits.opening ?? "",
      clips: version.edits.clips.map((clip) => ({ ...clip, media: names.get(clip.mediaId) ?? clip.mediaId })),
      captions: version.edits.captions.map((cue) => ({ text: cue.text, start: cue.start, end: cue.end })),
    }));
    const overlays = [
      ...(project.codeOverlays ?? []).map((item) => ({ start: item.start, end: item.start + item.duration, code: `${item.code}\n${JSON.stringify(item.params ?? {})}`, template: item.template, params: item.params ?? {} })),
      ...(project.textClips ?? []).map((clip) => ({ start: clip.startTime, end: clip.startTime + clip.duration, code: clip.text ?? "", text: clip.text ?? "" })),
    ];
    return { duration: project.timeline.duration, clips, captions, versions, currentVersion: set.currentId, overlays };
  });
}

const firstCutPrompt = key.script
  ? `Make the first cut. The script is: ${key.script.map((line) => `"${line}"`).join(" ")} The shoot is the clip on the timeline. B-roll is already imported. Report in one line.`
  : "Make the first cut. The shoot is the clip on the timeline. B-roll is already imported. Report in one line.";
const versionsPrompt = key.versionChange === "pace" ? "Make three versions at different paces." : "Make three versions with different hooks.";
const prompts = [
  ["first-cut", firstCutPrompt],
  ["three-hooks", versionsPrompt],
  ["counting-number", `Add a counting number where I say ${numberWord}.`],
  ["tighter-pauses", "Tighten the pauses a bit more."],
  ["captions", "Captions three words max."],
  ["undo", "Undo that last change."],
  ["export", "Export all versions."],
];

let browser;
let companion;
let mcpFile = "";
const summary = { round, shoot: shootId, holdout: key.holdout === true, editorPort, bridgePort, prompts: [], interrupted: null };
try {
  await waitForEditor();
  log(`editor up on ${editorPort}`);
  browser = await chromium.launchPersistentContext(profile, {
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
  const url = `http://127.0.0.1:${editorPort}/?bridgePort=${bridgePort}`;
  await page.goto(url);
  const cdp = await browser.newCDPSession(page);
  await cdp.send("Storage.clearDataForOrigin", { origin: `http://127.0.0.1:${editorPort}`, storageTypes: "indexeddb,local_storage" });
  await page.goto(url);
  await page.getByRole("button", { name: /Horizontal/ }).click({ timeout: 120_000 });
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 120_000 });
  const files = readdirSync(shoot).filter((name) => /\.(wav|mp4)$/.test(name)).map((name) => join(shoot, name));
  await page.locator('[data-tour="assets"] input[type="file"]').setInputFiles(files);
  await page.getByLabel("Select media talking-head.wav").waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: "Media actions for talking-head.wav" }).click();
  await page.getByRole("menuitem", { name: "Add to timeline" }).click();
  await page.getByRole("button", { name: "Match Video" }).click({ timeout: 8_000 }).catch(() => undefined);
  log("clip on the timeline");

  // The companion first, so the editor transcribes with its on-device engine (prompt 8, part 1).
  const token = (await page.getByTestId("agent-bridge-chip").locator("code").innerText()).trim();
  if (token.length < 16) throw new Error("the editor did not show a pairing token");
  companion = spawn("pnpm", ["--filter", "@openreel/agent-bridge", "start", "--", "--port", String(bridgePort)], {
    cwd: repo,
    // The token goes in the environment, never on a command line (AUDIT.md M5).
    env: { ...process.env, COBBLE_BRIDGE_TOKEN: token, COBBLE_EDITOR_ORIGIN: new URL(page.url()).origin },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let companionLog = "";
  companion.stderr.on("data", (chunk) => { companionLog += chunk; });
  for (let i = 0; i < 80; i += 1) {
    if ((await page.getByTestId("agent-bridge-chip").innerText()).includes("Paired")) break;
    if (companion.exitCode !== null) throw new Error(`companion exited\n${companionLog.replaceAll(token, "[token]")}`);
    await delay(250);
  }
  const chip = await page.getByTestId("agent-bridge-chip").innerText();
  if (!chip.includes("Paired")) throw new Error(`editor did not pair. chip: ${chip.replace(token, "[token]")}\n${companionLog.replaceAll(token, "[token]")}`);
  log(`paired on ${bridgePort}`);

  await page.getByRole("button", { name: "Takes", exact: true }).click({ timeout: 60_000 });
  const panel = page.getByTestId("takes-panel");
  const transcribe = panel.getByRole("listitem").filter({ hasText: "talking-head.wav" }).getByTestId("takes-transcribe");
  await transcribe.waitFor({ timeout: 60_000 });
  const started = Date.now();
  await transcribe.click();
  const lines = panel.getByTestId("take-line");
  let lastLog = 0;
  for (;;) {
    if (await lines.first().isVisible().catch(() => false)) break;
    const alert = await panel.getByRole("alert").allInnerTexts().catch(() => []);
    if (alert.length && !/transcrib|load|model|%/i.test(alert.join(" "))) throw new Error(`transcription failed: ${alert.join(" ")}`);
    if (Date.now() - started > 20 * 60_000) throw new Error(`transcription still running after 20 min. ${alert.join(" ")}`);
    if (Date.now() - lastLog > 30_000) { lastLog = Date.now(); log(`transcribing ${alert.join(" ").slice(0, 120)}`); }
    await delay(500);
  }
  summary.transcribeSeconds = Number(((Date.now() - started) / 1000).toFixed(1));
  summary.takeLines = await lines.count();
  // Which engine did the work (prompt 8: the companion's whisper.cpp when it is installed).
  summary.transcribeEngine = (await page.locator("body").innerText()).split("\n").find((line) => /whisper|speech engine|this computer|in the browser/i.test(line)) ?? "";
  log(`takes ready in ${summary.transcribeSeconds}s, ${summary.takeLines} lines`);


  const mcpPath = join(out, "mcp.json");
  // Readable by this user only, and deleted when the run ends (AUDIT.md M5).
  writeFileSync(mcpPath, JSON.stringify({ mcpServers: { cobble: { type: "http", url: `http://127.0.0.1:${bridgePort}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 });
  mcpFile = mcpPath;
  const skill = readFileSync(join(repo, "skill/SKILL.md"), "utf8");
  let sessionId = "";
  const states = {};
  const exportNames = [];
  for (const [name, prompt] of prompts) {
    const args = [
      "-p", prompt, "--output-format", "stream-json", "--verbose",
      "--mcp-config", mcpPath, "--strict-mcp-config",
      "--append-system-prompt", skill,
      "--allowedTools", tools,
      "--permission-mode", "dontAsk", "--permission-prompts", "none",
    ];
    if (sessionId) args.push("--resume", sessionId);
    const startedAt = Date.now();
    const claude = spawn("claude", args, { cwd: out, stdio: ["ignore", "pipe", "pipe"] });
    let raw = "";
    claude.stdout.on("data", (chunk) => { raw += chunk; });
    let err = "";
    claude.stderr.on("data", (chunk) => { err += chunk; });
    const timer = setTimeout(() => claude.kill("SIGTERM"), 10 * 60_000);
    const [code] = await once(claude, "exit");
    clearTimeout(timer);
    const redacted = raw.replaceAll(token, "[token]");
    writeFileSync(join(out, `${name}.jsonl`), redacted);
    writeFileSync(join(out, `${name}.stderr.txt`), err.replaceAll(token, "[token]"));
    const calls = [];
    let finalText = "";
    let limited = false;
    for (const line of redacted.split("\n")) {
      if (!line.trim()) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (typeof event.session_id === "string") sessionId = event.session_id;
      if (event.type === "result") {
        finalText = String(event.result ?? "");
        if (event.is_error && /limit|rate|overloaded|529|429/i.test(finalText)) limited = true;
      }
      const content = event.message?.content ?? event.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block.type === "tool_use") calls.push({ name: block.name, input: block.input });
        if (block.type === "tool_result") {
          const text = typeof block.content === "string" ? block.content : (block.content ?? []).map((part) => part.text ?? "").join(" ");
          calls.push({ result: text.slice(0, 600), isError: block.is_error === true });
          for (const match of text.matchAll(/Done\.\s+(?:Saved\s+)?([^\n]*?)(?:\s+as downloads)?\.\s+The text file/g)) exportNames.push(...match[1].split(/,\s*/).map((name) => name.replace(/\s*\([^)]*\)$/, "")));
        }
      }
    }
    if (/usage limit|rate limit/i.test(err)) limited = true;
    writeFileSync(join(out, `${name}.calls.json`), JSON.stringify(calls, null, 2));
    const state = await readState(page);
    states[name] = state;
    const toolCalls = calls.filter((call) => call.name);
    summary.prompts.push({
      name, exit: code, ms: Date.now() - startedAt, toolCalls: toolCalls.length,
      notDone: calls.filter((call) => typeof call.result === "string" && /^Not done|^Can't tell/.test(call.result)).length,
      offTools: toolCalls.filter((call) => !call.name.startsWith("mcp__cobble__")).map((call) => call.name),
      finalText: finalText.slice(0, 400),
      limited,
    });
    log(`${name} exit ${code} tools ${toolCalls.length} in ${((Date.now() - startedAt) / 1000).toFixed(0)}s${limited ? " LIMITED" : ""}`);
    if (limited) { summary.interrupted = `usage or rate limit during ${name}`; break; }
  }
  writeFileSync(join(out, "states.json"), JSON.stringify(states, null, 2));
  summary.pageErrors = pageErrors.slice(0, 5);

  if (!summary.interrupted) Object.assign(summary, scoreRun(states, manifest, key, exportNames, shootId));

  // What a person gets: the MP4 files the export made, copied out of the page and scored by eye and ear.
  if (!summary.interrupted) {
    const exported = await page.evaluate(async () => {
      const { exportedNames, exportedFile } = await import("/src/agent-bridge/export-mp4.ts");
      const out = [];
      for (const name of exportedNames()) {
        const file = exportedFile(name);
        if (!file || !name.endsWith(".mp4")) continue;
        const bytes = new Uint8Array(await file.blob.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        out.push({ name, data: btoa(binary) });
      }
      return out;
    });
    const filesDir = join(out, "exported");
    mkdirSync(filesDir, { recursive: true });
    const files = exported.map((file) => {
      const path = join(filesDir, file.name);
      writeFileSync(path, Buffer.from(file.data, "base64"));
      return { name: file.name, path };
    });
    summary.exportedFiles = files.map((file) => file.name);
    summary.visible = files.length
      ? scoreVisible({ files, state: states.export, manifest, key, speechFile, work: join(out, "frames") })
      : { summary: { files: 0, total: 0, note: "no MP4 was exported" }, files: [] };
  }
} catch (error) {
  summary.error = error instanceof Error ? error.message.slice(0, 1500) : String(error);
  log(`ERROR ${summary.error}`);
} finally {
  summary.wallSeconds = Number(((Date.now() - t0) / 1000).toFixed(0));
  summary.agentRuns = summary.prompts.length;
  writeFileSync(join(out, "score.json"), JSON.stringify(summary, null, 2));
  await browser?.close().catch(() => undefined);
  companion?.kill("SIGTERM");
  vite.kill("SIGTERM");
  await delay(1000);
  rmSync(profile, { recursive: true, force: true });
  if (mcpFile) rmSync(mcpFile, { force: true });
  log(JSON.stringify({ score: summary.score, visible: summary.visible?.summary, followUps: summary.followUps?.map((check) => `${check.id}:${check.pass ? "pass" : "fail"}`), error: summary.error }));
}
