/**
 * A real headless Claude Code makes a first cut of the sample shoot and then
 * four variations of it, in the real app. Both are filmed as they happen (the
 * page's own frames, with their own times) and the variations are scored.
 *
 *   node eval/variations.mjs [round]
 *
 * Every port is picked free. Logs go to eval/runs/<round>/; films to docs/demo/.
 */
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { scoreVariations } from "./variation-score.ts";
import { cutFacts } from "./snap.ts";

const repo = fileURLToPath(new URL("..", import.meta.url));
const web = join(repo, "apps/web");
const { chromium } = createRequire(join(web, "package.json"))("@playwright/test");
const round = process.argv[2] ?? "p7";
const out = join(repo, "eval/runs", round);
const films = join(repo, "docs/demo");
mkdirSync(out, { recursive: true });
mkdirSync(films, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "cobble-eval-"));

const freePort = async () => {
  for (;;) {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    server.close();
    if (port !== 47321 && port !== 47322) return port;
  }
};
const t0 = Date.now();
const log = (line) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${line}`);
const editorPort = await freePort();
const bridgePort = await freePort();
const vite = spawn("pnpm", ["exec", "vite", "--port", String(editorPort), "--strictPort", "--host", "127.0.0.1"], { cwd: web, stdio: "ignore", env: { ...process.env, VITE_OPENREEL_E2E: "1" } });
let companion;
let browser;

/** Film a page from the browser's own frames. Nothing is sped up, cut or drawn in. */
async function film(page, name) {
  const dir = join(work, name);
  mkdirSync(dir);
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = join(dir, `${frames.length}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, at: metadata.timestamp });
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1920, maxHeight: 1080 });
  return async () => {
    await cdp.send("Page.stopScreencast").catch(() => undefined);
    const list = frames.map((frame, i) => `file '${frame.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? frame.at + 1) - frame.at).toFixed(4)}`);
    writeFileSync(join(dir, "list.txt"), `${list.join("\n")}\nfile '${frames.at(-1).file}'\n`);
    const target = join(films, `${name}.mp4`);
    const made = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"), "-vf", "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", target], { encoding: "utf8" });
    if (made.status) throw new Error(made.stderr);
    log(`filmed ${target} (${frames.length} frames)`);
  };
}

async function ask(name, prompt, extra = []) {
  const startedAt = Date.now();
  const claude = spawn("claude", ["-p", prompt, "--output-format", "stream-json", "--verbose", "--mcp-config", join(out, "mcp.json"), "--strict-mcp-config",
    "--append-system-prompt", readFileSync(join(repo, "skill/SKILL.md"), "utf8"), "--allowedTools", "mcp__cobble,Agent,Task", "--permission-mode", "dontAsk", ...extra], { cwd: work, stdio: ["ignore", "pipe", "pipe"] });
  let raw = "";
  claude.stdout.on("data", (chunk) => { raw += chunk; });
  const timer = setTimeout(() => claude.kill("SIGTERM"), 15 * 60_000);
  const [code] = await once(claude, "exit");
  clearTimeout(timer);
  writeFileSync(join(out, `${name}.jsonl`), raw.replaceAll(token, "[token]"));
  const calls = [];
  const helpers = new Set();
  let text = "";
  for (const line of raw.split("\n")) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === "result") text = String(event.result ?? "");
    if (event.parent_tool_use_id) helpers.add(event.parent_tool_use_id);
    for (const block of event.message?.content ?? []) if (block.type === "tool_use") calls.push({ name: block.name, helper: event.parent_tool_use_id ?? null, input: block.input });
  }
  log(`${name}: exit ${code}, ${calls.length} calls, ${helpers.size} helpers. ${text.slice(0, 600)}`);
  return { seconds: Math.round((Date.now() - startedAt) / 1000), exit: code, calls: calls.length, helpers: helpers.size, tools: calls.map((call) => call.name.replace("mcp__cobble__", "")), text };
}

