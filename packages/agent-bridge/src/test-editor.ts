import { WebSocket } from "ws";
import { startBridgeHttp, type BridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";

/** For tests: a companion on a free port, and a pretend editor tab paired with it that answers every call. */

export const TEST_TOKEN = "editor-shown-token-0123456789";

export interface TestEditor {
  relay: EditorRelay;
  http: BridgeHttp;
  ws: WebSocket;
  /** Every message the companion sent the editor, parsed. */
  received: Array<Record<string, unknown>>;
  /** Calls the editor was asked to run. */
  calls: Array<{ tool: string; args: Record<string, unknown>; turn?: string }>;
  send(message: unknown): void;
  waitFor(match: (message: Record<string, unknown>) => boolean, ms?: number): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

export async function pairedEditor(answer: (tool: string) => string = () => "Done."): Promise<TestEditor> {
  const gate = new PairingGate();
  gate.arm(TEST_TOKEN);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port: 0, gate, relay });
  const ws = new WebSocket(`ws://127.0.0.1:${http.port}/editor`);
  const received: TestEditor["received"] = [];
  const calls: TestEditor["calls"] = [];
  const listeners = new Set<() => void>();
  ws.on("message", (data) => {
    const message = JSON.parse(String(data)) as Record<string, unknown>;
    received.push(message);
    if (message.type === "call") {
      calls.push({ tool: String(message.tool), args: (message.args ?? {}) as Record<string, unknown>, turn: message.turn as string | undefined });
      ws.send(JSON.stringify({ type: "result", id: message.id, text: answer(String(message.tool)) }));
    }
    for (const listener of listeners) listener();
  });
  await new Promise<void>((resolve, reject) => { ws.once("open", () => resolve()); ws.once("error", reject); });
  ws.send(JSON.stringify({ type: "hello", token: TEST_TOKEN }));
  const waitFor: TestEditor["waitFor"] = (match, ms = 15_000) => new Promise((resolve, reject) => {
    const check = () => {
      const found = received.find(match);
      if (found) {
        listeners.delete(check);
        clearTimeout(timer);
        resolve(found);
      }
    };
    const timer = setTimeout(() => { listeners.delete(check); reject(new Error(`Timed out. Received: ${JSON.stringify(received.map((item) => item.type === "run" ? item.event : item.type))}`)); }, ms);
    listeners.add(check);
    check();
  });
  await waitFor((message) => message.type === "paired");
  return {
    relay, http, ws, received, calls, waitFor,
    send: (message) => ws.send(JSON.stringify(message)),
    close: async () => { ws.close(); await http.close(); },
  };
}

/** One MCP tool call over HTTP, as a connector makes it. */
export async function mcpCall(port: number, tool: string, args: Record<string, unknown> = {}, client = ""): Promise<{ text: string; isError: boolean }> {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TEST_TOKEN}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(client ? { "x-cobble-client": client } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
  });
  const body = await response.text();
  const data = body.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n") || body;
  const parsed = JSON.parse(data) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
  return { text: (parsed.result?.content ?? []).map((part) => part.text ?? "").join("\n"), isError: parsed.result?.isError === true };
}

/** Wait until a value is what is expected (vitest 1 has no expect.poll). */
export async function until<T>(read: () => T, expected: T, ms = 5_000): Promise<void> {
  const start = Date.now();
  while (read() !== expected) {
    if (Date.now() - start > ms) throw new Error(`Still ${String(read())}, not ${String(expected)}.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
