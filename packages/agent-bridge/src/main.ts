import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { assertLoopbackHost } from "./bind";
import { startBridgeHttp } from "./http";
import { createBridgeServer } from "./mcp";
import { PairingGate } from "./pairing";
import { BRIDGE_HOST, DEFAULT_BRIDGE_PORT, MCP_PATH } from "./protocol";
import { EditorRelay } from "./relay";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

const hostArg = arg("--host");
if (hostArg) assertLoopbackHost(hostArg);

const token = arg("--token") ?? process.env.COBBLE_BRIDGE_TOKEN ?? "";
if (!token) {
  console.error(
    "Cobble agent bridge needs the one-time token shown in the editor status bar.\n" +
      "  pnpm --filter @openreel/agent-bridge start -- --token <token>",
  );
  process.exit(1);
}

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
const http = await startBridgeHttp({ port, gate, relay });
console.error(
  `Cobble agent bridge on http://${BRIDGE_HOST}:${http.port}${MCP_PATH} (streamable HTTP) and stdio. ` +
    `The editor connects to ws://${BRIDGE_HOST}:${http.port}/editor. Nothing is written to disk.`,
);

// serveStdio returns as soon as it is listening. It does not wait for Claude
// to disconnect. Closing the HTTP server here drops the editor socket while
// the status bar is still trying to pair.
const stdio = serveStdio(() => createBridgeServer(relay));
let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await stdio.close().catch(() => undefined);
  await http.close().catch(() => undefined);
}
const shutDown = (): void => {
  void stop().finally(() => process.exit(0));
};
process.stdin.on("end", shutDown);
process.stdin.on("close", shutDown);
if (process.stdin.readableEnded || process.stdin.destroyed) shutDown();
