import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

/**
 * Under `pnpm cobble`, tells this editor page which companion to pair with
 * and the one-time token to prove it knows, read from the session file the
 * companion wrote. Nothing to copy, and a reload pairs again by itself.
 *
 * Only a page served from here may ask: the browser must say the request is
 * same-origin (a web page cannot forge Sec-Fetch-Site), carry a header that
 * cross-site requests cannot send without permission, and name localhost (a
 * rebound DNS name does not). Off unless COBBLE_SESSION_FILE is set.
 */
export const SESSION_PATH = "/__cobble/session";

export function mayReadSession(headers: Record<string, string | string[] | undefined>): boolean {
  return headers["x-cobble"] === "1"
    && headers["sec-fetch-site"] === "same-origin"
    && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(headers.host ?? ""));
}

export function cobbleSessionPlugin(): Plugin {
  const file = process.env.COBBLE_SESSION_FILE;
  return {
    name: "cobble-session",
    configureServer(server) {
      if (!file) return;
      // First in line, so no other middleware (CORS) adds headers to the answer.
      server.middlewares.stack.unshift({
        route: SESSION_PATH,
        handle: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
          res.setHeader("content-type", "application/json");
          res.setHeader("cache-control", "no-store");
          if (!mayReadSession(req.headers)) {
            res.statusCode = 403;
            res.end("{}");
            return;
          }
          try {
            const { token, bridgePort } = JSON.parse(readFileSync(file, "utf8")) as { token: string; bridgePort: number };
            res.end(JSON.stringify({ token, port: bridgePort, root: process.env.COBBLE_ROOT ?? "" }));
          } catch {
            // The companion is not up yet.
            res.statusCode = 503;
            res.end("{}");
          }
        },
      });
    },
  };
}
