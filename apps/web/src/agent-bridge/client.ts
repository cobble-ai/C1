import { DEFAULT_BRIDGE_PORT } from "@openreel/agent-bridge";
import { useProjectStore } from "../stores/project-store";
import { useAgentActivity } from "../stores/agent-activity-store";
import { handleTool } from "./session";
import { newNonce, proof, sameHex } from "./handshake";

export type BridgeStatus = "offline" | "connecting" | "paired" | "refused" | "impostor";

export interface BridgeSnapshot {
  status: BridgeStatus;
  token: string;
  port: number;
}

type Listener = () => void;

let token = "";
let status: BridgeStatus = "offline";
let port = DEFAULT_BRIDGE_PORT;
let socket: WebSocket | null = null;
let users = 0;
let reconnectTimer = 0;
const listeners = new Set<Listener>();
let snapshot: BridgeSnapshot = { status, token, port };
/** The key a dropped socket pairs again with. Derived in the first handshake; never sent. */
let session = "";

function mint(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function emit(): void {
  snapshot = { status, token, port };
  for (const listener of listeners) listener();
}

function setStatus(next: BridgeStatus): void {
  status = next;
  emit();
}

export function getBridgeSnapshot(): BridgeSnapshot {
  return snapshot;
}

export function subscribeBridge(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The command that starts the companion for this tab. The token goes in the
 * environment (a command line shows in ps), with this page's origin, which the
 * companion's socket will accept and nothing else.
 */
export function connectCommand(): string {
  const origin = window.location.origin;
  const port_ = port === DEFAULT_BRIDGE_PORT ? "" : ` -- --port ${port}`;
  return `COBBLE_BRIDGE_TOKEN=${token} COBBLE_EDITOR_ORIGIN=${origin} pnpm --filter @openreel/agent-bridge start${port_}`;
}

function disconnect(): void {
  window.clearTimeout(reconnectTimer);
  socket?.close();
  socket = null;
}

function connect(): void {
  if (typeof WebSocket === "undefined") {
    setStatus("offline");
    return;
  }
  if (!token) token = mint();
  disconnect();
  setStatus("connecting");
  const ws = new WebSocket(`ws://127.0.0.1:${port}/editor`);
  socket = ws;
  const handshake = { nonce: newNonce(), proven: false };
  ws.onopen = () => {
    // The token is never sent. The companion must prove it holds it first.
    ws.send(JSON.stringify({ type: "hello", nonce: handshake.nonce }));
  };
  ws.onmessage = (event) => {
    void onMessage(ws, String(event.data), handshake);
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    if (status === "refused") return;
    setStatus("offline");
    if (users > 0) {
      reconnectTimer = window.setTimeout(connect, 1500);
    }
  };
  ws.onerror = () => {
    ws.close();
  };
}

/** Calls run one at a time, in the order they arrived. */
let queue: Promise<void> = Promise.resolve();

async function onMessage(ws: WebSocket, raw: string, handshake: { nonce: string; proven: boolean }): Promise<void> {
  let message: { type?: string; reason?: string; id?: string; tool?: string; args?: unknown; mode?: string; nonce?: string; proof?: string; turn?: string };
  try {
    message = JSON.parse(raw) as typeof message;
  } catch {
    return;
  }
  if (message.type === "challenge" && !handshake.proven && typeof message.nonce === "string" && typeof message.proof === "string") {
    const key = message.mode === "session" ? session : message.mode === "token" ? token : "";
    const expected = key ? await proof(key, "companion", handshake.nonce, message.nonce) : "";
    if (!key || !sameHex(expected, message.proof)) {
      // Whatever is on this port does not hold our secret. Tell it nothing more.
      setStatus("impostor");
      ws.close();
      return;
    }
    handshake.proven = true;
    if (message.mode === "token") session = await proof(token, "session", handshake.nonce, message.nonce);
    ws.send(JSON.stringify({ type: "prove", proof: await proof(key, "editor", handshake.nonce, message.nonce) }));
    return;
  }
  if (message.type === "paired") {
    // Only a companion that proved itself can pair this tab.
    if (!handshake.proven) {
      setStatus("impostor");
      ws.close();
      return;
    }
    setStatus("paired");
    return;
  }
  if (message.type === "refused") {
    setStatus("refused");
    ws.close();
    return;
  }
  if (message.type !== "call" || !message.id || !message.tool) return;
  if (!handshake.proven || status !== "paired") return;
  const call = { id: message.id, tool: message.tool, args: message.args ?? {}, turn: typeof message.turn === "string" ? message.turn : message.id };
  queue = queue.then(() => runCall(ws, call));
  await queue;
}

/**
 * One call is one history group whose id is the agent's request (turn). Calls
 * of one request that follow each other join into one undo step. Nothing stays
 * open between calls, so anything the person does in between is its own step,
 * and a companion that goes away leaves nothing open.
 */
async function runCall(ws: WebSocket, message: { id: string; tool: string; args: unknown; turn: string }): Promise<void> {
  let result: { text: string; isError?: boolean; images?: Array<{ mimeType: string; data: string }> };
  useAgentActivity.getState().start(message.tool, message.args ?? {});
  const store = useProjectStore.getState();
  store.beginHistoryGroup("Agent request", `agent-${message.turn}`);
  try {
    result = await handleTool(message.tool, message.args ?? {});
  } catch (error) {
    result = {
      isError: true,
      text: `Can't tell. ${error instanceof Error ? error.message : "The edit failed before the project could be checked."}`,
    };
  } finally {
    useProjectStore.getState().endHistoryGroup();
  }
  useAgentActivity.getState().finish(result.text, result.isError === true);
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "result", id: message.id, ...result }));
  }
}

/** Open the editor socket. Safe to call more than once. */
export function startAgentBridge(): () => void {
  users += 1;
  const params = new URLSearchParams(window.location.search);
  const requested = Number(params.get("bridgePort"));
  if (Number.isInteger(requested) && requested > 0 && requested < 65536) port = requested;
  if (!token) token = mint();
  if (!socket || socket.readyState === WebSocket.CLOSED) connect();
  return () => {
    users -= 1;
    if (users <= 0) {
      users = 0;
      disconnect();
      setStatus("offline");
    }
  };
}

export function rotateBridgeToken(): void {
  token = mint();
  session = "";
  emit();
  connect();
}

export async function copyConnectCommand(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(connectCommand());
    return true;
  } catch {
    return false;
  }
}
