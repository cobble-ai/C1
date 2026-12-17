#!/usr/bin/env node
/**
 * Runs every clip of the transcription test set through the editor in real Chrome, then scores the words.
 *
 *   node eval/transcribe-run.mjs [--engine browser|auto] [--only name,name] [--out dir] [--profile dir] [--port n]
 *
 * browser: the in-browser Whisper path only (the companion is not started).
 * auto:    the companion is started too, so the editor may pick its engine.
 * The clips come from eval/make-transcribe-set.mjs. Results go to <out>/results-<engine>.json.
 */
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { scoreClip } from "./transcribe-score.mjs";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const engine = flag("--engine", "browser");
const clipsDir = fileURLToPath(new URL("./runs/p8/clips/", import.meta.url));
const out = flag("--out", fileURLToPath(new URL("./runs/p8/", import.meta.url)));
// The eval profile already holds the browser model, cached for this one address.
const profile = flag("--profile", fileURLToPath(new URL("./runs/arrival/chrome/", import.meta.url)));
const port = Number(flag("--port", "5392"));
const bridgePort = Number(flag("--bridge-port", "47391"));
const truth = JSON.parse(readFileSync(join(clipsDir, "truth.json"), "utf8"));
const only = flag("--only", "")?.split(",").filter(Boolean);
// Longest last, so a crash on it costs the others nothing.
const names = Object.keys(truth).filter((name) => !only?.length || only.includes(name))
  .sort((a, b) => truth[a].seconds - truth[b].seconds);
const web = fileURLToPath(new URL("../apps/web", import.meta.url));
const bridgeDir = fileURLToPath(new URL("../packages/agent-bridge", import.meta.url));
mkdirSync(out, { recursive: true });

const log = (line) => console.log(`[transcribe] ${line}`);
const children = [];
function start(command, args, cwd, env = {}) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  let text = "";
  child.stdout.on("data", (chunk) => { text = (text + chunk).slice(-6000); });
  child.stderr.on("data", (chunk) => { text = (text + chunk).slice(-6000); });
  children.push(child);
  return () => text;
}

const sessionFile = join(out, `session-${engine}.json`);
const editorUrl = `http://127.0.0.1:${port}/`;
const viteLog = start(process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], web, {
  VITE_OPENREEL_E2E: "1", VITE_COBBLE: "1",
});
let bridgeLog = () => "";
if (engine !== "browser") {
  bridgeLog = start(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/serve.ts", "--port", String(bridgePort)], bridgeDir, {
    COBBLE_SESSION_FILE: sessionFile, COBBLE_EDITOR_URL: editorUrl, COBBLE_ROOT: fileURLToPath(new URL("..", import.meta.url)),
  });
}

const results = {};
let browser;
try {
  for (let i = 0; ; i += 1) {
    const ok = await fetch(editorUrl).then((r) => r.ok).catch(() => false);
    if (ok) break;
    if (i > 200) throw new Error(`editor did not start\n${viteLog()}`);
    await delay(250);
  }
  if (engine !== "browser") {
    for (let i = 0; !existsSync(sessionFile); i += 1) {
      if (i > 200) throw new Error(`companion did not start\n${bridgeLog()}`);
      await delay(250);
    }
  }
  let page;
  // A fresh browser for every clip: a clip that crashes the tab must not take the others with it.
  const open = async () => {
    await browser?.close().catch(() => undefined);
    // Chrome can outlive close() after a tab crash; this is the Chrome this script started, by its profile.
    spawnSync("pkill", ["-f", `user-data-dir=${profile}`]);
    await delay(1500);
    rmSync(join(profile, "SingletonLock"), { force: true });
    browser = await chromium.launchPersistentContext(profile, {
      headless: false,
      channel: "chrome",
      args: ["--enable-gpu", "--use-angle=metal", "--enable-unsafe-webgpu"],
      viewport: { width: 1440, height: 900 },
    });
    page = browser.pages()[0] ?? (await browser.newPage());
    page.on("pageerror", (error) => log(`page error: ${error.message}`));
    page.on("crash", () => log("page crashed"));
    browser.on("close", () => log("browser closed"));
    await page.route("**/__clips/**", (route) => {
      const name = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop());
      route.fulfill({ path: join(clipsDir, name) });
    });
    await page.addInitScript((value) => {
      localStorage.setItem("cobble-transcribe-engine", value);
    }, engine);
    await page.goto(engine === "browser" ? editorUrl : `${editorUrl}?bridgePort=${bridgePort}`);
    await page.waitForFunction(() => Boolean(window.__openreelE2E), null, { timeout: 120_000 });
  };

  for (const name of names) {
    await open();
    log(`${name}: start`);
    const started = Date.now();
    // What the editor says while it works, every 5 s, so a crash shows where it happened.
    const watch = setInterval(() => {
      page.evaluate(async () => {
        const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts");
        const entries = Object.values(getSourceTranscriptStore().getState().entries);
        const memory = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null;
        return entries.map((e) => `${e.status} ${e.message ?? ""}`).join(" | ") + (memory ? ` heap ${memory} MB` : "");
      }).then((text) => log(`  ${((Date.now() - started) / 1000).toFixed(0)}s ${text}`), () => undefined);
    }, 5000);
    // The file arrives the way a person's does: picked in a file input, so the browser reads it from disk.
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.type = "file";
      input.id = "harness-file";
      input.style.display = "none";
      document.body.appendChild(input);
    });
    await page.setInputFiles("#harness-file", join(clipsDir, name));
    const result = await page.evaluate(async ({ name }) => {
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts");
      const project = window.__openreelE2E.project;
      const file = document.getElementById("harness-file").files[0];
      const imported = await project.getState().importMedia(file);
      if (!imported.success) return { status: "import-failed", error: imported.error?.message ?? "import failed" };
      const media = project.getState().project.mediaLibrary.items.find((item) => item.name === name);
      if (!media) return { status: "import-failed", error: "not in the library" };
      const t0 = performance.now();
      const entry = await getSourceTranscriptStore().getState().transcribe(media);
      const seconds = (performance.now() - t0) / 1000;
      const words = (entry.record?.cues ?? []).flatMap((cue) =>
        cue.words?.length ? cue.words.map((w) => ({ text: w.text, start: w.startTime, end: w.endTime })) : [{ text: cue.text, start: cue.startTime, end: cue.endTime }],
      );
      return { status: entry.status, error: entry.error, engine: entry.record?.engine, seconds, words };
    }, { name }).catch((error) => ({ status: "harness-error", error: String(error?.message ?? error) }));
    clearInterval(watch);
    result.wall = (Date.now() - started) / 1000;
    result.score = scoreClip(truth[name], result.words ?? []);
    results[name] = result;
    log(`${name}: ${result.status} ${result.seconds?.toFixed(1) ?? "-"}s ${result.error ?? ""} wer=${result.score.wer} timing=${result.score.medianStartError}`);
    writeFileSync(join(out, `results-${engine}.json`), JSON.stringify(results, null, 2));
  }
} catch (error) {
  log(`stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  spawnSync("pkill", ["-f", `user-data-dir=${profile}`]);
  for (const child of children) child.kill("SIGTERM");
}
log(`wrote ${join(out, `results-${engine}.json`)} (${basename(profile)})`);
