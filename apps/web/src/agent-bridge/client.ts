import { BRIDGE_PORTS, DEFAULT_BRIDGE_PORT } from "@openreel/agent-bridge";
import { useAgentActivity } from "../stores/agent-activity-store";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";
import { changeBetween, workOf } from "./agent-work";
import { handleTool } from "./session";
import { installVersions, onVersion, theCut } from "./version-timeline";
import { newNonce, proof, sameHex } from "./handshake";
import { bridgeCommands, hostedEditor } from "../services/hosted";

export type BridgeStatus = "offline" | "connecting" | "paired" | "refused" | "impostor";

export interface BridgeSnapshot {
  status: BridgeStatus;
  token: string;
  port: number;
  /** Started by `pnpm cobble`: the token and port come from there, and nothing needs copying. */
  managed: boolean;
  /** Agents connected to the companion right now, such as Claude Code. */
  agents: string[];
  /** Agents that have the playbook installed. */
  skills: string[];
  /** Where Cobble is on this computer. Empty when not started by `pnpm cobble`. */
  root: string;
  /** The paired bridge is older than this editor (its tools differ, or it sent no version): it must be restarted. */
  outdated: boolean;
  /** The paired bridge's build stamp has been checked (outdated is known). */
  checked: boolean;
}

export const MANAGED = import.meta.env?.VITE_COBBLE === "1";

type Listener = () => void;

let token = "";
let status: BridgeStatus = "offline";
let port: number = DEFAULT_BRIDGE_PORT;
/** The address names the port (?bridgePort=), so no other is tried. */
let portNamed = false;
/** This round over BRIDGE_PORTS met a bridge that is not this tab's: yesterday's window, or another tab's. */
let metAnother = false;
let socket: WebSocket | null = null;
let users = 0;
let reconnectTimer = 0;
const listeners = new Set<Listener>();
let agents: string[] = [];
let skills: string[] = [];
let root = "";
let outdated = false;
let checked = false;
let pairedVersion = "";
let snapshot: BridgeSnapshot = { status, token, port, managed: MANAGED, agents, skills, root, outdated, checked };

let ownStamp: Promise<string> | null = null;
/**
 * True when the bridge that paired is not the one this editor was built with: its build stamp (from the same
 * function, over the same tool list) differs, or it sent none (a bridge from before the stamp). Loaded on first use.
 */
export async function bridgeOutdated(version: unknown): Promise<boolean> {
  if (typeof version !== "string" || !version) return true;
  ownStamp ??= import("@openreel/agent-bridge/stamp").then((module) => module.bridgeStamp());
  return version !== (await ownStamp);
}
/** Messages for the agent panel: which agent can run, a run's progress, a proposed plan, and pairing. */
type ControlListener = (message: Record<string, unknown>) => void;
const controlListeners = new Set<ControlListener>();

export function onCompanionControl(listener: ControlListener): () => void {
  controlListeners.add(listener);
  return () => controlListeners.delete(listener);
}

/** Send a control message to the paired companion. False when it is not paired. */
export function sendToCompanion(message: object): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN || status !== "paired") return false;
  socket.send(JSON.stringify(message));
  return true;
}
/** The key a dropped socket pairs again with. Derived in the first handshake; never sent. */
let session = "";

/**
 * On the hosted editor the person starts the bridge by hand with this tab's token, so a reload of the tab must not
 * make them do it again: the token and the session key it paired with are kept for this tab (sessionStorage, gone
 * when the tab closes). The bridge's rule is unchanged: the token pairs once, then only the session key.
 */
const PAIRING_KEY = "cobble-bridge-pairing";

function remembered(): { token: string; session: string } | null {
  if (!hostedEditor()) return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(PAIRING_KEY) ?? "null") as { token?: unknown; session?: unknown } | null;
    if (value && typeof value.token === "string" && /^[0-9a-f]{48}$/.test(value.token)) return { token: value.token, session: typeof value.session === "string" ? value.session : "" };
  } catch {
    // Nothing kept.
  }
  return null;
}

function remember(): void {
  if (!hostedEditor() || !token) return;
  try {
    sessionStorage.setItem(PAIRING_KEY, JSON.stringify({ token, session }));
  } catch {
    // Not kept: a reload asks for the command again.
  }
}

function freshToken(): string {
  const kept = remembered();
  if (kept) {
    session = kept.session;
    return kept.token;
  }
  const next = mint();
  token = next;
  remember();
  return next;
}

