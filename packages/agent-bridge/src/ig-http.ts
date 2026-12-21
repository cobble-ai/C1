import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { errorBody, IgClient, IgError, type IgCacheEntry, type IgReel } from "./ig-client";
import { parseInstagramLink, reelUrl } from "./ig-links";
import type { Ytdlp } from "./ytdlp";

/**
 * The bridge calls the editor makes for Instagram (prompt 19). Editor calls, not agent tools: the agent can't open
 * Instagram; only the person, by pasting a link and clicking.
 *
 *   POST /ig/profile        { input, cursor?, useLogin? }   ig_profile: header + 12 posts, or the next 12
 *   POST /ig/reel           { input, useLogin? }            ig_reel: one reel and its numbers
 *   POST /ig/download       { input, useLogin? }            ig_download: the video into the bridge's data folder
 *   POST /ig/cache/delete   { id, keepNotes }               ig_cache_delete
 *   GET  /ig/cache                                          what's downloaded
 *   GET  /ig/video?id=…                                     a downloaded video, for the editor to play and study
 *   GET  /ig/thumb?u=…                                      a picture from Instagram's picture servers
 *   GET  /ig/tool   POST /ig/tool/install   POST /ig/tool/update     the yt-dlp fallback, only after asking
 *
 * The caller has already checked the socket, the Host, the Origin and the pairing token. Answers never carry cookies:
 * errors are a kind and plain words, and nothing from a request's headers is ever echoed.
 */
export const IG_PREFIX = "/ig/";

export interface IgService {
  client: IgClient;
  ytdlp?: Ytdlp;
}

function cors(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  return origin ? { "access-control-allow-origin": origin, vary: "Origin", "cross-origin-resource-policy": "cross-origin" } : {};
}

function json(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...cors(req) });
  res.end(JSON.stringify(body));
}

const STATUS: Record<string, number> = { not_instagram: 400, private: 403, not_found: 404, rate_limited: 429, login_needed: 401, login_unavailable: 401, signed_in_refused: 502, tool_out_of_date: 502, network: 502, needs_tool: 424 };

function fail(req: IncomingMessage, res: ServerResponse, error: unknown): void {
  const body = errorBody(error);
  json(req, res, STATUS[body.kind] ?? 502, { error: body });
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > 64 * 1024) throw new IgError("not_instagram", "That request is too big.");
    chunks.push(buf);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new IgError("not_instagram", "That request is not JSON.");
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 2000) : "");

/** yt-dlp's -J output → a reel. */
function reelFromYtdlp(info: Record<string, unknown>, code: string): IgReel {
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return {
    code,
    url: reelUrl(code),
    handle: text(info.channel) || text(info.uploader_id),
    name: text(info.uploader) || text(info.channel),
    caption: text(info.description),
    kind: "reel",
    likes: num(info.like_count),
    comments: num(info.comment_count),
    views: num(info.view_count),
    postedAt: num(info.timestamp),
    thumb: text(info.thumbnail),
    videoUrl: null,
    width: num(info.width),
    height: num(info.height),
    signedIn: false,
  };
}

class NeedsTool extends Error {
  constructor(readonly mb: number | null) {
    super("Cobble needs a free tool (yt-dlp) to open this link.");
  }
}

/** When Cobble's own reader can't read the reel page: yt-dlp, if the person already said yes to it. */
async function viaYtdlp(service: IgService, input: string, download: boolean): Promise<IgReel | IgCacheEntry> {
  const link = parseInstagramLink(input);
  if (!link || link.kind !== "reel" || !service.ytdlp) throw new IgError("tool_out_of_date");
  const status = await service.ytdlp.status();
  if (!status.supported) throw new IgError("tool_out_of_date");
  if (!status.installed) throw new NeedsTool(status.mb);
  const url = reelUrl(link.code);
  let info: Record<string, unknown>;
  try {
    info = JSON.parse(await service.ytdlp.run(["-J", "--no-warnings", "--no-playlist", url])) as Record<string, unknown>;
  } catch (error) {
    const kind = error instanceof Error ? error.message : "failed";
    throw new IgError(kind === "rate_limited" ? "rate_limited" : kind === "login_needed" ? "login_needed" : "tool_out_of_date");
  }
  const reel = reelFromYtdlp(info, link.code);
  if (!download) return reel;
  const dir = join(service.client.cacheDir, "reels", link.code);
  await mkdir(dir, { recursive: true });
  try {
    await service.ytdlp.run(["--no-warnings", "--no-playlist", "-f", "best[ext=mp4]/best", "-o", join(dir, "video.mp4"), url], 300_000);
  } catch {
    throw new IgError("tool_out_of_date");
  }
  const bytes = (await stat(join(dir, "video.mp4"))).size;
  const entry: IgCacheEntry = { id: link.code, reel, hasVideo: true, bytes, savedAt: Math.round(Date.now() / 1000) };
  await writeFile(join(dir, "reel.json"), JSON.stringify(entry, null, 1));
  return entry;
}

