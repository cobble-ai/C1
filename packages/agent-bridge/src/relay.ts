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
  private turnId = randomUUID();
  private turnAt = 0;
  private readonly pending = new Map<
    string,
    { resolve: (result: BridgeResult) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();

  constructor(private readonly gate: PairingGate) {}

  /** How many calls are waiting on the editor. Zero once each reply has been handed back. */
  inflight(): number {
    return this.pending.size;
  }

  /**
   * A new MCP client session started (it sent initialize), so its calls are a
   * new request: one undo step in the editor, separate from the last one.
   */
  newTurn(): void {
    this.turnId = randomUUID();
    this.turnAt = Date.now();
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
      }
    };
    ws.on("close", drop);
    ws.on("error", drop);
  }

  async call(tool: string, args: unknown): Promise<BridgeResult> {
    const socket = this.paired;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return {
        isError: true,
        text: "The editor is not paired. In Cobble, open the Agent section, copy the connect command, and start the companion with it.",
      };
    }
    const id = randomUUID();
    const now = Date.now();
    if (now - this.turnAt > TURN_IDLE_MS) this.turnId = randomUUID();
    this.turnAt = now;
    const call: ToolCall = { type: "call", id, tool, args, turn: this.turnId };
    const result = await new Promise<BridgeResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("The editor did not answer in time."));
      }, LONG_CALLS[tool] ?? CALL_MS);
      this.pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify(call));
    }).catch((error: unknown) => ({
      isError: true,
      text: error instanceof Error ? error.message : "The editor did not answer.",
    }));
    this.pending.delete(id);
    return result;
  }
}
