import { createReadStream, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";

/**
 * A local stand-in for the R2 bucket that holds the speech models. It answers the way R2 does with
 * infra/cloudflare/cobble-models-cors.json applied: CORS for the allowed origins (exact match, never `*`), the
 * upload script's Cache-Control, and no Cross-Origin-Resource-Policy (R2 cannot set one). Files are mirrored from
 * Hugging Face into a cache folder outside the repo the first time they are asked for.
 */
export const MODEL_HOST_PORT = Number(process.env.COBBLE_E2E_MODEL_PORT ?? 48611);
export const MODEL_CACHE = process.env.COBBLE_E2E_MODEL_CACHE ?? join(tmpdir(), "cobble-e2e-model-cache");

export interface ModelHost {
  server: Server;
  requests: Array<{ path: string; origin: string | undefined; status: number }>;
  close(): Promise<void>;
}

export function startModelHost(options: { origins: string[]; cors?: boolean; port?: number }): Promise<ModelHost> {
  const requests: ModelHost["requests"] = [];
  const cors = options.cors !== false;
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://x");
      const origin = req.headers.origin;
      const headers: Record<string, string> = { vary: "Origin" };
      if (cors && origin && options.origins.includes(origin)) {
        headers["access-control-allow-origin"] = origin;
        headers["access-control-expose-headers"] = "Accept-Ranges, Content-Length, Content-Range, ETag";
      }
      const finish = (status: number) => requests.push({ path: url.pathname, origin, status });
      if (req.method === "OPTIONS") {
        if (headers["access-control-allow-origin"]) {
          headers["access-control-allow-methods"] = "GET, HEAD";
          headers["access-control-allow-headers"] = "range";
          headers["access-control-max-age"] = "86400";
        }
        res.writeHead(204, headers).end();
        finish(204);
        return;
      }
      if (!url.pathname.startsWith("/models/")) {
        res.writeHead(404, headers).end();
        finish(404);
        return;
      }
      const rel = normalize(decodeURIComponent(url.pathname.slice("/models/".length)));
      if (rel.startsWith("..")) {
        res.writeHead(400, headers).end();
        finish(400);
        return;
      }
      const file = join(MODEL_CACHE, rel);
      if (!existsSync(file)) {
        const upstream = await fetch(`https://huggingface.co/${rel}`);
        if (!upstream.ok) {
          res.writeHead(404, headers).end();
          finish(404);
          return;
        }
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(`${file}.part`, Buffer.from(await upstream.arrayBuffer()));
        renameSync(`${file}.part`, file);
      }
      const size = statSync(file).size;
      res.writeHead(200, {
        ...headers,
        "content-type": file.endsWith(".json") ? "application/json" : "application/octet-stream",
        "content-length": String(size),
        "cache-control": "public, max-age=31536000, immutable",
        "accept-ranges": "bytes",
      });
      finish(200);
      if (req.method === "HEAD") res.end();
      else createReadStream(file).pipe(res);
    })().catch(() => {
      if (!res.headersSent) res.writeHead(502).end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? MODEL_HOST_PORT, "127.0.0.1", () =>
      resolve({ server, requests, close: () => new Promise((done) => server.close(() => done())) }),
    );
  });
}
