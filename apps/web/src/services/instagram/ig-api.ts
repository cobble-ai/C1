/**
 * The editor's side of the bridge's Instagram calls (prompt 19): ig_profile, ig_reel, ig_download, ig_cache_delete,
 * plus the downloaded video, thumbnails and the yt-dlp fallback. Everything runs on the person's computer through
 * the bridge; with no bridge, every call says so in plain words. The editor never sees a cookie.
 */
import { IG_MESSAGES, type IgCacheEntry, type IgErrorKind, type IgPost, type IgProfile, type IgReel } from "@openreel/agent-bridge/ig-types";
import { companionBase, getBridgeSnapshot } from "../../agent-bridge/client";

export type { IgCacheEntry, IgErrorKind, IgPost, IgProfile, IgReel };
export { IG_MESSAGES };

export class IgApiError extends Error {
  constructor(
    readonly kind: IgErrorKind,
    message: string = IG_MESSAGES[kind],
    /** For needs_tool: about how big the download is. */
    readonly mb: number | null = null,
  ) {
    super(message);
    this.name = "IgApiError";
  }
}

export interface IgToolStatus {
  installed: boolean;
  version: string | null;
  mb: number | null;
  supported: boolean;
}

export interface IgMore {
  items: IgPost[];
  cursor: string | null;
  signedIn: boolean;
}

/** True when the bridge is paired, so Instagram can open. */
export function igAvailable(): boolean {
  return getBridgeSnapshot().status === "paired";
}

async function base(): Promise<{ url: string; headers: Record<string, string> }> {
  if (!igAvailable()) throw new IgApiError("no_bridge");
  const token = getBridgeSnapshot().token;
  return { url: await companionBase(), headers: token ? { authorization: `Bearer ${token}` } : {} };
}

async function errorFrom(response: Response): Promise<IgApiError> {
  const body = (await response.json().catch(() => ({}))) as { error?: { kind?: IgErrorKind; message?: string; mb?: number } | string };
  if (response.status === 404 && typeof body.error === "string") return new IgApiError("tool_out_of_date", "Your Cobble bridge is out of date. Restart it.");
  const error = typeof body.error === "object" && body.error ? body.error : {};
  const kind = error.kind && error.kind in IG_MESSAGES ? error.kind : "network";
  return new IgApiError(kind, error.message || IG_MESSAGES[kind], typeof error.mb === "number" ? error.mb : null);
}

async function post<T>(path: string, body: object): Promise<T> {
  const { url, headers } = await base();
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, { method: "POST", cache: "no-store", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new IgApiError("no_bridge");
  }
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as T;
}

async function get(path: string): Promise<Response> {
  const { url, headers } = await base();
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, { cache: "no-store", headers });
  } catch {
    throw new IgApiError("no_bridge");
  }
  if (!response.ok) throw await errorFrom(response);
  return response;
}

/** ig_profile: the header and the newest 12 posts; with a cursor, the next 12. */
export function igProfile(input: string, options: { useLogin?: boolean } = {}): Promise<IgProfile> {
  return post<IgProfile>("/ig/profile", { input, useLogin: options.useLogin === true });
}

export function igMore(input: string, cursor: string, options: { useLogin?: boolean } = {}): Promise<IgMore> {
  return post<IgMore>("/ig/profile", { input, cursor, useLogin: options.useLogin === true });
}

/** ig_reel: one reel and its numbers. */
export function igReel(input: string, options: { useLogin?: boolean } = {}): Promise<IgReel> {
  return post<IgReel>("/ig/reel", { input, useLogin: options.useLogin === true });
}

/** ig_download: the reel's video into the bridge's data folder (never the project, never uploaded). */
export function igDownload(input: string, options: { useLogin?: boolean } = {}): Promise<IgCacheEntry> {
  return post<IgCacheEntry>("/ig/download", { input, useLogin: options.useLogin === true });
}

/** ig_cache_delete: "Delete the video, keep the notes" (keepNotes) or "Delete everything". */
export function igCacheDelete(id: string, keepNotes: boolean): Promise<{ id: string; deleted: "video" | "everything" }> {
  return post("/ig/cache/delete", { id, keepNotes });
}

export async function igCacheList(): Promise<IgCacheEntry[]> {
  return ((await (await get("/ig/cache")).json()) as { entries: IgCacheEntry[] }).entries;
}

/** A downloaded video, as a file the editor can play and study. */
export async function igVideo(id: string): Promise<File> {
  const response = await get(`/ig/video?id=${encodeURIComponent(id)}`);
  return new File([await response.blob()], `${id}.mp4`, { type: "video/mp4" });
}

const thumbs = new Map<string, Promise<string>>();

/** A picture from Instagram, through the bridge, as an object URL. Kept for the session. */
export function igThumb(url: string): Promise<string> {
  if (!url) return Promise.reject(new IgApiError("not_found"));
  let pending = thumbs.get(url);
  if (!pending) {
    pending = get(`/ig/thumb?u=${encodeURIComponent(url)}`).then(async (response) => URL.createObjectURL(await response.blob()));
    pending.catch(() => thumbs.delete(url));
    thumbs.set(url, pending);
  }
  return pending;
}

export async function igToolStatus(): Promise<IgToolStatus> {
  return (await (await get("/ig/tool")).json()) as IgToolStatus;
}

/** Download yt-dlp (after the person said yes) or update it (the Update button). */
export function igToolInstall(update = false): Promise<IgToolStatus> {
  return post<IgToolStatus>(update ? "/ig/tool/update" : "/ig/tool/install", {});
}

/** "3 days ago", "5 h ago". */
export function timeSince(seconds: number | null, now = Date.now()): string {
  if (!seconds) return "";
  const s = Math.max(0, Math.round(now / 1000 - seconds));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86_400 * 30) return `${Math.round(s / 86_400)} d ago`;
  if (s < 86_400 * 365) return `${Math.round(s / (86_400 * 30))} mo ago`;
  return `${Math.round(s / (86_400 * 365))} y ago`;
}

/** 1234567 → "1.2M", 40100 → "40.1K". */
export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  if (n >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${+(n / 1e3).toFixed(1)}K`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}K`;
  return String(n);
}