let token = "";
async function pair(page) {
  // The page never shows the token (prompt 22); the e2e build's hook gives it to this script's own bridge.
  token = String(await (await page.waitForFunction(() => window.__openreelE2E?.bridgeToken?.() || false)).jsonValue()).trim();
  companion = spawn("pnpm", ["--filter", "@openreel/agent-bridge", "start", "--", "--port", String(bridgePort)], { cwd: repo, env: { ...process.env, COBBLE_BRIDGE_TOKEN: token, COBBLE_EDITOR_ORIGIN: new URL(page.url()).origin }, stdio: ["pipe", "ignore", "ignore"] });
  await page.waitForFunction(() => document.querySelector('[data-testid="agent-bridge-chip"]')?.textContent.includes("Paired"), undefined, { timeout: 30_000 });
  writeFileSync(join(out, "mcp.json"), JSON.stringify({ mcpServers: { cobble: { type: "http", url: `http://127.0.0.1:${bridgePort}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 });
}

/** The shape eval/snap.ts reads, plus each caption's style. */
const read = (page) => page.evaluate(async () => {
  const { useVersions } = await import("/src/stores/versions-store.ts");
  const { useProjectStore } = await import("/src/stores/project-store.ts");
  const { projectOfVersion, rememberVersion } = await import("/src/agent-bridge/version-timeline.ts");
  rememberVersion();
  const { project } = useProjectStore.getState();
  const names = new Map(project.mediaLibrary.items.map((item) => [item.id, item.name.replace("talking-head.mp4", "talking-head.wav")]));
  const { set } = useVersions.getState();
  const versions = set.versions.map((version) => ({ id: version.id, name: version.name, opening: version.edits.opening, clips: version.edits.clips.map((clip) => ({ ...clip, media: names.get(clip.mediaId) })), captions: version.edits.captions }));
  const main = projectOfVersion(set.mainId);
  return { state: { duration: main.timeline.duration, clips: versions[0].clips, captions: versions[0].captions, versions, currentVersion: set.currentId, overlays: [] }, main: JSON.stringify([main.timeline, main.textClips, main.codeOverlays]) };
});

const result = { round };
try {
  for (let i = 0; i < 240; i += 1) { if (await fetch(`http://127.0.0.1:${editorPort}/`).then((r) => r.ok, () => false)) break; await delay(250); }
  browser = await chromium.launchPersistentContext(join(work, "chrome"), { channel: "chrome", headless: true, args: ["--enable-gpu", "--use-angle=metal"], viewport: { width: 1920, height: 1080 }, acceptDownloads: true });
  let page = browser.pages()[0];
  page.on("pageerror", (error) => log(`page error: ${error.message.slice(0, 200)}`));
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto(`http://127.0.0.1:${editorPort}/?firstRun=1&bridgePort=${bridgePort}`);
  await page.getByRole("button", { name: "Open the sample shoot" }).click({ timeout: 120_000 });
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: /skip|later|close/i }).first().click({ timeout: 2000 }).catch(() => undefined);
  await delay(3000);
  await pair(page);
  await page.evaluate(() => { document.querySelector('[data-testid="first-run"]')?.setAttribute("hidden", ""); });
  await page.screenshot({ path: join(out, "start.png") });

  let stop = await film(page, "first-cut");
  result.firstCut = await ask("first-cut", "Make the first cut.");
  await delay(2500);
  // Play the result once, so the film shows the cut.
  await page.evaluate(async () => {
    const { useTimelineStore } = await import("/src/stores/timeline-store.ts");
    const timeline = useTimelineStore.getState();
    timeline.seekTo(0);
    timeline.play();
  });
  await delay(14_000);
  await page.evaluate(async () => (await import("/src/stores/timeline-store.ts")).useTimelineStore.getState().pause());
  await stop();
  const before = await read(page);
  await page.screenshot({ path: join(out, "first-cut.png") });

  stop = await film(page, "four-variations");
  result.variations = await ask("variations", "Make four variations: a question hook, a bold-claim hook, faster pace, and bigger captions.");
  await delay(6000);
  await page.screenshot({ path: join(out, "variations.png") });
  await stop();
  const after = await read(page);

  // Where each attempt sits in the sample, from the word times that ship with it.
  const key = JSON.parse(readFileSync(join(repo, "eval/shoots/retakes.json"), "utf8"));
  const cues = JSON.parse(readFileSync(join(web, "public/sample/talking-head.words.json"), "utf8"));
  const lineOf = ["screen", "screen", "screen", "screen", "battery", "battery", "battery", "mic", "mic", "mic", "mic"];
  const attempt = ["screen-0", "screen-0", "screen-1", "screen-2", "battery-0", "battery-1", "battery-2", "mic-0", "mic-0", "mic-1", "mic-2"];
  const manifest = { id: "sample", duration: 44.5, pieces: cues.map((cue, i) => ({ kind: "speech", line: lineOf[i], attempt: attempt[i], text: cue.text, start: cue.startTime, end: cue.endTime })) };
  const facts = cutFacts(before.state.clips, manifest, key);
  result.firstCut.chosen = facts.chosen;
  result.firstCut.order = facts.order;
  result.variations.scored = scoreVariations(after.state, before.main, after.main, ["question", "claim", "pace", "captions"], manifest, key);
  result.variations.versions = after.state.versions.map((version) => ({ id: version.id, name: version.name, opening: version.opening }));
  writeFileSync(join(out, "states.json"), JSON.stringify({ before, after }, null, 1));
} catch (error) {
  result.error = error instanceof Error ? error.stack : String(error);
} finally {
  writeFileSync(join(out, "variations-score.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 1));
  await browser?.close().catch(() => undefined);
  companion?.kill("SIGTERM");
  vite.kill("SIGTERM");
  rmSync(join(out, "mcp.json"), { force: true });
  rmSync(work, { recursive: true, force: true });
}
process.exit(0);
