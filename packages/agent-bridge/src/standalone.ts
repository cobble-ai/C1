import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentRuns, detectCli } from "./agent-runs";
import { defaultHost, spawnPlan } from "./cli-command";
import { runConnector } from "./connector";
import { startBridgeHttp } from "./http";
import { buddyFor } from "./buddy-http";
import { instagramService } from "./ig-http";
import { PairingGate } from "./pairing";
import { BRIDGE_HOST, BRIDGE_PORTS } from "./protocol";
import { onFreePort } from "./free-port";
import { EditorRelay } from "./relay";
import { installedSkills, writeSession } from "./session-file";
import { SpeechEngine } from "./speech-engine";
import { parseStandaloneArgs, UsageError } from "./standalone-args";

/**
 * cobble-bridge.mjs: the whole companion in one file, for an editor hosted at an https address. The person runs
 * the command the editor's setup screen shows (it sets COBBLE_BRIDGE_TOKEN and names the editor's address), and the
 * editor pairs with it over ws://127.0.0.1:<port>/editor as with any companion. No repository, no install.
 *
 *   node cobble-bridge.mjs --editor-origin https://cobble.pages.dev     the companion
 *   node cobble-bridge.mjs connector                                    what the agent starts (MCP over stdio)
 *   node cobble-bridge.mjs --check                                      what was found, and nothing else
 *
 * The Node version is checked before any of this loads, by the bundle's banner (scripts/build-bridge.mjs).
 */

// Set by scripts/build-bridge.mjs. Unbundled (tsx), they come from the repository.
declare const __COBBLE_PLAYBOOK__: string | undefined;
declare const __COBBLE_BRIDGE_VERSION__: string | undefined;
const VERSION = typeof __COBBLE_BRIDGE_VERSION__ === "string" ? __COBBLE_BRIDGE_VERSION__ : "dev";
const playbook = (): string =>
  typeof __COBBLE_PLAYBOOK__ === "string"
    ? __COBBLE_PLAYBOOK__.replace(/^# .*\n+/, "").trim()
    : AgentRuns.playbookAt(fileURLToPath(new URL("../../..", import.meta.url)).replace(/[\\/]$/, ""));

/** This file: the bundle when bundled, which is also what the agent starts as its connector. */
const SELF = fileURLToPath(import.meta.url);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function check(): Promise<void> {
  const env = { ...process.env };
  delete env.COBBLE_BRIDGE_TOKEN;
  const host = defaultHost(env);
  const found = await detectCli(env, host);
  console.log(`Cobble's bridge ${VERSION}`);
  console.log(`Node.js ${process.version} on ${process.platform} (${process.arch})`);
  const { status, cli } = found;
  if (status.state === "missing" || !cli) {
    console.log("Agent: none found. Install Claude Code (https://code.claude.com/docs/en/setup), then run this again.");
    return;
  }
  const state = status.state === "ready" ? "ready" : "installed, not signed in (run claude and sign in)";
  console.log(`Agent: ${cli.name} ${cli.version}, ${state}`);
  let how = "";
  try {
    const plan = spawnPlan(cli.command, [], host);
    how = plan.via === "direct" ? "" : ` (started as ${plan.via === "cmd" ? "cmd.exe" : plan.file})`;
  } catch {
    how = "";
  }
  console.log(`Command: ${cli.command}${how}`);
}

async function serve(command: Extract<ReturnType<typeof parseStandaloneArgs>, { kind: "serve" }>): Promise<void> {
  let token = "";
  try {
    token = (command.tokenFile ? readFileSync(command.tokenFile, "utf8") : process.env.COBBLE_BRIDGE_TOKEN ?? "").trim();
  } catch {
    fail("Cobble's bridge could not read the token file. Copy the command from the setup screen in Cobble and run it again.");
  }
  // Do not hand the token on to anything this process starts (the agent, its connector).
  delete process.env.COBBLE_BRIDGE_TOKEN;
  if (!token) fail("Cobble's bridge needs the token from Cobble's setup screen. Copy the whole command from there and run it again.");

  const gate = new PairingGate();
  try {
    gate.arm(token);
  } catch (error) {
    fail(error instanceof Error ? error.message : "The pairing token was refused.");
  }

  // Everything this run writes lives here, readable by this user only, and goes when it stops.
  const dir = mkdtempSync(join(tmpdir(), "cobble-bridge-"));
  const sessionFile = join(dir, "session.json");
  let removed = false;
  const removeDir = () => {
    if (removed) return;
    removed = true;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Nothing more to do.
    }
  };
  process.on("exit", removeDir);

  const relay = new EditorRelay(gate);
  const runs = new AgentRuns({ relay, sessionFile, connector: SELF, connectorArgs: ["connector"], workDir: join(dir, "agent"), playbook: playbook() });
  // On a Mac the editor can use the on-device speech engine, kept in ~/.cobble. Elsewhere the browser transcribes.
  const speech = process.platform === "darwin" ? new SpeechEngine({ root: homedir(), engineMissing: "This computer has no on-device speech engine, so the browser transcribes." }) : undefined;
  let http: Awaited<ReturnType<typeof startBridgeHttp>>;
  try {
    const instagram = await instagramService(homedir());
    const buddy = buddyFor(instagram, homedir(), { busy: () => runs.busy() !== null, open: () => relay.isPaired() });
    const start = (port: number) => startBridgeHttp({ port, gate, relay, editorOrigins: command.origins, speech, instagram, buddy, voice: true });
    http = await onFreePort(command.portAsked ? [command.port] : BRIDGE_PORTS, start);
    // Its timer holds nothing open; it goes with the process.
    buddy.start();
  } catch (error) {
    removeDir();
    const code = (error as { code?: string }).code;
    if (code === "EADDRINUSE") fail(command.portAsked ? `Port ${command.port} is already in use. Close the window that uses it, or run the command without --port.` : "Too many bridges are running. Close the other Terminal windows, then run the command again.");
    fail(`Cobble's bridge could not start: ${error instanceof Error ? error.message : String(error)}`);
  }
  writeSession(sessionFile, { token, bridgePort: http.port, editorUrl: command.origins[0], pid: process.pid });
  relay.setSkills(installedSkills());
  const tick = setInterval(() => {
    relay.setSkills(installedSkills());
    relay.sendStatus();
  }, 2_000);
  tick.unref();

  console.log("Cobble's bridge is running. Keep this window open. Go back to Cobble in your browser.");
  console.log(`Port ${http.port} on ${BRIDGE_HOST}, for ${command.origins.join(", ")}. Press Ctrl+C to stop it.`);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(tick);
    runs.stopAll();
    speech?.download.stop();
    await Promise.race([http.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 2_000))]);
    removeDir();
    console.log("Cobble's bridge stopped.");
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  // Windows: closing the console window.
  process.on("SIGHUP", () => void stop());
}

async function main(): Promise<void> {
  let command: ReturnType<typeof parseStandaloneArgs>;
  try {
    command = parseStandaloneArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) fail(error.message);
    throw error;
  }
  if (command.kind === "connector") {
    const file = process.env.COBBLE_SESSION_FILE;
    if (!file) fail("This is started by Cobble's bridge for the agent. To start the bridge, run the command from Cobble's setup screen.");
    runConnector(file);
    return;
  }
  if (command.kind === "check") {
    await check();
    process.exit(0);
  }
  await serve(command);
}

await main();
