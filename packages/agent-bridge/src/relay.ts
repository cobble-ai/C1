import { randomUUID, timingSafeEqual } from "node:crypto";
import { WebSocket } from "ws";
import type { AgentMode, BridgeResult, CompanionMessage, ToolCall, ToolReply } from "./protocol";
import { AGENT_MODES, MODE_REFUSALS } from "./protocol";
import { nonce, proof, type PairingGate } from "./pairing";
import { bridgeTools } from "./tools";
import { bridgeStamp } from "./stamp";

/** Tools that never change the edit. Every other tool is refused in Ask and Plan. */
const READ_ONLY = new Set(bridgeTools.filter((tool) => tool.readOnly).map((tool) => tool.name));
/** Tools that act on the set of versions. A run kept to one version may not use them to step outside it. */
const VERSION_SET_TOOLS = new Set(["create_version", "create_variations", "switch_version", "export_versions"]);

/** A run the editor's panel started: its connector sends this key as its client id. */
export interface RunClient {
  runId: string;
  /** Carrying out a plan the person chose to apply: edits are allowed whatever the mode. */
  apply: boolean;
  /** Every call of the run is for this version. */
  versionId?: string;
  /** A buddy run: these tools and no others, whatever its instructions say. */
  only?: readonly string[];
}

/** Messages from the paired editor that are not tool replies, and the editor going away. */
export interface ControlHandler {
  message(message: Record<string, unknown>): void;
  gone(): void;
}

const HELLO_MS = 5_000;
const CALL_MS = 20_000;
/** Rendering real video files takes longer than any other call. */
const LONG_CALLS: Record<string, number> = { shot_log: 4 * 60_000, visual_plan: 4 * 60_000, measure_look: 3 * 60_000, frame_shot: 2 * 60_000, buddy_research: 6 * 60_000, export_versions: 20 * 60_000, read_export_frames: 20 * 60_000, read_transcript: 11 * 60_000, detect_beats: 5 * 60_000, match_loudness: 5 * 60_000, export_project: 20 * 60_000, detect_scenes: 10 * 60_000, inspect_media: 2 * 60_000, import_media: 15 * 60_000, read_past_videos: 2 * 60_000, build_cut_from_plan: 12 * 60_000, build_cut_for_line: 12 * 60_000, review_cut: 15 * 60_000, watch_cut: 3 * 60_000, measure_sound: 5 * 60_000, fix_finding: 6 * 60_000 };

