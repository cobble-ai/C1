import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { WebSocketServer, type WebSocket } from "ws";
import { assertLoopbackHost, isLoopbackAddress } from "./bind";
import type { PairingGate } from "./pairing";
import { AGENT_HEADER, AGENT_PATH, BRIDGE_HOST, CLIENT_HEADER, EDITOR_SOCKET_PATH, MCP_PATH } from "./protocol";
import { UNPAIRED_MAX_BYTES, type EditorRelay } from "./relay";
import { createBridgeServer } from "./mcp";
import type { SpeechEngine } from "./speech-engine";
import { handleSpeech, SPEECH_PATHS } from "./speech-http";
import { handleVoice, VOICE_PATHS, type VoiceDeps } from "./voice-http";
import { FILE_PATH, handleFile } from "./file-http";
import { BUDDY_PREFIX, handleBuddy } from "./buddy-http";
import type { Buddy } from "./buddy";
import { handleInstagram, IG_PREFIX, type IgService } from "./ig-http";

export interface BridgeHttp {
  port: number;
  /** Bound address. This is always 127.0.0.1. */
  address: string;
  close(): Promise<void>;
}

function bearer(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? null;
}

/**
 * A refusal says no in a way a page can notice without reading it: CORP lets a cross-origin-isolated page see that a
 * no-cors request was answered (the local network test page tells "refused" from "not running" that way). The body
 * stays unreadable to any origin that is not allowed.
 */
function refuse(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json", "cross-origin-resource-policy": "cross-origin" });
  res.end(JSON.stringify({ error: message }));
}

/**
 * Where the editor is served from, when nobody says otherwise: the desktop
 * app and the Vite dev server's default port. Anything else is passed with
 * --editor-origin or COBBLE_EDITOR_ORIGIN (the editor's "Copy connect
 * command" includes it).
 */
export const DEFAULT_EDITOR_ORIGINS = ["app://openreel", "http://localhost:5173", "http://127.0.0.1:5173"];

/** The Host header names this computer and this port, and nothing else (DNS rebinding sends another name). */
function hostIsLoopback(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

/** An editor page sends its Origin. A program (the agent, curl) sends none. Everyone else is refused. */
function originAllowed(origin: string | undefined, editors: Set<string>): boolean {
  if (origin === undefined) return true;
  return editors.has(origin);
}

/** Whether a JSON-RPC body starts a new MCP client session. */
function startsSession(body: unknown): boolean {
  const messages = Array.isArray(body) ? body : [body];
  return messages.some((message) => typeof message === "object" && message !== null && (message as { method?: unknown }).method === "initialize");
}

/** The name a client gives itself in initialize. */
function clientName(body: unknown): string {
  const messages = Array.isArray(body) ? body : [body];
  for (const message of messages) {
    const name = (message as { params?: { clientInfo?: { name?: unknown } } } | undefined)?.params?.clientInfo?.name;
    if (typeof name === "string") return name;
  }
  return "";
}

function header(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  return typeof value === "string" ? value.slice(0, 80) : "";
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > limit) throw new Error("too large");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as unknown) : undefined;
}

