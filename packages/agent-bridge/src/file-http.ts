import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname, isAbsolute } from "node:path";

/**
 * GET /file?path=/abs/path.mov — a media file from this computer, for the editor's import_media tool.
 *
 * The caller has already checked the socket, the Host, the Origin and the pairing token. This serves only regular
 * files with a picture or sound extension (after following links), never a folder, and never anything else: the agent
 * can bring footage in, not read documents or keys.
 */
export const FILE_PATH = "/file";

export const MEDIA_EXTENSIONS = new Set([
  ".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".mts", ".m2ts", ".mxf", ".3gp",
  ".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".aif", ".aiff", ".caf",
  ".png", ".jpg", ".jpeg", ".heic", ".heif", ".webp", ".gif", ".tif", ".tiff",
]);

/** The most one file may be: the editor holds it in memory while importing. */
export const MAX_FILE_BYTES = 8 * 1024 ** 3;

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".heic": "image/heic",
};

function cors(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  return origin ? { "access-control-allow-origin": origin, "access-control-expose-headers": "x-file-name, content-length", vary: "Origin" } : {};
}

function refuse(req: IncomingMessage, res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...cors(req) });
  res.end(JSON.stringify({ error }));
}

/** Why a path cannot be served, or null when it can. Pure checks first, then the file system. */
export async function checkMediaPath(path: string): Promise<{ real: string; size: number } | { status: number; error: string }> {
  if (!path || !isAbsolute(path) || path.includes("\0")) return { status: 400, error: "Pass an absolute path to a file on this computer." };
  if (!MEDIA_EXTENSIONS.has(extname(path).toLowerCase())) return { status: 403, error: `${basename(path)} is not a video, audio or image file, so it is not served.` };
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    return { status: 404, error: `There is no file at ${path}.` };
  }
  if (!MEDIA_EXTENSIONS.has(extname(real).toLowerCase())) return { status: 403, error: `${basename(path)} links to a file that is not video, audio or an image.` };
  const info = await stat(real);
  if (!info.isFile()) return { status: 403, error: `${basename(path)} is not a file.` };
  if (info.size > MAX_FILE_BYTES) return { status: 413, error: `${basename(path)} is ${Math.round(info.size / 1024 ** 3)} GB; the most is 8 GB.` };
  return { real, size: info.size };
}

export async function handleFile(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === "OPTIONS") {
    const headers: Record<string, string> = { ...cors(req), "access-control-allow-methods": "GET, OPTIONS", "access-control-allow-headers": "authorization", "access-control-max-age": "600" };
    if (req.headers["access-control-request-private-network"] === "true") headers["access-control-allow-private-network"] = "true";
    res.writeHead(204, headers);
    res.end();
    return;
  }
  if (req.method !== "GET") return refuse(req, res, 405, "Use GET.");
  const path = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("path") ?? "";
  const checked = await checkMediaPath(path);
  if ("error" in checked) return refuse(req, res, checked.status, checked.error);
  res.writeHead(200, {
    "content-type": TYPES[extname(checked.real).toLowerCase()] ?? "application/octet-stream",
    "content-length": String(checked.size),
    "cache-control": "no-store",
    "x-file-name": encodeURIComponent(basename(path)),
    ...cors(req),
  });
  createReadStream(checked.real).pipe(res);
}
