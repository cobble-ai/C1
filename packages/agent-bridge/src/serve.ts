import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentRuns } from "./agent-runs";
import { startBridgeHttp } from "./http";
import { buddyFor } from "./buddy-http";
import { instagramService } from "./ig-http";
import { PairingGate } from "./pairing";
import { DEFAULT_BRIDGE_PORT, RESTART_EXIT_CODE } from "./protocol";
import { EditorRelay } from "./relay";
import { SpeechEngine } from "./speech-engine";
import { installedSkills, readSession, removeSession, writeSession } from "./session-file";

/**
 * The companion as `pnpm cobble` runs it: no stdio client of its own. It makes
 * its own pairing token, keeps it in the session file, and makes a new one
 * each time the editor tab goes away or the old one gets old.
 *
 *   COBBLE_SESSION_FILE=… COBBLE_EDITOR_URL=… tsx src/serve.ts --port 47321
 */
const file = process.env.COBBLE_SESSION_FILE;
const editorUrl = process.env.COBBLE_EDITOR_URL;
if (!file || !editorUrl) {
  console.error("This is started by pnpm cobble, which sets COBBLE_SESSION_FILE and COBBLE_EDITOR_URL.");
  process.exit(1);
}
const portAt = process.argv.indexOf("--port");
const port = portAt === -1 ? DEFAULT_BRIDGE_PORT : Number(process.argv[portAt + 1]);

const ROTATE_MS = 12 * 60 * 60 * 1000;
const newToken = () => randomBytes(24).toString("hex");
const gate = new PairingGate();
let boundPort = port;
let rotatedAt = 0;

function rotate(): void {
  const token = newToken();
  gate.rotate(token);
  rotatedAt = Date.now();
  writeSession(file!, { token, bridgePort: boundPort, editorUrl: editorUrl!, pid: process.pid });
}

const relay = new EditorRelay(gate, rotate);
// COBBLE_ROOT is set by pnpm cobble; otherwise the repo this file sits in.
const root = process.env.COBBLE_ROOT ?? fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/, "");
// Requests typed in the editor's agent panel start the person's own agent, connected back here.
const runs = new AgentRuns({
  relay,
  sessionFile: file,
  connector: join(root, "packages/agent-bridge/bin/cobble-mcp.mjs"),
  workDir: join(dirname(file), "agent"),
  playbook: AgentRuns.playbookAt(root),
  // pnpm cobble starts the bridge again when it exits with this code, from the code on disk now.
  onRestart: () => void stop(RESTART_EXIT_CODE),
});
gate.arm(newToken());
const origin = new URL(editorUrl).origin;
const speech = new SpeechEngine({ root });
const instagram = await instagramService(homedir());
// The buddy looks at the creators the person saved, now and then every six hours while an editor is open (prompt 26).
const buddy = buddyFor(instagram, homedir(), { busy: () => runs.busy() !== null, open: () => relay.isPaired() });
const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [origin], speech, instagram, buddy, voice: true });
buddy.start();
boundPort = http.port;
rotate();
relay.setSkills(installedSkills());
const tick = setInterval(() => {
  if (Date.now() - rotatedAt > ROTATE_MS) rotate();
  relay.setSkills(installedSkills());
  relay.sendStatus();
}, 2_000);
console.log(`ready ${http.port}`);

async function stop(code = 0): Promise<void> {
  clearInterval(tick);
  speech.download.stop();
  buddy.stop();
  if (readSession(file!)?.pid === process.pid) removeSession(file!);
  await http.close().catch(() => undefined);
  process.exit(code);
}
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
// The launcher holds stdin open; when it goes away, so does this.
process.stdin.on("end", () => void stop());
process.stdin.resume();
