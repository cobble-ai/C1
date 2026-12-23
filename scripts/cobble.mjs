#!/usr/bin/env node
/**
 * pnpm cobble: starts the editor and the companion together.
 *
 * Prints the address to open and the command that connects an agent. Ctrl+C
 * stops both. The editor always comes back on the same address, because the
 * browser keeps projects per address.
 *
 *   --background       start it and return; it keeps running after this terminal closes
 *   --stop             stop one that is running
 *   --port <n>         editor port, the first time (default 5173, or the next free one)
 *   --bridge-port <n>  companion port (default 47321, or the next free one)
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const dir = join(root, ".cobble");
const sessionFile = process.env.COBBLE_SESSION_FILE ?? join(dir, "session.json");
const configFile = join(dir, "config.json");

const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : Number(process.argv[at + 1]);
};
const fail = (message) => {
  console.error(`\n${message}\n`);
  process.exit(1);
};
const json = (file) => {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
};
// Both of localhost's addresses: a server on either one makes the port taken.
const listening = (port, host) => new Promise((resolve) => {
  const socket = createConnection({ host, port });
  const done = (value) => { socket.destroy(); resolve(value); };
  socket.once("connect", () => done(true));
  socket.once("error", () => done(false));
});
const bindable = (port) => new Promise((resolve) => {
  const server = createServer();
  server.once("error", () => resolve(false));
  server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
});
const taken = async (port) => (await listening(port, "127.0.0.1")) || (await listening(port, "::1")) || !(await bindable(port));
async function nextFree(from) {
  for (let port = from; port < from + 100; port += 1) if (!(await taken(port))) return port;
  return fail(`No free port between ${from} and ${from + 99}.`);
}

const [major] = process.versions.node.split(".").map(Number);
if (major < 22) fail(`Cobble needs Node 22 or newer. This is ${process.version}. Get it from https://nodejs.org.`);
if (!existsSync(join(root, "node_modules"))) fail("Run pnpm install first.");

const connector = join(root, "packages/agent-bridge/bin/cobble-mcp.mjs");
const quoted = /[^\w./-]/.test(connector) ? `"${connector}"` : connector;
function tell(url, again, how) {
  console.log(`
${again ? "Cobble is already running." : "Cobble is running."}

  Open this in Chrome:    ${url}

  Connect Claude Code:    claude mcp add --transport stdio --scope user cobble -- node ${quoted}
  Connect Codex:          codex mcp add cobble -- node ${quoted}

  Or type requests in the editor's Agent panel: it starts your own signed-in Claude Code (or Codex).

  ${how} Your projects stay in the browser.
`);
}

async function running() {
  const session = json(sessionFile);
  if (!session?.pid || !(await listening(session.bridgePort, "127.0.0.1"))) return null;
  try { process.kill(session.pid, 0); } catch { return null; }
  return session;
}
const now = await running();

if (process.argv.includes("--stop")) {
  if (!now) { console.log("Cobble is not running."); process.exit(0); }
  // The launcher stops when its companion does.
  process.kill(now.pid, "SIGTERM");
  for (let i = 0; i < 40 && (await running()); i += 1) await delay(100);
  console.log("Cobble stopped. Your projects stay in the browser.");
  process.exit(0);
}

// Already running? Say where, and leave it alone.
if (now) {
  tell(now.editorUrl, true, "To stop it: pnpm cobble --stop.");
  process.exit(0);
}

if (process.argv.includes("--background")) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const logFile = join(dir, "log.txt");
  const log = openSync(logFile, "w", 0o600);
  const args = process.argv.slice(1).filter((value) => value !== "--background");
  const child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ["ignore", log, log] });
  let ended = false;
  child.on("exit", () => { ended = true; });
  child.unref();
  closeSync(log);
  for (let i = 0; i < 600; i += 1) {
    if (readFileSync(logFile, "utf8").includes("Cobble is running.") && (await running())) {
      tell((await running()).editorUrl, false, "It keeps running in the background. To stop it: pnpm cobble --stop.");
      process.exit(0);
    }
    if (ended) break;
    await delay(250);
  }
  fail(`Cobble did not start.\n${readFileSync(logFile, "utf8").slice(-3000)}`);
}

mkdirSync(dir, { recursive: true, mode: 0o700 });
chmodSync(dir, 0o700);
const config = json(configFile) ?? {};
let editorPort = config.editorPort;
if (editorPort && arg("--port") && arg("--port") !== editorPort) editorPort = arg("--port");
if (editorPort) {
  if (await taken(editorPort)) {
    fail(`Something else is using port ${editorPort}, the address your Cobble projects are saved under.\nStop it and run pnpm cobble again. To see what it is: lsof -i :${editorPort}`);
  }
} else editorPort = await nextFree(arg("--port") ?? 5173);
// 47322 belongs to the phone link, so a taken 47321 moves on past it.
const wantedBridge = arg("--bridge-port") ?? 47321;
const bridgePort = (await taken(wantedBridge)) ? await nextFree(Math.max(wantedBridge + 1, 47330)) : wantedBridge;
writeFileSync(configFile, JSON.stringify({ editorPort }));
const editorUrl = `http://localhost:${editorPort}/`;

// The video engine's compiled parts. Built once.
if (!existsSync(join(root, "packages/core/src/wasm/beat-detection/build/beat.wasm"))) {
  console.log("Building the video engine (first run only)…");
  const built = spawnSync("pnpm", ["--filter", "@openreel/core", "build:wasm"], { cwd: root, encoding: "utf8" });
  if (built.status !== 0) fail(`The video engine did not build.\n${built.stdout.slice(-1500)}\n${built.stderr.slice(-1500)}`);
}

// The on-device speech engine (whisper.cpp with Metal). Built once. If it cannot be
// built, Cobble still starts and the editor transcribes in the browser instead.
if (!existsSync(join(dir, "engine", "whisper.cpp-1.9.6", "build", "bin", "whisper-cli"))) {
  console.log("Building the speech engine (first run only, about half a minute)…");
  const built = spawnSync(process.execPath, [join(root, "scripts/cobble-engine.mjs")], { cwd: root, encoding: "utf8", env: { ...process.env, COBBLE_ROOT: root } });
  if (built.status === 0) console.log(built.stdout.trim().split("\n").at(-1));
  else console.log("The speech engine did not build, so the editor will transcribe in the browser instead. To see why: node scripts/cobble-engine.mjs");
}

const env = { ...process.env, COBBLE_SESSION_FILE: sessionFile, COBBLE_EDITOR_URL: editorUrl, COBBLE_ROOT: root, VITE_COBBLE: "1" };
rmSync(sessionFile, { force: true });
let stopping = false;
const children = [];
// The companion exits with this when the editor asks it to restart (the editor is newer): it starts again from the
// code on disk. packages/agent-bridge/src/protocol.ts has the same number.
const RESTART_EXIT_CODE = 75;
function start(name, command, args, cwd) {
  let log = "";
  const keep = (chunk) => { log = (log + chunk).slice(-4000); };
  const run = () => {
    const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("exit", (code) => {
      if (stopping) return;
      children.splice(children.indexOf(child), 1);
      if (code === RESTART_EXIT_CODE) {
        console.log(`The ${name} is restarting with the newest code.`);
        run();
        return;
      }
      console.error(`\nThe ${name} stopped (${code}).\n${log}`);
      stop(1);
    });
    children.push(child);
  };
  run();
  return { log: () => log };
}
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 800);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
process.on("SIGHUP", () => stop(0));

const bridge = start("companion", process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/serve.ts", "--port", String(bridgePort)], join(root, "packages/agent-bridge"));
const editor = start("editor", process.execPath, ["node_modules/vite/bin/vite.js", "--port", String(editorPort), "--strictPort", "--host", "localhost"], join(root, "apps/web"));
for (let i = 0; ; i += 1) {
  if (stopping) break;
  if (/ready \d+/.test(bridge.log()) && existsSync(sessionFile)) {
    const response = await fetch(editorUrl).catch(() => null);
    if (response?.ok) { tell(editorUrl, false, "Leave this running. Ctrl+C stops it."); break; }
  }
  if (i > 480) {
    console.error(`Cobble did not start in two minutes.\n${editor.log()}\n${bridge.log()}`);
    stop(1);
    break;
  }
  await delay(250);
}
