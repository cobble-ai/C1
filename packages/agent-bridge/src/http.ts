import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { localhostHostValidation, localhostOriginValidation, NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { WebSocketServer, type WebSocket } from "ws";
import { assertLoopbackHost, isLoopbackAddress } from "./bind";
import type { PairingGate } from "./pairing";
import { BRIDGE_HOST, EDITOR_SOCKET_PATH, MCP_PATH } from "./protocol";
import type { EditorRelay } from "./relay";
import { createBridgeServer } from "./mcp";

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

function refuse(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: message }));
}

export function startBridgeHttp(options: {
  port: number;
  gate: PairingGate;
  relay: EditorRelay;
}): Promise<BridgeHttp> {
  assertLoopbackHost(BRIDGE_HOST);
  const validateHost = localhostHostValidation();
  const validateOrigin = localhostOriginValidation();
  const sockets = new WebSocketServer({ noServer: true });

  const server: Server = createServer(async (req, res) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      refuse(res, 403, "The agent bridge only accepts connections from this computer.");
      return;
    }
    if (!validateHost(req, res) || !validateOrigin(req, res)) return;

    const path = (req.url ?? "/").split("?")[0];
    if (path !== MCP_PATH) {
      refuse(res, 404, "MCP is served at /mcp.");
      return;
    }
    if (!options.gate.matches(bearer(req))) {
      refuse(res, 401, "Wrong or missing pairing token. Use Authorization: Bearer and the token the editor is showing.");
      return;
    }

    const mcp = createBridgeServer(options.relay);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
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
    sockets.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      options.relay.handleConnection(ws);
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, BRIDGE_HOST, () => {
      const listening = server.address();
      const port = listening && typeof listening === "object" ? listening.port : options.port;
      const address = listening && typeof listening === "object" ? listening.address : BRIDGE_HOST;
      resolve({
        port,
        address,
        close: () =>
          new Promise<void>((done) => {
            sockets.close();
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}
