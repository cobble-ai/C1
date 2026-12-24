import { createServer } from "node:net";
import { expect, type Page } from "@playwright/test";
import { startBridgeHttp, type BridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import type { Buddy } from "../../../packages/agent-bridge/src/buddy";
import type { IgService } from "../../../packages/agent-bridge/src/ig-http";
import type { VoiceDeps } from "../../../packages/agent-bridge/src/voice-http";

/** A companion for a test: it binds a free port, never 47321, and stops no other process. */

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export class Mcp {
  private id = 0;
  constructor(private readonly url: string, private readonly token: string, private readonly client = "") {}
  async call(name: string, args: Record<string, unknown> = {}, timeout = 120_000): Promise<string> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(this.client ? { "x-cobble-client": this.client, "x-cobble-agent": "Claude Code" } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method: "tools/call", params: { name, arguments: args } }),
      signal: AbortSignal.timeout(timeout),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 400)}`);
    const data = body.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    const parsed = JSON.parse(data) as { result?: { content?: Array<{ type: string; text?: string; data?: string }> }; error?: { message?: string } };
    if (parsed.error) throw new Error(parsed.error.message ?? "MCP error");
    return (parsed.result?.content ?? []).map((part) => part.text ?? (part.data ? `[image ${part.data.length}]` : "")).join("\n");
  }
}

export interface Companion { http: BridgeHttp; relay: EditorRelay; token: string; mcp: (client?: string) => Mcp; close: () => Promise<void> }

/** Start a companion with the token the page shows. Pair with `expectPaired`. */
/** This tab's pairing token, from the e2e build's hook: the page never shows it (prompt 22). */
export async function readBridgeToken(page: Page, timeout = 30_000): Promise<string> {
  const handle = await page.waitForFunction(() => {
    const hook = (window as unknown as { __openreelE2E?: { bridgeToken?: () => string } }).__openreelE2E;
    return hook?.bridgeToken?.() || false;
  }, undefined, { timeout });
  return String(await handle.jsonValue()).trim();
}

export async function startCompanion(page: Page, port: number, options: { instagram?: IgService; stamp?: string; token?: string; voice?: VoiceDeps | true; buddy?: Buddy } = {}): Promise<Companion> {
  const token = options.token ?? await readBridgeToken(page);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate, undefined, options.stamp);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], instagram: options.instagram, buddy: options.buddy, ...(options.voice ? { voice: options.voice } : {}) });
  return {
    http, relay, token,
    mcp: (client) => new Mcp(`http://127.0.0.1:${port}/mcp`, token, client),
    close: async () => { await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]); },
  };
}

export async function expectPaired(page: Page): Promise<void> {
  // The line says "Connected · Claude Code" once the agent can run, and "Paired · …" until then.
  const line = page.getByTestId("agent-bridge-chip");
  await expect(line).toHaveAttribute("data-bridge", "paired", { timeout: 15_000 });
  await expect(line).toContainText(/Paired|Connected · /);
}
