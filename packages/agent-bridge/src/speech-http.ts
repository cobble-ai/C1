import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_PCM_BYTES, SpeechError, type SpeechEngine } from "./speech-engine";

/**
 * The speech routes on the companion's server. The caller has already checked
 * the socket is loopback, the Host is loopback, and the Origin (if any) is the
 * editor's. These add the CORS answers the editor page needs to read replies.
 *
 *   GET  /speech                         what is ready
 *   POST /speech/prepare                 start the model download if missing
 *   POST /speech/transcribe?language=en  raw s16le mono 16 kHz in, NDJSON out
 */
export const SPEECH_PATHS = new Set(["/speech", "/speech/prepare", "/speech/transcribe"]);

function cors(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  // Only reached with no Origin or the editor's own.
  return origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
}

function json(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...cors(req) });
  res.end(JSON.stringify(body));
}

/** Returns false when the path is not a speech route. */
export async function handleSpeech(req: IncomingMessage, res: ServerResponse, engine: SpeechEngine): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!SPEECH_PATHS.has(url.pathname)) return false;

  if (req.method === "OPTIONS") {
    const headers: Record<string, string> = {
      ...cors(req),
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
      "access-control-max-age": "600",
    };
    if (req.headers["access-control-request-private-network"] === "true") headers["access-control-allow-private-network"] = "true";
    res.writeHead(204, headers);
    res.end();
    return true;
  }

  if (url.pathname === "/speech") {
    if (req.method !== "GET") return json(req, res, 405, { error: "Use GET /speech." }), true;
    json(req, res, 200, engine.status());
    return true;
  }
  if (req.method !== "POST") return json(req, res, 405, { error: `Use POST ${url.pathname}.` }), true;

  if (url.pathname === "/speech/prepare") {
    req.resume();
    json(req, res, 200, engine.prepare());
    return true;
  }

  // /speech/transcribe
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/octet-stream") {
    req.resume();
    json(req, res, 415, { error: "Send the audio as application/octet-stream: signed 16-bit little-endian, mono, 16 kHz." });
    return true;
  }
  const tooLong = () => {
    // Do not read the rest: answer, then hang up.
    res.writeHead(413, { "content-type": "application/json", connection: "close", ...cors(req) });
    res.end(JSON.stringify({ error: "The audio is longer than two and a half hours. Split it and transcribe the parts." }), () => req.destroy());
    return true;
  };
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_PCM_BYTES) return tooLong();
  const controller = new AbortController();
  // The page went away (closed, reloaded, cancelled the fetch): stop the job.
  const gone = () => {
    if (!res.writableFinished) controller.abort();
  };
  res.on("close", gone);

  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
      size += buf.length;
      if (size > MAX_PCM_BYTES) return tooLong();
      chunks.push(buf);
    }
  } catch {
    return true;
  }
  if (controller.signal.aborted) return true;

  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-content-type-options": "nosniff", ...cors(req) });
  const line = (value: unknown) => {
    if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(value)}\n`);
  };
  line({ type: "progress", fraction: 0 });
  const language = url.searchParams.get("language") ?? "en";
  try {
    const result = await engine.transcribe(Buffer.concat(chunks, size), {
      language,
      signal: controller.signal,
      onProgress: (fraction) => line({ type: "progress", fraction: Math.round(fraction * 1000) / 1000 }),
    });
    line({ type: "result", words: result.words, segments: result.segments, seconds: result.seconds, engine: result.engine });
  } catch (error) {
    if (!(error instanceof SpeechError && error.code === "cancelled")) {
      line({ type: "error", message: error instanceof Error ? error.message : "The speech engine failed. Try again." });
    }
  } finally {
    res.off("close", gone);
    if (!res.writableEnded) res.end();
  }
  return true;
}
