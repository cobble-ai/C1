import { homedir } from "node:os";
import { readFileSync } from "node:fs";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { assertLoopbackHost } from "./bind";
import { startBridgeHttp } from "./http";
import { buddyFor } from "./buddy-http";
import { instagramService } from "./ig-http";
import { createBridgeServer } from "./mcp";
import { PairingGate } from "./pairing";
import { BRIDGE_HOST, DEFAULT_BRIDGE_PORT, MCP_PATH } from "./protocol";
import { EditorRelay } from "./relay";
import { SpeechEngine } from "./speech-engine";
import { fileURLToPath } from "node:url";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

const hostArg = arg("--host");
if (hostArg) assertLoopbackHost(hostArg);

if (process.argv.includes("--token")) {
  // Anyone on this computer can read a command line (ps). The token goes in the environment or a file.
  console.error(
    "--token is no longer accepted: it puts the token in the process list.\n" +
      "Use the connect command from the editor's Agent section, which sets COBBLE_BRIDGE_TOKEN, or --token-file <file>.",
  );
  process.exit(1);
}
const tokenFile = arg("--token-file");
const token = (tokenFile ? readFileSync(tokenFile, "utf8") : process.env.COBBLE_BRIDGE_TOKEN ?? "").trim();
// Do not hand the token on to anything this process starts.
delete process.env.COBBLE_BRIDGE_TOKEN;
if (!token) {
  console.error(
    "Cobble agent bridge needs the token shown in the editor's Agent section.\n" +
      "  COBBLE_BRIDGE_TOKEN=<token> pnpm --filter @openreel/agent-bridge start",
  );
  process.exit(1);
}
const editorOrigins = (arg("--editor-origin") ?? process.env.COBBLE_EDITOR_ORIGIN ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const portArg = arg("--port");
const port = portArg ? Number(portArg) : DEFAULT_BRIDGE_PORT;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("--port must be an integer from 1 to 65535.");
  process.exit(1);
}

const gate = new PairingGate();
try {
  gate.arm(token);
} catch (error) {
  console.error(error instanceof Error ? error.message : "The pairing token was refused.");
  process.exit(1);
}

const relay = new EditorRelay(gate);
// The on-device speech engine, as under `pnpm cobble`: the editor transcribes with it when it is installed.
const root = process.env.COBBLE_ROOT ?? fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");
const speech = new SpeechEngine({ root });
const instagram = await instagramService(homedir());
// Its saved creators and "Check now". The schedule belongs to pnpm cobble and the hosted bridge (serve.ts, standalone.ts).
const buddy = buddyFor(instagram, homedir(), { open: () => relay.isPaired() });
const http = await startBridgeHttp({ port, gate, relay, editorOrigins, speech, instagram, buddy, voice: true });
console.error(
  `Cobble agent bridge on http://${BRIDGE_HOST}:${http.port}${MCP_PATH} (streamable HTTP) and stdio. ` +
    `The editor connects to ws://${BRIDGE_HOST}:${http.port}/editor. Nothing is written to disk except Instagram reels you study (in ~/.cobble/instagram) and the creators you save (in ~/.cobble/buddy).`,
);

// serveStdio returns as soon as it is listening. It does not wait for Claude
// to disconnect. Closing the HTTP server here drops the editor socket while
// the status bar is still trying to pair.
// One stdio client is one session: its calls form one request until it goes quiet.
relay.newTurn();
const stdio = serveStdio(() => createBridgeServer(relay));
let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await stdio.close().catch(() => undefined);
  await http.close().catch(() => undefined);
  speech.download.stop();
}
const shutDown = (): void => {
  void stop().finally(() => process.exit(0));
};
process.stdin.on("end", shutDown);
process.stdin.on("close", shutDown);
if (process.stdin.readableEnded || process.stdin.destroyed) shutDown();
