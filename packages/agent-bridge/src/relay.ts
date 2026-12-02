import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import type { BridgeResult, ToolCall, ToolReply } from "./protocol";
import type { PairingGate } from "./pairing";

const HELLO_MS = 5_000;
const CALL_MS = 20_000;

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
const TURN_GAP_MS = 1_200;

export class EditorRelay {
  private paired: WebSocket | null = null;
  private turnId = randomUUID();
  private turnAt = 0;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<
    string,
    { resolve: (result: BridgeResult) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();

  constructor(private readonly gate: PairingGate) {}

  /** How many calls are waiting on the editor. Zero once each reply has been handed back. */
  inflight(): number {
    return this.pending.size;
  }

  handleConnection(ws: WebSocket): void {
    let claimed = false;
    const helloTimer = setTimeout(() => {
      if (!claimed) {
        ws.close(4001, "pairing timeout");
      }
    }, HELLO_MS);

    ws.on("message", (data) => {
      let message: unknown;
      try {
        message = parse(data);
      } catch {
        ws.close(4002, "bad json");
        return;
      }
      if (!claimed) {
        const token = isRecord(message) && message.type === "hello" && typeof message.token === "string" ? message.token : "";
        const decision = this.gate.claim(token);
        if (!decision.ok) {
          ws.send(JSON.stringify({ type: "refused", reason: decision.reason }));
          ws.close(4003, decision.reason);
          return;
        }
        claimed = true;
        clearTimeout(helloTimer);
        this.paired = ws;
        ws.send(JSON.stringify({ type: "paired" }));
        return;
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
        text: "The editor is not paired. Open Cobble, copy the token in the status bar, and start the companion with that --token.",
      };
    }
    const id = randomUUID();
    const now = Date.now();
    if (now - this.turnAt > TURN_GAP_MS) this.turnId = randomUUID();
    this.turnAt = now;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "turn-end" }));
    }, TURN_GAP_MS);
    const call: ToolCall = { type: "call", id, tool, args, turn: this.turnId };
    const result = await new Promise<BridgeResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("The editor did not answer in time."));
      }, CALL_MS);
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