export async function handleInstagram(req: IncomingMessage, res: ServerResponse, service: IgService): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  if (req.method === "OPTIONS") {
    const headers: Record<string, string> = { ...cors(req), "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "600" };
    if (req.headers["access-control-request-private-network"] === "true") headers["access-control-allow-private-network"] = "true";
    res.writeHead(204, headers);
    res.end();
    return;
  }
  const { client } = service;
  try {
    if (req.method === "GET") {
      if (path === "/ig/cache") return json(req, res, 200, { entries: await client.cacheList(), coolingDown: client.coolingDown() });
      if (path === "/ig/tool") return json(req, res, 200, service.ytdlp ? await service.ytdlp.status() : { installed: false, version: null, mb: null, supported: false });
      if (path === "/ig/video") {
        const file = await client.videoPath(url.searchParams.get("id") ?? "");
        if (!file) throw new IgError("not_found", "That video isn't downloaded any more.");
        const size = (await stat(file)).size;
        res.writeHead(200, { "content-type": "video/mp4", "content-length": String(size), "cache-control": "no-store", ...cors(req) });
        createReadStream(file).pipe(res);
        return;
      }
      if (path === "/ig/thumb") {
        const picture = await client.thumb(url.searchParams.get("u") ?? "");
        res.writeHead(200, { "content-type": picture.type, "content-length": String(picture.bytes.length), "cache-control": "private, max-age=86400", ...cors(req) });
        res.end(picture.bytes);
        return;
      }
      return json(req, res, 404, { error: { kind: "not_found", message: "No such Instagram call." } });
    }
    if (req.method !== "POST") return json(req, res, 405, { error: { kind: "not_found", message: "Use GET or POST." } });
    const input = await body(req);
    const useLogin = input.useLogin === true;
    switch (path) {
      case "/ig/profile":
        return json(req, res, 200, await client.profile(text(input.input), text(input.cursor) || null, { useLogin }));
      case "/ig/reel":
      case "/ig/download": {
        const download = path === "/ig/download";
        try {
          return json(req, res, 200, download ? await client.download(text(input.input), { useLogin }) : await client.reel(text(input.input), { useLogin }));
        } catch (error) {
          if (!(error instanceof IgError) || error.kind !== "tool_out_of_date" || useLogin) throw error;
          return json(req, res, 200, await viaYtdlp(service, text(input.input), download));
        }
      }
      case "/ig/cache/delete":
        return json(req, res, 200, await client.cacheDelete(text(input.id), input.keepNotes === true));
      case "/ig/tool/install":
      case "/ig/tool/update": {
        if (!service.ytdlp) return json(req, res, 404, { error: { kind: "tool_out_of_date", message: "This bridge can't download yt-dlp." } });
        try {
          return json(req, res, 200, await service.ytdlp.install(path === "/ig/tool/update" ? "latest" : undefined));
        } catch (error) {
          return json(req, res, 502, { error: { kind: "network", message: error instanceof Error ? error.message : "Couldn't download yt-dlp." } });
        }
      }
      default:
        return json(req, res, 404, { error: { kind: "not_found", message: "No such Instagram call." } });
    }
  } catch (error) {
    if (error instanceof NeedsTool) {
      return json(req, res, 424, { error: { kind: "needs_tool", message: `Cobble needs a free tool (yt-dlp, about ${error.mb ?? 35} MB) to open Instagram links. Download it?`, mb: error.mb } });
    }
    fail(req, res, error);
  }
}

/** Instagram for a running bridge: the data folder is ~/.cobble/instagram (COBBLE_IG_DIR overrides it), never the repo. */
export async function instagramService(home: string, env: NodeJS.ProcessEnv = process.env): Promise<IgService> {
  const { readChromeInstagramLogin } = await import("./chrome-login");
  const { Ytdlp } = await import("./ytdlp");
  const cacheDir = env.COBBLE_IG_DIR || join(home, ".cobble", "instagram");
  return { client: new IgClient({ cacheDir, readLogin: () => readChromeInstagramLogin() }), ytdlp: new Ytdlp(cacheDir) };
}
