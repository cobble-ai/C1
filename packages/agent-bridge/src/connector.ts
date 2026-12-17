import { randomUUID } from "node:crypto";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { BridgeResult } from "./protocol";
import { AGENT_HEADER, AGENT_PATH, BRIDGE_HOST, CLIENT_HEADER, MCP_PATH } from "./protocol";
import { createBridgeServer, type ToolCaller } from "./mcp";
import { readSession } from "./session-file";

/**
 * What Claude Code, Codex and Cursor start. It speaks MCP over stdio and
 * passes each call to the companion that `pnpm cobble` is running. It finds
 * the companion through the session file on every call, so it can be started
 * before Cobble, and Cobble can be restarted under it. The token is never in
 * the agent's config. Any number of these can run at once.
 */
export const NOT_RUNNING = "Cobble is not running. In the Cobble folder, run: pnpm cobble. Then open the address it prints.";

function parseReply(body: string): BridgeResult {
  const data = body.includes("data:")
    ? body.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n")
    : body;
  const message = JSON.parse(data) as {
    result?: { content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };
    error?: { message?: string };
  };
  if (message.error) return { text: message.error.message ?? "The companion refused the call.", isError: true };
  const content = message.result?.content ?? [];
  return {
    text: content.filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n"),
    images: content.filter((part) => part.type === "image").map((part) => ({ data: part.data ?? "", mimeType: part.mimeType ?? "image/jpeg" })),
    isError: message.result?.isError,
  };
}

export function createConnector(sessionFile: string): ToolCaller & { hello(name: string): Promise<void>; goodbye(): Promise<void> } {
  // A run started from the editor's panel gives its connector a secret key, so the companion knows the calls are that run's.
  const key = process.env.COBBLE_RUN_KEY;
  const client = key && /^[0-9a-f]{32,64}$/.test(key) ? key : randomUUID();
  let agent = "Agent";
  let id = 0;

  async function send(method: string, path: string, body?: unknown): Promise<Response | null> {
    // The token changes when the editor tab is reloaded. Read it again once if it was refused.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const session = readSession(sessionFile);
      if (!session) return null;
      let response: Response;
      try {
        response = await fetch(`http://${BRIDGE_HOST}:${session.bridgePort}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${session.token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            [CLIENT_HEADER]: client,
            [AGENT_HEADER]: agent,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch {
        return null;
      }
      if (response.status !== 401 || attempt === 1) return response;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return null;
  }

  return {
    async call(tool, args) {
      const response = await send("POST", MCP_PATH, { jsonrpc: "2.0", id: (id += 1), method: "tools/call", params: { name: tool, arguments: args } });
      if (!response) return { text: NOT_RUNNING, isError: true };
      const body = await response.text();
      if (!response.ok) return { text: `The companion refused the call (${response.status}). ${NOT_RUNNING}`, isError: true };
      return parseReply(body);
    },
    async hello(name) {
      agent = name || agent;
      await send("POST", AGENT_PATH);
    },
    async goodbye() {
      await send("DELETE", AGENT_PATH);
    },
  };
}

const NAMES: Array<[RegExp, string]> = [[/claude/i, "Claude Code"], [/codex/i, "Codex"], [/cursor/i, "Cursor"]];

export function runConnector(sessionFile: string): void {
  const connector = createConnector(sessionFile);
  let server: ReturnType<typeof createBridgeServer> | undefined;
  const stdio = serveStdio(() => (server = createBridgeServer(connector)));
  const name = (): string => {
    const raw = server?.server.getClientVersion()?.name ?? "";
    return NAMES.find(([match]) => match.test(raw))?.[1] ?? raw;
  };
  const beat = () => void connector.hello(name());
  const soon = setTimeout(beat, 300);
  const timer = setInterval(beat, 10_000);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(soon);
    clearInterval(timer);
    void Promise.race([connector.goodbye(), new Promise((resolve) => setTimeout(resolve, 500))])
      .then(() => stdio.close())
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };
  process.stdin.on("end", stop);
  process.stdin.on("close", stop);
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
