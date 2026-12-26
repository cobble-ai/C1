#!/usr/bin/env node
/**
 * Prompt 21's founder run: the real app, the real companion and the person's own installed Claude Code, in one
 * Chrome profile, driven one step at a time so each step can be chosen by looking at the screen (like a person).
 *
 *   COBBLE_FOUNDER_OUT=<folder outside the repo> node eval/founder-drive.mjs
 *
 * It starts the companion (packages/agent-bridge/src/serve.ts) and the editor (vite) the way `pnpm cobble` does, on
 * free ports (never 5173 or 47321) with its own session file, so it never touches .cobble/. Nothing here reads or
 * passes a login: the editor's Agent panel starts the person's own signed-in `claude`.
 *
 * Then it listens on 127.0.0.1:<control port> (printed, and written to <out>/control.json) for steps, one JSON per
 * POST /step. Every step is logged to <out>/steps.jsonl with how long it took:
 *   { op: "click", testId | text | selector, nth? }           a click (counts as one click)
 *   { op: "fill", testId | selector, value }                  typing (counts as typing, not a click)
 *   { op: "press", key }                                      a key
 *   { op: "files", testId | selector, paths: [...] }          files dropped / picked
 *   { op: "wait", testId | text, state?: "visible" | "hidden", timeout? }
 *   { op: "idle", minutes? }                                  waits for the agent's last card to finish (waiting time)
 *   { op: "text", testId? | selector? }                       the visible text (for reading the screen)
 *   { op: "shot", name }                                      a screenshot into <out>/shots/
 *   { op: "eval", js }                                        page.evaluate of an expression (for reading state)
 *   { op: "goto", path }
 *   { op: "note", video, step, kind, text }                   a note for the run log (confusing, bug, missing view)
 *   { op: "at", x, y }                                        a click at a place on the screen, for driving by sight (prompt 29)
 *   { op: "keys", value }                                     typing into whatever has the cursor
 *   { op: "paste", value }                                    the same in one go
 *   { op: "scroll", x, y, by }                                the wheel over a place
 *   { op: "choose", paths: [...] }                            answers the file picker the last click opened
 *   { op: "drop", x, y, paths: [...] }                        files dragged from the desktop onto a place
 *   { op: "stop" }
 */
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, createConnection } from "node:net";
import { createServer as createHttp } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const out = process.env.COBBLE_FOUNDER_OUT;
if (!out || out.startsWith(root)) {
  console.error("Set COBBLE_FOUNDER_OUT to a folder outside the repo.");
  process.exit(1);
}
const profile = process.env.COBBLE_FOUNDER_PROFILE ?? join(out, "chrome");
const mode = process.env.COBBLE_FOUNDER_MODE ?? "dev"; // dev: vite; preview: an already-running URL in COBBLE_FOUNDER_URL
// Where exports land. The real-footage run points this at ~/Movies/Prelaunch/_cobble-test/, the only place its exports may go.
const downloads = process.env.COBBLE_FOUNDER_DOWNLOADS ?? join(out, "downloads");
mkdirSync(join(out, "shots"), { recursive: true });
mkdirSync(downloads, { recursive: true });
mkdirSync(profile, { recursive: true });

const bindable = (port) => new Promise((resolve) => {
  const server = createServer();
  server.once("error", () => resolve(false));
  server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
});
const listening = (port) => new Promise((resolve) => {
  const socket = createConnection({ host: "127.0.0.1", port });
  const done = (value) => { socket.destroy(); resolve(value); };
  socket.once("connect", () => done(true));
  socket.once("error", () => done(false));
});
async function free(from) {
  for (let port = from; port < from + 200; port += 1) if (![5173, 47321, 47322].includes(port) && (await bindable(port)) && !(await listening(port))) return port;
  throw new Error(`no free port from ${from}`);
}