function mint(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The hosted editor looks for its bridge on each port a bridge starts on; the one that proves this tab's token is it. */
const looksAround = (): boolean => !MANAGED && !portNamed && hostedEditor();

function emit(): void {
  // Where it was found says nothing about the command: a bridge finds its own port.
  snapshot = { status, token, port: looksAround() ? DEFAULT_BRIDGE_PORT : port, managed: MANAGED, agents, skills, root, outdated, checked };
  for (const listener of listeners) listener();
}

function setStatus(next: BridgeStatus): void {
  status = next;
  if (next !== "paired") {
    agents = [];
    outdated = false;
    checked = false;
  }
  emit();
}

/** The version the paired bridge says it is; empty when it said none, or none is paired. */
export const bridgeVersion = (): string => (status === "paired" ? pairedVersion : "");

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
  // On a web address there is no repository: the command runs the downloaded cobble-bridge.mjs.
  if (hostedEditor()) {
    const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "";
    const commands = bridgeCommands({ token, origin, port });
    return /win/i.test(platform) ? commands.windows : commands.unix;
  }
  const port_ = port === DEFAULT_BRIDGE_PORT ? "" : ` -- --port ${port}`;
  return `COBBLE_BRIDGE_TOKEN=${token} COBBLE_EDITOR_ORIGIN=${origin} pnpm --filter @openreel/agent-bridge start${port_}`;
}

/** What an agent is started with to reach Cobble: one command that works from any folder. */
export function agentCommands(): { claude: string; codex: string; cursor: string } {
  const script = `${root || "<your cobble folder>"}/packages/agent-bridge/bin/cobble-mcp.mjs`;
  const quoted = /[^\w./-]/.test(script) ? `"${script}"` : script;
  return {
    claude: `claude mcp add --transport stdio --scope user cobble -- node ${quoted}`,
    codex: `codex mcp add cobble -- node ${quoted}`,
    cursor: JSON.stringify({ mcpServers: { cobble: { command: "node", args: [script] } } }, null, 2),
  };
}

/** Under `pnpm cobble`: the token to prove and the companion's port, from the dev server this page came from. */
async function readSession(): Promise<boolean> {
  try {
    const response = await fetch("/__cobble/session", { headers: { "x-cobble": "1" }, cache: "no-store" });
    if (!response.ok) return false;
    const found = (await response.json()) as { token?: string; port?: number; root?: string };
    if (!found.token || !found.port) return false;
    token = found.token;
    port = found.port;
    root = found.root ?? "";
    return true;
  } catch {
    return false;
  }
}

function reconnectSoon(): void {
  window.clearTimeout(reconnectTimer);
  if (users > 0) reconnectTimer = window.setTimeout(connect, 1500);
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
  if (!token) token = freshToken();
  disconnect();
  if (status !== "refused" && !(status === "impostor" && looksAround())) setStatus("connecting");
  if (!MANAGED) {
    open();
    return;
  }
  const attempt = (connecting += 1);
  void readSession().then((found) => {
    if (attempt !== connecting || users <= 0) return;
    if (found) open();
    else {
      setStatus("offline");
      reconnectSoon();
    }
  });
}

let connecting = 0;

function open(): void {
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
    if (status === "refused") {
      // Another tab has the companion. Take over when it lets go.
      if (MANAGED) reconnectSoon();
      return;
    }
    if (looksAround() && status !== "paired") {
      const next = (BRIDGE_PORTS.indexOf(port as (typeof BRIDGE_PORTS)[number]) + 1) % BRIDGE_PORTS.length;
      port = BRIDGE_PORTS[next];
      if (next !== 0) {
        window.clearTimeout(reconnectTimer);
        if (users > 0) reconnectTimer = window.setTimeout(connect, 60);
        return;
      }
      setStatus(metAnother ? "impostor" : "offline");
      metAnother = false;
      reconnectSoon();
      return;
    }
    setStatus("offline");
    reconnectSoon();
  };
  ws.onerror = () => {
    ws.close();
  };
}

/** Calls run one at a time, in the order they arrived. */
let queue: Promise<void> = Promise.resolve();

