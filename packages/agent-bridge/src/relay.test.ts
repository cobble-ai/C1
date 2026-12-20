import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { assertLoopbackHost } from "./bind";
import { startBridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";
import { bridgeStamp } from "./stamp";

const TOKEN = "editor-shown-token-0123456789";

async function listen() {
  const gate = new PairingGate();
  gate.arm(TOKEN);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port: 0, gate, relay });
  return { relay, http };
}

function opened(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
}

function nextMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    ws.once("message", (data) => resolve(String(data)));
    ws.once("error", reject);
  });
}

describe("editor socket pairing", () => {
  it("refuses to bind anything except loopback", () => {
    expect(() => assertLoopbackHost("0.0.0.0")).toThrow(/127\.0\.0\.1/);
    expect(() => assertLoopbackHost("127.0.0.1")).not.toThrow();
  });

  it("refuses a wrong token and a second editor, then relays one call without keeping it", async () => {
    const { relay, http } = await listen();
    try {
      expect(http.address).toBe("127.0.0.1");

      const wrong = new WebSocket(`ws://127.0.0.1:${http.port}/editor`);
      await opened(wrong);
      const refused = nextMessage(wrong);
      wrong.send(JSON.stringify({ type: "hello", token: "not-the-token-from-the-editor" }));
      expect(JSON.parse(await refused)).toEqual({ type: "refused", reason: "wrong" });

      const right = new WebSocket(`ws://127.0.0.1:${http.port}/editor`);
      await opened(right);
      const paired = nextMessage(right);
      right.send(JSON.stringify({ type: "hello", token: TOKEN }));
      expect(JSON.parse(await paired)).toEqual({ type: "paired", version: bridgeStamp() });

      const second = new WebSocket(`ws://127.0.0.1:${http.port}/editor`);
      await opened(second);
      const again = nextMessage(second);
      second.send(JSON.stringify({ type: "hello", token: TOKEN }));
      expect(JSON.parse(await again)).toEqual({ type: "refused", reason: "used" });

      right.on("message", (data) => {
        const call = JSON.parse(String(data)) as { type: string; id: string };
        if (call.type === "call") {
          right.send(JSON.stringify({ type: "result", id: call.id, text: "Done. Clip clip-a is at volume 0.2." }));
        }
      });
      const result = await relay.call("edit_volume", { clipId: "clip-a", volume: 0.2 });
      expect(result.text).toMatch(/^Done\./);
      expect(relay.inflight()).toBe(0);
      right.close();
      second.close();
    } finally {
      await http.close();
    }
  });

  it("speaks streamable HTTP when the bearer matches the editor token", async () => {
    const { http } = await listen();
    try {
      const response = await fetch(`http://127.0.0.1:${http.port}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${TOKEN}`,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "cobble-test", version: "0" },
          },
        }),
      });
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toContain("cobble-agent-bridge");
      expect(body).not.toContain(TOKEN);
    } finally {
      await http.close();
    }
  });

  it("answers 401 for a missing or wrong bearer and does not echo the token", async () => {
    const { http } = await listen();
    try {
      const missing = await fetch(`http://127.0.0.1:${http.port}/mcp`, { method: "POST" });
      expect(missing.status).toBe(401);
      const wrong = await fetch(`http://127.0.0.1:${http.port}/mcp`, {
        method: "POST",
        headers: { authorization: "Bearer not-the-editor-token" },
      });
      expect(wrong.status).toBe(401);
      const body = await wrong.text();
      expect(body).not.toContain(TOKEN);
      expect(body).not.toContain("not-the-editor-token");
    } finally {
      await http.close();
    }
  });
});