const editorPort = Number(process.env.COBBLE_FOUNDER_EDITOR_PORT ?? (await free(5410)));
const bridgePort = Number(process.env.COBBLE_FOUNDER_BRIDGE_PORT ?? (await free(47410)));
const controlPort = await free(47610);
const editorUrl = process.env.COBBLE_FOUNDER_URL ?? `http://localhost:${editorPort}/`;
const sessionFile = join(out, "session.json");
const env = { ...process.env, COBBLE_SESSION_FILE: sessionFile, COBBLE_EDITOR_URL: editorUrl, COBBLE_ROOT: root, VITE_COBBLE: "1", VITE_OPENREEL_E2E: "1", COBBLE_RUN_LOG: join(out, "agent-stream.jsonl") };

const children = [];
function start(name, args, cwd) {
  // stdin stays open: the companion stops when it closes, the way pnpm cobble runs it.
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  let log = "";
  const keep = (chunk) => { log = (log + chunk).slice(-20000); appendFileSync(join(out, `${name}.log`), chunk); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  children.push(child);
  return { child, log: () => log };
}
// COBBLE_FOUNDER_BRIDGE=none (prompt 22's stranger test): no companion from the repository. The person downloads
// cobble-bridge.mjs from the page and runs the command it shows, on this bridge port (passed as ?bridgePort=).
const ownBridge = process.env.COBBLE_FOUNDER_BRIDGE !== "none";
const bridge = ownBridge
  ? start("companion", ["node_modules/tsx/dist/cli.mjs", "src/serve.ts", "--port", String(bridgePort)], join(root, "packages/agent-bridge"))
  : { log: () => "ready 0" };
if (mode === "dev") start("editor", ["node_modules/vite/bin/vite.js", "--port", String(editorPort), "--strictPort", "--host", "localhost"], join(root, "apps/web"));
for (let i = 0; ; i += 1) {
  if (/ready \d+/.test(bridge.log())) {
    const response = await fetch(editorUrl).catch(() => null);
    if (response?.ok) break;
  }
  if (i > 600) throw new Error(`did not start\n${bridge.log()}`);
  await delay(250);
}

const context = await chromium.launchPersistentContext(profile, {
  channel: process.env.COBBLE_FOUNDER_CHANNEL ?? "chrome",
  headless: process.env.COBBLE_FOUNDER_HEADED !== "1",
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
  downloadsPath: downloads,
  // A person can paste what Copy put on the clipboard; the driver reads it the same way.
  permissions: ["clipboard-read", "clipboard-write"],
});
const page = context.pages()[0] ?? (await context.newPage());
const consoleLines = [];
page.on("console", (message) => {
  const line = `[${message.type()}] ${message.text()}`;
  consoleLines.push(line);
  appendFileSync(join(out, "console.log"), `${new Date().toISOString()} ${line}\n`);
});
page.on("pageerror", (error) => appendFileSync(join(out, "console.log"), `${new Date().toISOString()} [pageerror] ${error.message}\n`));
page.on("download", async (download) => {
  const file = join(downloads, download.suggestedFilename());
  await download.saveAs(file).catch(() => {});
  await download.delete().catch(() => {});
  appendFileSync(join(out, "steps.jsonl"), `${JSON.stringify({ at: Date.now(), op: "download", file })}\n`);
});
let chooser = null;
page.on("filechooser", (picker) => { chooser = picker; });
// With COBBLE_FOUNDER_BRIDGE=none and no port of its own, the page finds the bridge the person starts, as it does for them.
await page.goto(process.env.COBBLE_FOUNDER_BRIDGE === "none" && !process.env.COBBLE_FOUNDER_BRIDGE_PORT ? editorUrl : `${editorUrl}?bridgePort=${bridgePort}`);

const locate = (step) => {
  let target;
  if (step.testId) target = page.getByTestId(step.testId);
  else if (step.role) target = page.getByRole(step.role, { name: step.name, exact: step.exact ?? false });
  else if (step.text) target = page.getByText(step.text, { exact: step.exact ?? false });
  else target = page.locator(step.selector);
  if (step.within) target = page.getByTestId(step.within).locator(target);
  return step.nth === undefined ? (step.last ? target.last() : target.first()) : target.nth(step.nth);
};
const lastCard = () => page.getByTestId("agent-panel").getByTestId("agent-card").last();
async function idle(minutes = 10) {
  const deadline = Date.now() + minutes * 60_000;
  await delay(1500);
  while (Date.now() < deadline) {
    const state = await lastCard().getAttribute("data-state", { timeout: 1000 }).catch(() => null);
    const asking = await page.getByTestId("tiny-question").count().catch(() => 0);
    if ((state && !["starting", "running"].includes(state)) || asking) return { state, asking: asking > 0 };
    await delay(750);
  }
  return { state: "timeout" };
}

async function run(step) {
  const timeout = step.timeout ?? 20_000;
  switch (step.op) {
    case "click": await locate(step).click({ timeout, force: step.force ?? false }); return {};
    case "fill": await locate(step).fill(step.value, { timeout }); return {};
    case "type": await locate(step).pressSequentially(step.value, { timeout, delay: 5 }); return {};
    case "press": await page.keyboard.press(step.key); return {};
    case "files": await locate(step).setInputFiles(step.paths, { timeout }); return {};
    case "wait": await locate(step).waitFor({ state: step.state ?? "visible", timeout }); return {};
    case "idle": return idle(step.minutes);
    case "text": return { text: (await (step.testId || step.selector || step.text ? locate(step) : page.locator("body")).innerText({ timeout })).slice(0, step.max ?? 6000) };
    case "shot": {
      const path = join(out, "shots", `${step.name}.png`);
      await page.screenshot({ path, fullPage: false });
      return { path };
    }
    case "at": await page.mouse.click(step.x, step.y); await delay(400); return { picker: chooser ? "a file picker is open: use choose" : undefined };
    case "keys": await page.keyboard.type(step.value, { delay: 5 }); return {};
    case "paste": await page.keyboard.insertText(step.value); return {};
    case "scroll": await page.mouse.move(step.x, step.y); await page.mouse.wheel(0, step.by); await delay(300); return {};
    case "choose": {
      if (!chooser) throw new Error("no file picker is open");
      const picker = chooser;
      chooser = null;
      await picker.setFiles(step.paths);
      return {};
    }
    case "drop": {
      // Playwright can't drag from the desktop: the files go through a hidden input into a real drop on what is there.
      const input = await page.evaluateHandle(() => { const el = document.createElement("input"); el.type = "file"; el.multiple = true; el.style.display = "none"; document.body.append(el); return el; });
      await input.setInputFiles(step.paths);
      await input.evaluate((el, { x, y }) => {
        const data = new DataTransfer();
        for (const file of el.files) data.items.add(file);
        const target = document.elementFromPoint(x, y);
        for (const type of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: x, clientY: y }));
        el.remove();
      }, { x: step.x, y: step.y });
      return {};
    }
    case "eval": return { value: await page.evaluate(step.js) };
    case "goto": await page.goto(new URL(step.path, editorUrl).toString()); return {};
    case "console": return { lines: consoleLines.slice(-(step.n ?? 30)) };
    case "note": return {};
    case "stop": setTimeout(stopAll, 200); return {};
    default: throw new Error(`unknown op ${step.op}`);
  }
}

async function stopAll() {
  await context.close().catch(() => {});
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(0), 800);
}
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);

createHttp(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const step = JSON.parse(body || "{}");
  const started = Date.now();
  let result;
  try { result = { ok: true, ...(await run(step)) }; } catch (error) { result = { ok: false, error: String(error?.message ?? error).split("\n").slice(0, 6).join("\n") }; }
  const took = Date.now() - started;
  const { text: _text, value: _value, lines: _lines, ...logged } = result;
  appendFileSync(join(out, "steps.jsonl"), `${JSON.stringify({ at: started, took, ...step, js: step.js?.slice(0, 200), result: logged })}\n`);
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ took, ...result }));
}).listen(controlPort, "127.0.0.1", () => {
  writeFileSync(join(out, "control.json"), JSON.stringify({ controlPort, editorUrl, bridgePort }));
  console.log(`founder-drive ready: control ${controlPort}, editor ${editorUrl}, companion ${bridgePort}`);
});