async function onMessage(ws: WebSocket, raw: string, handshake: { nonce: string; proven: boolean }): Promise<void> {
  let message: { type?: string; reason?: string; version?: unknown; id?: string; tool?: string; args?: unknown; mode?: string; nonce?: string; proof?: string; turn?: string; agents?: unknown; skills?: unknown };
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
      if (looksAround()) metAnother = true;
      else setStatus("impostor");
      ws.close();
      return;
    }
    handshake.proven = true;
    if (message.mode === "token") {
      session = await proof(token, "session", handshake.nonce, message.nonce);
      remember();
    }
    ws.send(JSON.stringify({ type: "prove", proof: await proof(key, "editor", handshake.nonce, message.nonce) }));
    return;
  }
  if (message.type === "paired") {
    // Only a companion that proved itself can pair this tab.
    if (!handshake.proven) {
      if (looksAround()) metAnother = true;
      else setStatus("impostor");
      ws.close();
      return;
    }
    metAnother = false;
    setStatus("paired");
    for (const listener of controlListeners) listener({ type: "paired" });
    const version = message.version;
    pairedVersion = typeof version === "string" ? version.slice(0, 60) : "";
    checked = false;
    void bridgeOutdated(version).then((old) => {
      if (socket !== ws || status !== "paired") return;
      outdated = old;
      checked = true;
      emit();
    }, () => undefined);
    return;
  }
  if (message.type === "refused") {
    setStatus("refused");
    ws.close();
    return;
  }
  if (message.type === "status") {
    if (!handshake.proven || status !== "paired") return;
    const names = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
    agents = names(message.agents);
    skills = names(message.skills);
    emit();
    return;
  }
  if (message.type === "agent-cli" || message.type === "run" || message.type === "plan") {
    if (!handshake.proven || status !== "paired") return;
    for (const listener of controlListeners) listener(message as Record<string, unknown>);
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
  const asked = (message.args as { versionId?: unknown } | null)?.versionId;
  // These take a versionId to act on the set of versions, not to work inside one.
  const inside = message.tool !== "switch_version" && message.tool !== "diff_versions";
  const versionId = inside && typeof asked === "string" && asked ? asked : undefined;
  const front = () => useVersions.getState().set.currentId;
  const target = versionId ?? front();
  // What is on screen before and after, so the person can be shown what this call changed.
  const before = target === front() ? { projectId: useProjectStore.getState().project.id, work: workOf(useProjectStore.getState().project) } : null;
  useAgentActivity.getState().start(message.tool, message.args ?? {}, target);
  try {
    result = await onVersion(versionId, async () => {
      const cut = theCut();
      cut.beginHistoryGroup("Agent request", `agent-${message.turn}`);
      try {
        return await handleTool(message.tool, message.args ?? {});
      } finally {
        cut.endHistoryGroup();
      }
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The edit failed before the project could be checked.";
    result = { isError: true, text: reason.startsWith("Not done") ? reason : `Can't tell. ${reason}` };
  }
  const now = useProjectStore.getState().project;
  const change = before && target === front() && before.projectId === now.id ? changeBetween(before.work, workOf(now)) : undefined;
  useAgentActivity.getState().finish(result.text, result.isError === true, change);
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "result", id: message.id, ...result }));
  }
}

/** Try the companion again now (the setup screen's Connect button, after the bridge was started). */
export function connectNow(): void {
  if (users > 0) connect();
}

/** Open the editor socket. Safe to call more than once. */
export function startAgentBridge(): () => void {
  users += 1;
  installVersions();
  const params = new URLSearchParams(window.location.search);
  const requested = Number(params.get("bridgePort"));
  if (Number.isInteger(requested) && requested > 0 && requested < 65536) {
    port = requested;
    portNamed = true;
  }
  if (!token) token = freshToken();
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
  remember();
  emit();
  connect();
}

let sessionRead: Promise<boolean> | null = null;

/**
 * Where the companion answers plain HTTP (its speech engine): the bridge's host and port. Under `pnpm cobble` the
 * port comes from the dev server, so it is read first if the bridge has not done so yet.
 */
export async function companionBase(): Promise<string> {
  const params = new URLSearchParams(window.location.search);
  const requested = Number(params.get("bridgePort"));
  if (Number.isInteger(requested) && requested > 0 && requested < 65536) {
    port = requested;
    portNamed = true;
  } else if (MANAGED && status !== "paired") {
    sessionRead ??= readSession().finally(() => {
      sessionRead = null;
    });
    await sessionRead;
  }
  return `http://127.0.0.1:${port}`;
}

export async function copyConnectCommand(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(connectCommand());
    return true;
  } catch {
    return false;
  }
}