export function startBridgeHttp(options: {
  port: number;
  gate: PairingGate;
  relay: EditorRelay;
  /** Origins the editor page may connect from. Defaults to DEFAULT_EDITOR_ORIGINS. */
  editorOrigins?: string[];
  /** The on-device speech engine. Its routes (/speech…) are served only when given. */
  speech?: SpeechEngine;
  /** Instagram, for links the person pastes. Its routes (/ig/…) are served only when given. */
  instagram?: IgService;
  /** The buddy's research on saved creators (prompt 26). Its routes (/buddy/…) are served only when given. */
  buddy?: Buddy;
  /** Prompt 23: the Mac's voices for the radio edit (/voice…). Served only when given; `true` uses `say`. */
  voice?: VoiceDeps | true;
}): Promise<BridgeHttp> {
  assertLoopbackHost(BRIDGE_HOST);
  const editors = new Set(options.editorOrigins?.length ? options.editorOrigins : DEFAULT_EDITOR_ORIGINS);
  let boundPort = options.port;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: UNPAIRED_MAX_BYTES });

  const server: Server = createServer(async (req, res) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      refuse(res, 403, "The agent bridge only accepts connections from this computer.");
      return;
    }
    if (!hostIsLoopback(req.headers.host, boundPort)) {
      refuse(res, 403, "Wrong Host. The agent bridge answers only to 127.0.0.1 and localhost.");
      return;
    }
    if (!originAllowed(req.headers.origin, editors)) {
      refuse(res, 403, "This origin may not use the agent bridge.");
      return;
    }

    const path = (req.url ?? "/").split("?")[0];

    // Speech needs the pairing token like every other route (prompt 8's open risk). Only the CORS preflight goes
    // without it: a browser never sends credentials on one, and it changes nothing.
    if (options.speech && SPEECH_PATHS.has(path)) {
      if (req.method !== "OPTIONS") {
        const decision = options.gate.check(bearer(req));
        if (!decision.ok) {
          const cors: Record<string, string> = req.headers.origin ? { "access-control-allow-origin": req.headers.origin, vary: "Origin" } : {};
          res.writeHead(decision.reason === "locked" ? 429 : 401, { "content-type": "application/json", "cross-origin-resource-policy": "cross-origin", ...cors });
          res.end(JSON.stringify({ error: decision.reason === "locked" ? "Too many wrong tokens. Try again in a minute." : "Wrong or missing pairing token." }));
          return;
        }
      }
      await handleSpeech(req, res, options.speech);
      return;
    }

    // The radio edit's voices (prompt 23): the pairing token like every other route; only the preflight goes without it.
    if (options.voice && VOICE_PATHS.has(path)) {
      if (req.method !== "OPTIONS") {
        const decision = options.gate.check(bearer(req));
        if (!decision.ok) {
          const cors: Record<string, string> = req.headers.origin ? { "access-control-allow-origin": req.headers.origin, vary: "Origin" } : {};
          res.writeHead(decision.reason === "locked" ? 429 : 401, { "content-type": "application/json", ...cors });
          res.end(JSON.stringify({ error: "Wrong or missing pairing token." }));
          return;
        }
      }
      await handleVoice(req, res, options.voice === true ? undefined : options.voice);
      return;
    }

    // A media file for import_media: the pairing token like every other route; only the preflight goes without it.
    if (path === FILE_PATH) {
      if (req.method !== "OPTIONS") {
        const decision = options.gate.check(bearer(req));
        if (!decision.ok) {
          const cors: Record<string, string> = req.headers.origin ? { "access-control-allow-origin": req.headers.origin, vary: "Origin" } : {};
          res.writeHead(decision.reason === "locked" ? 429 : 401, { "content-type": "application/json", ...cors });
          res.end(JSON.stringify({ error: "Wrong or missing pairing token." }));
          return;
        }
      }
      await handleFile(req, res);
      return;
    }

    // Instagram (prompt 19): the pairing token like every other route; only the preflight goes without it.
    if (options.instagram && path.startsWith(IG_PREFIX)) {
      if (req.method !== "OPTIONS") {
        const decision = options.gate.check(bearer(req));
        if (!decision.ok) {
          const cors: Record<string, string> = req.headers.origin ? { "access-control-allow-origin": req.headers.origin, vary: "Origin" } : {};
          res.writeHead(decision.reason === "locked" ? 429 : 401, { "content-type": "application/json", ...cors });
          res.end(JSON.stringify({ error: { kind: "login_needed", message: "Wrong or missing pairing token." } }));
          return;
        }
      }
      await handleInstagram(req, res, options.instagram);
      return;
    }

    // The buddy (prompt 26): the pairing token like every other route; only the preflight goes without it.
    if (options.buddy && path.startsWith(BUDDY_PREFIX)) {
      if (req.method !== "OPTIONS") {
        const decision = options.gate.check(bearer(req));
        if (!decision.ok) {
          const cors: Record<string, string> = req.headers.origin ? { "access-control-allow-origin": req.headers.origin, vary: "Origin" } : {};
          res.writeHead(decision.reason === "locked" ? 429 : 401, { "content-type": "application/json", ...cors });
          res.end(JSON.stringify({ error: "Wrong or missing pairing token." }));
          return;
        }
      }
      await handleBuddy(req, res, options.buddy);
      return;
    }

    if (path !== MCP_PATH && path !== AGENT_PATH) {
      refuse(res, 404, "MCP is served at /mcp.");
      return;
    }
    const decision = options.gate.check(bearer(req));
    if (!decision.ok) {
      if (decision.reason === "locked") refuse(res, 429, "Too many wrong tokens. Try again in a minute.");
      else if (decision.reason === "expired") refuse(res, 401, "The pairing token has expired. In the editor, make a new token and restart the companion with it.");
      else refuse(res, 401, "Wrong or missing pairing token. Use Authorization: Bearer and the token the editor is showing.");
      return;
    }

    const client = header(req, CLIENT_HEADER);
    if (path === AGENT_PATH) {
      // A connector saying it is here (POST) or leaving (DELETE).
      if (req.method === "DELETE") options.relay.agentGone(client);
      else options.relay.agentSeen(client, header(req, AGENT_HEADER));
      res.writeHead(204);
      res.end();
      return;
    }

    let body: unknown;
    if (req.method === "POST") {
      try {
        body = await readJson(req, 4 * 1024 * 1024);
      } catch {
        refuse(res, 400, "The request body is not JSON.");
        return;
      }
      if (startsSession(body)) options.relay.newTurn(client);
      // A connector checks in on its own; this is for a client that speaks HTTP directly.
      if (!client) options.relay.agentSeen("http", clientName(body) || options.relay.agentName("http") || "Agent");
    }
    const mcp = createBridgeServer({ call: (tool, args) => options.relay.call(tool, args, client) });
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
    res.on("close", () => {
      void mcp.close().catch(() => undefined);
    });
  });

  server.on("upgrade", (req, socket, head) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      socket.destroy();
      return;
    }
    const path = (req.url ?? "/").split("?")[0];
    if (path !== EDITOR_SOCKET_PATH) {
      socket.destroy();
      return;
    }
    // MCP 2026-07-28: servers MUST validate Origin on all incoming connections.
    if (!hostIsLoopback(req.headers.host, boundPort) || !originAllowed(req.headers.origin, editors)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      options.relay.handleConnection(ws);
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, BRIDGE_HOST, () => {
      const listening = server.address();
      const port = listening && typeof listening === "object" ? listening.port : options.port;
      boundPort = port;
      const address = listening && typeof listening === "object" ? listening.address : BRIDGE_HOST;
      resolve({
        port,
        address,
        close: () =>
          new Promise<void>((done) => {
            // Upgraded sockets (the editor's) are not the server's connections any more: end them, or close waits forever.
            for (const client of sockets.clients) client.terminate();
            sockets.close();
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}