function parse(data: unknown): unknown {
  const text = typeof data === "string" ? data : Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
  return JSON.parse(text) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Forwards one tool call to the paired editor tab and forgets it.
 * Project, media, and transcript bytes are not stored here.
 */
/** Calls further apart than this start a new undo step even from one client. */
const TURN_IDLE_MS = 60_000;
/** An agent that has not been heard from for this long is gone. Its connector checks in every 10 s. */
const AGENT_STALE_MS = 30_000;
/** What an unpaired socket may send in one message. A paired editor may send frames. */
export const UNPAIRED_MAX_BYTES = 16 * 1024;
export const PAIRED_MAX_BYTES = 64 * 1024 * 1024;

/** ws keeps the payload limit on the socket's receiver. Raise it once the editor has proved itself. */
function allowLargeMessages(ws: WebSocket): void {
  const receiver = (ws as unknown as { _receiver?: { _maxPayload?: number } })._receiver;
  if (receiver && typeof receiver._maxPayload === "number") receiver._maxPayload = PAIRED_MAX_BYTES;
}

export class EditorRelay {
  private paired: WebSocket | null = null;
  /** One current request per client, so one helper starting does not split another's undo step. */
  private readonly turns = new Map<string, { id: string; at: number }>();
  /** Agents seen lately: client id to name and last contact. */
  private readonly agents = new Map<string, { name: string; at: number }>();
  private skills: string[] = [];
  private lastStatus = "";
  /** The editor's mode. Agent until the editor says otherwise, so a terminal agent works as before. */
  private mode: AgentMode = "agent";
  private readonly runs = new Map<string, RunClient>();
  private control: ControlHandler | null = null;
  private readonly pending = new Map<
    string,
    { resolve: (result: BridgeResult) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; own: number }
  >();

  constructor(
    private readonly gate: PairingGate,
    /** The paired editor tab went away. */
    private readonly onRelease: () => void = () => undefined,
    /** The build stamp sent when the editor pairs. Tests pass another to play an older bridge. */
    private readonly stamp: string = bridgeStamp(),
  ) {}

  /** How many calls are waiting on the editor. Zero once each reply has been handed back. */
  inflight(): number {
    return this.pending.size;
  }

  /**
   * A new MCP client session started (it sent initialize), so its calls are a
   * new request: one undo step in the editor, separate from the last one.
   */
  newTurn(client = ""): void {
    this.turns.set(client, { id: randomUUID(), at: Date.now() });
  }

  /** The request a call from this client belongs to. */
  private turnOf(client: string): string {
    // A panel run is one request from start to end, however long it pauses.
    const run = this.runs.get(client);
    if (run) return run.runId;
    const now = Date.now();
    // Clients come and go (a helper is a new process); forget the ones that are long gone.
    for (const [key, turn] of this.turns) if (now - turn.at > 60 * TURN_IDLE_MS) this.turns.delete(key);
    const turn = this.turns.get(client);
    if (!turn || now - turn.at > TURN_IDLE_MS) this.newTurn(client);
    else turn.at = now;
    return this.turns.get(client)!.id;
  }

  /** An agent is connected (its connector process is running, or it made a call). */
  agentSeen(client: string, name: string): void {
    this.agents.set(client, { name: name.slice(0, 60) || "Agent", at: Date.now() });
    this.sendStatus();
  }

  agentName(client: string): string {
    return this.agents.get(client)?.name ?? "";
  }

  agentGone(client: string): void {
    this.agents.delete(client);
    this.sendStatus();
  }

  setSkills(skills: string[]): void {
    this.skills = skills;
    this.sendStatus();
  }

  getMode(): AgentMode {
    return this.mode;
  }

  setMode(mode: AgentMode): void {
    this.mode = mode;
  }

  /** Calls whose client id is this key belong to that run. The key is secret to the run's connector. */
  registerRun(key: string, run: RunClient): void {
    this.runs.set(key, run);
  }

  unregisterRun(key: string): void {
    this.runs.delete(key);
  }

  attachControl(handler: ControlHandler): void {
    this.control = handler;
  }

  /** Send to the paired editor. False when no editor is paired. */
  sendToEditor(message: CompanionMessage): boolean {
    if (!this.paired || this.paired.readyState !== WebSocket.OPEN) return false;
    this.paired.send(JSON.stringify(message));
    return true;
  }

  isPaired(): boolean {
    return this.paired !== null && this.paired.readyState === WebSocket.OPEN;
  }

  /** Tell the editor who is connected, when that changed. */
  sendStatus(force = false): void {
    const now = Date.now();
    for (const [key, agent] of this.agents) if (now - agent.at > AGENT_STALE_MS) this.agents.delete(key);
    const agents = [...new Set([...this.agents.values()].map((agent) => agent.name))].sort();
    const status = JSON.stringify({ type: "status", agents, skills: this.skills });
    if (!force && status === this.lastStatus) return;
    if (!this.paired || this.paired.readyState !== WebSocket.OPEN) return;
    this.lastStatus = status;
    this.paired.send(status);
  }

  handleConnection(ws: WebSocket): void {
    let claimed = false;
    let refused = false;
    let challenge: { mode: "token" | "session"; key: string; editorNonce: string; companionNonce: string } | null = null;
    const helloTimer = setTimeout(() => {
      if (!claimed) {
        ws.close(4001, "pairing timeout");
      }
    }, HELLO_MS);

    const refuse = (reason: string) => {
      refused = true;
      clearTimeout(helloTimer);
      ws.send(JSON.stringify({ type: "refused", reason }));
      ws.close(4003, reason);
    };

    const accept = () => {
      claimed = true;
      clearTimeout(helloTimer);
      this.paired = ws;
      allowLargeMessages(ws);
      ws.send(JSON.stringify({ type: "paired", version: this.stamp }));
      if (this.agents.size || this.skills.length) this.sendStatus(true);
    };

    ws.on("message", (data) => {
      // After a refusal nothing else this socket already sent is looked at.
      if (refused) return;
      let message: unknown;
      try {
        message = parse(data);
      } catch {
        refused = true;
        ws.close(4002, "bad json");
        return;
      }
      if (!claimed) {
        if (!isRecord(message)) return refuse("missing");
        // The editor's handshake: it never sends the token. The companion
        // proves it holds the secret first, then the editor does.
        if (message.type === "hello" && typeof message.nonce === "string" && /^[0-9a-f]{32}$/.test(message.nonce) && !challenge) {
          const key = this.gate.challengeKey();
          if ("refused" in key) return refuse(key.refused);
          const companionNonce = nonce();
          challenge = { ...key, editorNonce: message.nonce, companionNonce };
          ws.send(JSON.stringify({
            type: "challenge",
            mode: key.mode,
            nonce: companionNonce,
            proof: proof(key.key, "companion", message.nonce, companionNonce),
          }));
          return;
        }
        if (message.type === "prove" && challenge && typeof message.proof === "string") {
          const expected = proof(challenge.key, "editor", challenge.editorNonce, challenge.companionNonce);
          const valid = message.proof.length === expected.length && timingSafeEqual(Buffer.from(message.proof), Buffer.from(expected));
          const decision = this.gate.claimProof(challenge.mode, valid, challenge.editorNonce, challenge.companionNonce);
          if (!decision.ok) return refuse(decision.reason);
          return accept();
        }
        // A client that presents the token itself (not the editor).
        const token = message.type === "hello" && typeof message.token === "string" ? message.token : "";
        const decision = this.gate.claim(token);
        if (!decision.ok) return refuse(decision.reason);
        return accept();
      }
      if (!isRecord(message)) return;
      if (message.type === "mode") {
        if (typeof message.mode === "string" && (AGENT_MODES as readonly string[]).includes(message.mode)) this.mode = message.mode as AgentMode;
        return;
      }
      if (message.type !== "result") {
        // Only the paired editor gets here: starting and stopping runs, checking the agent.
        if (typeof message.type === "string") this.control?.message(message);
        return;
      }
      if (typeof message.id !== "string") return;
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      clearTimeout(waiter.timer);
      const reply = message as unknown as ToolReply;
      waiter.resolve({
        text: typeof reply.text === "string" ? reply.text : "",
        isError: reply.isError === true,
        images: Array.isArray(reply.images) ? reply.images : undefined,
      });
    });

    const drop = () => {
      clearTimeout(helloTimer);
      if (this.paired === ws) {
        this.paired = null;
        this.mode = "agent";
        this.gate.release();
        this.control?.gone();
        for (const [id, waiter] of this.pending) {
          this.pending.delete(id);
          clearTimeout(waiter.timer);
          waiter.reject(new Error("The editor disconnected before answering."));
        }
        this.onRelease();
      }
    };
    ws.on("close", drop);
    ws.on("error", drop);
  }

  /** The mode that governs a call from this client: Agent for a plan being applied, else the editor's mode. */
  modeFor(client: string): AgentMode {
    return this.runs.get(client)?.apply ? "agent" : this.mode;
  }

  /** A plan goes to the person, never to the project. */
  private proposePlan(args: unknown, client: string): BridgeResult {
    const input = isRecord(args) ? args : {};
    const steps = Array.isArray(input.steps)
      ? input.steps.filter((step): step is string => typeof step === "string" && step.trim() !== "").map((step) => step.trim().slice(0, 240)).slice(0, 20)
      : [];
    if (!steps.length) return { isError: true, text: "Not done. Pass steps: one short sentence each, in order." };
    const summary = (typeof input.summary === "string" && input.summary.trim() ? input.summary.trim() : steps[0]).slice(0, 160);
    const run = this.runs.get(client);
    this.sendToEditor({ type: "plan", runId: run?.runId ?? "", agent: this.agentName(client) || "Agent", summary, steps });
    if (this.modeFor(client) === "agent") return { text: `Done. The plan is shown to the person. Agent mode is on, so you may carry it out.` };
    return { text: `Done. The plan (${steps.length} steps) is shown to the person with Apply. Do not try to make the edits: stop here and tell them the plan in one line.` };
  }

  async call(tool: string, args: unknown, client = ""): Promise<BridgeResult> {
    const socket = this.paired;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return {
        isError: true,
        text: "The editor is not paired. Ask the person to open the address that pnpm cobble printed (or, without pnpm cobble, to open the Agent section, copy the connect command and start the companion with it).",
      };
    }
    const only = this.runs.get(client)?.only;
    if (only && !only.includes(tool)) return { isError: true, text: "Not done. This run only looks for ideas." };
    if (tool === "propose_plan") return this.proposePlan(args, client);
    // The mode is enforced here, for every agent, whatever its instructions say.
    const mode = this.modeFor(client);
    if (mode !== "agent" && !READ_ONLY.has(tool)) return { isError: true, text: MODE_REFUSALS[mode] };
    const run = this.runs.get(client);
    if (run?.versionId) {
      if (VERSION_SET_TOOLS.has(tool)) return { isError: true, text: "Not done. This plan is being applied in its own version, so work only inside it." };
      args = { ...(isRecord(args) ? args : {}), versionId: run.versionId };
    }
    const id = randomUUID();
    const call: ToolCall = { type: "call", id, tool, args, turn: this.turnOf(client) };
    const own = LONG_CALLS[tool] ?? CALL_MS;
    // The editor works through calls one at a time, so this one may wait for those before it.
    const limit = own + [...this.pending.values()].reduce((sum, waiter) => sum + waiter.own, 0);
    const result = await new Promise<BridgeResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("The editor did not answer in time."));
      }, limit);
      this.pending.set(id, { resolve, reject, timer, own });
      socket.send(JSON.stringify(call));
    }).catch((error: unknown) => ({
      isError: true,
      text: error instanceof Error ? error.message : "The editor did not answer.",
    }));
    this.pending.delete(id);
    return result;
  }
}
