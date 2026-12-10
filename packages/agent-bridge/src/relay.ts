import { randomUUID, timingSafeEqual } from "node:crypto";
import { WebSocket } from "ws";
import type { BridgeResult, ToolCall, ToolReply } from "./protocol";
import { nonce, proof, type PairingGate } from "./pairing";

const HELLO_MS = 5_000;
const CALL_MS = 20_000;
/** Rendering real video files takes longer than any other call. */
const LONG_CALLS: Record<string, number> = { export_versions: 20 * 60_000, read_export_frames: 20 * 60_000 };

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
  private readonly pending = new Map<
    string,
    { resolve: (result: BridgeResult) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; own: number }
  >();

  constructor(
    private readonly gate: PairingGate,
    /** The paired editor tab went away. */
    private readonly onRelease: () => void = () => undefined,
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
      ws.send(JSON.stringify({ type: "paired" }));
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
      if (!isRecord(message) || message.type !== "result" || typeof message.id !== "string") return;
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
        this.gate.release();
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

  async call(tool: string, args: unknown, client = ""): Promise<BridgeResult> {
    const socket = this.paired;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return {
        isError: true,
        text: "The editor is not paired. Ask the person to open the address that pnpm cobble printed (or, without pnpm cobble, to open the Agent section, copy the connect command and start the companion with it).",
      };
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
