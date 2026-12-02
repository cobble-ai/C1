import { DEFAULT_BRIDGE_PORT } from "@openreel/agent-bridge";
import { useProjectStore } from "../stores/project-store";
import { useAgentActivity } from "../stores/agent-activity-store";
import { handleTool } from "./session";

export type BridgeStatus = "offline" | "connecting" | "paired" | "refused";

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
let printed = false;
const listeners = new Set<Listener>();
let snapshot: BridgeSnapshot = { status, token, port };
let openTurn = "";

function openAgentTurn(turn: string): void {
  if (openTurn === turn) return;
  closeAgentTurn();
  openTurn = turn;
  useProjectStore.getState().beginHistoryGroup("Agent request");
}

function closeAgentTurn(): void {
  if (!openTurn) return;
  openTurn = "";
  useProjectStore.getState().endHistoryGroup();
}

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

function printOnce(): void {
  if (printed) return;
  printed = true;
  console.info(
    `[cobble] Agent bridge token: ${token}\n` +
      `Start the companion with:\n` +
      `  pnpm --filter @openreel/agent-bridge start -- --token ${token}\n` +
      `Streamable HTTP: http://127.0.0.1:${port}/mcp\n` +
      `Authorization: Bearer ${token}`,
  );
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
  printOnce();
  disconnect();
  setStatus("connecting");
  const ws = new WebSocket(`ws://127.0.0.1:${port}/editor`);
  socket = ws;
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: "hello", token }));
  };
  ws.onmessage = (event) => {
    void onMessage(ws, String(event.data));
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

async function onMessage(ws: WebSocket, raw: string): Promise<void> {
  let message: { type?: string; reason?: string; id?: string; tool?: string; args?: unknown };
  try {
    message = JSON.parse(raw) as typeof message;
  } catch {
    return;
  }
  if (message.type === "paired") {
    setStatus("paired");
    return;
  }
  if (message.type === "refused") {
    setStatus("refused");
    ws.close();
    return;
  }
  if (message.type === "turn-end") {
    closeAgentTurn();
    return;
  }
  if (message.type !== "call" || !message.id || !message.tool) return;
  openAgentTurn(typeof (message as { turn?: string }).turn === "string" ? (message as { turn: string }).turn : message.id);
  let result: { text: string; isError?: boolean; images?: Array<{ mimeType: string; data: string }> };
  useAgentActivity.getState().start(message.tool, message.args ?? {});
  try {
    result = await handleTool(message.tool, message.args ?? {});
  } catch (error) {
    result = {
      isError: true,
      text: `Can't tell. ${error instanceof Error ? error.message : "The edit failed before the project could be checked."}`,
    };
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
  printed = false;
  printOnce();
  emit();
  connect();
}

export async function copyBridgeToken(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(token);
    return true;
  } catch {
    return false;
  }
}
