import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseInstagramLink, profileUrl, reelUrl, type InstagramLink } from "./ig-links";
import { IG_MESSAGES, type IgCacheEntry, type IgErrorKind, type IgPost, type IgPostKind, type IgProfile, type IgQuestion, type IgReel } from "./ig-types";

export { IG_MESSAGES, type IgCacheEntry, type IgErrorKind, type IgPost, type IgPostKind, type IgProfile, type IgQuestion, type IgReel } from "./ig-types";

/**
 * Instagram through the bridge (prompt 19). The same requests Instagram's own web page makes, one at a time, from the
 * person's computer, and only for links the person pasted. No crawling, no search.
 *
 * Rules this file keeps (also in ARCHITECTURE.md and the playbook):
 *  - One request at a time, with a pause between them. The first rate limit stops everything for a few minutes.
 *  - Logged out first. A signed-in request happens only when the editor says the person said yes, and the cookies
 *    for it are read for that one request, kept in a local variable, and never stored, logged or returned.
 *  - Instagram's anonymous visitor cookies (csrftoken, mid) from a profile page are kept in memory for "Show more"
 *    on that profile, for ten minutes at most, and never written anywhere.
 *  - Downloads go in the bridge's data folder (~/.cobble/instagram), never the repo.
 */

export class IgError extends Error {
  constructor(
    readonly kind: IgErrorKind,
    message: string = IG_MESSAGES[kind],
  ) {
    super(message);
    this.name = "IgError";
  }
}

export interface IgClientOptions {
  /** The bridge's data folder for Instagram (~/.cobble/instagram). Never inside the repo. */
  cacheDir: string;
  fetch?: typeof fetch;
  /** The pause between two requests to Instagram. */
  pauseMs?: number;
  /** How long to stop after a rate limit. */
  coolDownMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /**
   * Reads the person's Instagram cookies from Chrome, for one request. Called only when the editor passes
   * useLogin (after the person said yes). Returns a Cookie header, or null when it can't.
   */
  readLogin?: () => Promise<string | null>;
  /** Where to write one plain line about what happened. Never given cookies. */
  log?: (line: string) => void;
}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const IG_APP_ID = "936619743392459";
/** The query Instagram's own page sends for the next 12 posts of a profile. */
export const MORE_DOC_ID = "28904005159232689";
const NAV_HEADERS = {
  "user-agent": UA,
  accept: "text/html,application/xhtml+xml",
  "accept-language": "en-US,en;q=0.8",
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
};
/** Instagram's picture and video hosts: the only places a thumbnail or video is fetched from. */
const CDN_HOST = /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/i;
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const MAX_THUMB_BYTES = 4 * 1024 * 1024;
/** Instagram's ids start with the milliseconds since this moment, shifted left 23 bits. */
const IG_EPOCH_MS = 1314220021721;
const VISITOR_TTL_MS = 10 * 60 * 1000;

export function isCdnUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && CDN_HOST.test(parsed.hostname);
  } catch {
    return false;
  }
}

/** When a post was made, from its id. */
export function postedAtFromPk(pk: unknown): number | null {
  if (typeof pk !== "string" && typeof pk !== "number") return null;
  try {
    const ms = Number(BigInt(String(pk).split("_")[0]) >> 23n) + IG_EPOCH_MS;
    return ms > IG_EPOCH_MS && ms < Date.now() + 86_400_000 * 2 ? Math.round(ms / 1000) : null;
  } catch {
    return null;
  }
}

const firstLine = (text: unknown) => (typeof text === "string" ? (text.split("\n").find((line) => line.trim()) ?? "").trim().slice(0, 200) : "");
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const str = (value: unknown) => (typeof value === "string" ? value : "");

function kindOf(node: Record<string, unknown>): IgPostKind {
  if (node.product_type === "clips") return "reel";
  if (node.media_type === 2) return "video";
  if (node.media_type === 8) return "carousel";
  return "photo";
}

/** Every <script type="application/json"> blob on a page, parsed. Pages that change shape give an empty list. */
export function pageBlobs(html: string): unknown[] {
  const out: unknown[] = [];
  for (const match of html.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      out.push(JSON.parse(match[1]));
    } catch {
      // not JSON: skip
    }
  }
  return out;
}

/** Every value under `key` anywhere in the blobs. */
function findAll(blobs: unknown[], key: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const walk = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > 60) return;
    for (const [k, v] of Object.entries(value)) {
      if (k === key && v && typeof v === "object") found.push(v as Record<string, unknown>);
      walk(v, depth + 1);
    }
  };
  for (const blob of blobs) walk(blob, 0);
  return found;
}

function postFromNode(node: Record<string, unknown>): IgPost | null {
  const code = str(node.code);
  if (!code) return null;
  const caption = (node.caption as { text?: unknown } | null)?.text;
  const versions = (node.image_versions2 as { candidates?: { url?: string }[] } | undefined)?.candidates;
  return {
    code,
    url: reelUrl(code),
    kind: kindOf(node),
    thumb: str(node.display_uri) || str(versions?.[0]?.url),
    caption: firstLine(caption),
    postedAt: num(node.taken_at) ?? postedAtFromPk(node.pk),
    views: num(node.play_count) ?? num(node.ig_play_count) ?? num(node.view_count),
    likes: num(node.like_count),
  };
}

/** A profile page (logged out) → the header, the first 12 posts and the cursor. */
export function parseProfilePage(html: string, handle: string): { profile: IgProfile; userId: string; lsd: string | null } {
  const blobs = pageBlobs(html);
  const users = findAll(blobs, "xig_user_by_username");
  const header = users.find((user) => typeof user.username === "string");
  const timeline = users.find((user) => user.polaris_ordered_timeline_connection)?.polaris_ordered_timeline_connection as
    | { edges?: { node?: Record<string, unknown> }[]; page_info?: { end_cursor?: string | null; has_next_page?: boolean } }
    | undefined;
  if (!header) {
    if (/"is_private":true/.test(html)) throw new IgError("private");
    if (/accounts\/login/.test(html) && !/xig_/.test(html)) throw new IgError("login_needed");
    if (/Page Not Found|isn&#039;t available|Sorry, this page/i.test(html)) throw new IgError("not_found");
    // A profile that doesn't exist comes back as an ordinary page with no profile data at all (checked live, prompt 19).
    // Profile data that is there but can't be read means Instagram changed its page.
    if (blobs.length && !/xig_user/.test(html)) throw new IgError("not_found", `Cobble couldn't find @${handle} on Instagram. Check the link.`);
    throw new IgError(blobs.length ? "tool_out_of_date" : "login_needed");
  }
  if (header.is_private === true) throw new IgError("private");
  // "Show more" asks for the profile by its graph id (id), not its pk; the timeline blob carries both.
  const timelineOwner = users.find((user) => user.polaris_ordered_timeline_connection);
  const userId = str(timelineOwner?.id) || str(header.id) || str(header.pk);
  const items = (timeline?.edges ?? []).map((edge) => (edge.node ? postFromNode(edge.node) : null)).filter((post): post is IgPost => post !== null);
  const cursor = timeline?.page_info?.has_next_page !== false && timeline?.page_info?.end_cursor ? `${userId}:${timeline.page_info.end_cursor}` : null;
  const lsd = /"LSD",\[\],\{[^{}]*"token":"([^"]+)"/.exec(html)?.[1] ?? null;
  const username = str(header.username) || handle;
  return {
    userId,
    lsd,
    profile: {
      handle: username,
      name: str(header.full_name) || username,
      pic: str(header.profile_pic_url),
      url: profileUrl(username),
      followers: num(header.follower_count),
      posts: num(header.media_count) ?? num(header.all_media_count),
      verified: header.is_verified === true,
      items,
      cursor,
      signedIn: false,
    },
  };
}

/** The answer to "Show more" → the next posts and cursor. */
export function parseMore(json: unknown, userId: string): { items: IgPost[]; cursor: string | null } {
  const connection = (json as { data?: { node?: { polaris_ordered_timeline_connection?: unknown } } })?.data?.node?.polaris_ordered_timeline_connection as
    | { edges?: { node?: Record<string, unknown> }[]; page_info?: { end_cursor?: string | null; has_next_page?: boolean } }
    | undefined;
  if (!connection?.edges) throw new IgError("tool_out_of_date");
  const items = connection.edges.map((edge) => (edge.node ? postFromNode(edge.node) : null)).filter((post): post is IgPost => post !== null);
  const end = connection.page_info?.end_cursor;
  return { items, cursor: connection.page_info?.has_next_page && end ? `${userId}:${end}` : null };
}

function reelFromMedia(media: Record<string, unknown>, code: string, signedIn: boolean): IgReel {
  const user = (media.user ?? media.owner ?? {}) as Record<string, unknown>;
  const videos = media.video_versions as { url?: string; width?: number; height?: number }[] | undefined;
  const carousel = media.carousel_media as Record<string, unknown>[] | undefined;
  const firstVideo = videos?.[0]?.url ?? (carousel?.find((item) => Array.isArray(item.video_versions))?.video_versions as { url?: string }[] | undefined)?.[0]?.url;
  const versions = (media.image_versions2 as { candidates?: { url?: string }[] } | undefined)?.candidates;
  const caption = (media.caption as { text?: unknown } | null)?.text;
  const hidden = media.like_and_view_counts_disabled === true;
  return {
    code,
    url: reelUrl(code),
    handle: str(user.username),
    name: str(user.full_name) || str(user.username),
    caption: typeof caption === "string" ? caption.slice(0, 2200) : "",
    kind: kindOf(media),
    likes: hidden ? null : num(media.like_count),
    comments: num(media.comment_count),
    views: hidden ? null : (num(media.play_count) ?? num(media.ig_play_count) ?? num(media.view_count) ?? num(media.video_view_count)),
    postedAt: num(media.taken_at) ?? postedAtFromPk(media.pk),
    thumb: str(media.display_uri) || str(versions?.[0]?.url),
    videoUrl: firstVideo && isCdnUrl(firstVideo) ? firstVideo : null,
    width: num(media.original_width) ?? num(videos?.[0]?.width),
    height: num(media.original_height) ?? num(videos?.[0]?.height),
    signedIn,
  };
}

/** A post page /p/<code>/ (logged out) → the reel. */
export function parseReelPage(html: string, code: string): IgReel {
  const blobs = pageBlobs(html);
  const holder = findAll(blobs, "xig_polaris_media")[0];
  const media = (holder?.if_not_gated_logged_out ?? null) as Record<string, unknown> | null;
  if (!media) {
    if (holder) throw new IgError("login_needed");
    if (/accounts\/login/.test(html) && !/xig_/.test(html)) throw new IgError("login_needed");
    if (/Page Not Found|isn&#039;t available|Sorry, this page/i.test(html)) throw new IgError("not_found");
    throw new IgError(blobs.length ? "tool_out_of_date" : "login_needed");
  }
  const reel = reelFromMedia(media, code, false);
  return { ...reel, ...pageQuestions(holder, reel.handle) };
}

/**
 * The questions among the comments a post's page carries (prompt 26). Logged out the page has the first 12. Only
 * comments with a question mark are kept, without who wrote them, and never the creator's own.
 */
export function pageQuestions(holder: Record<string, unknown> | undefined, owner: string): { questions: IgQuestion[]; commentsRead: number } {
  const edges = (holder?.comments_connection as { edges?: { node?: Record<string, unknown> }[] } | undefined)?.edges ?? [];
  const nodes = edges.map((edge) => edge.node).filter((node): node is Record<string, unknown> => Boolean(node) && typeof node!.text === "string");
  const questions = nodes
    .filter((node) => str(node.text).includes("?") && str((node.user as { username?: unknown } | undefined)?.username) !== owner)
    .map((node) => ({ id: str(node.pk) || str(node.id), text: str(node.text).replace(/@[\w.]+/g, "").replace(/\s+/g, " ").trim().slice(0, 200) }))
    .filter((question) => question.id && question.text.length > 3);
  return { questions, commentsRead: nodes.length };
}

/** Instagram's media id from a shortcode (the reverse of what the app does to make links). */
export function pkFromCode(code: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let id = 0n;
  for (const ch of code.slice(0, 11)) id = id * 64n + BigInt(alphabet.indexOf(ch));
  return id.toString();
}

const safeId = (code: string) => code.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);

export class IgClient {
  private readonly fetcher: typeof fetch;
  private readonly pauseMs: number;
  private readonly coolDownMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  /** Every request sent since this started, so the buddy can say how many a check took. */
  requests = 0;
  private last = 0;
  private stoppedUntil = 0;
  /** Instagram's anonymous visitor state for "Show more" on one profile: memory only, ten minutes. */
  private readonly visitors = new Map<string, { lsd: string; jar: string[]; handle: string; at: number }>();

  constructor(private readonly options: IgClientOptions) {
    this.fetcher = options.fetch ?? fetch;
    this.pauseMs = options.pauseMs ?? 2000;
    this.coolDownMs = options.coolDownMs ?? 5 * 60 * 1000;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  get cacheDir(): string {
    return this.options.cacheDir;
  }

  private log(line: string): void {
    this.options.log?.(line);
  }

  /** Whether Instagram rate limited us and we are waiting. */
  coolingDown(): boolean {
    return this.now() < this.stoppedUntil;
  }

  /** One request to Instagram at a time, with a pause between them; none at all while cooling down. */
  private request(url: string, init: RequestInit, gap = this.pauseMs): Promise<Response> {
    const run = async () => {
      if (this.coolingDown()) throw new IgError("rate_limited");
      const wait = this.last + gap - this.now();
      if (wait > 0) await this.sleep(wait);
      let response: Response;
      this.requests += 1;
      try {
        response = await this.fetcher(url, { redirect: "manual", ...init });
      } catch {
        throw new IgError("network");
      } finally {
        this.last = this.now();
      }
      if (response.status === 429 || response.status === 560) {
        this.stoppedUntil = this.now() + this.coolDownMs;
        this.log("Instagram asked Cobble to slow down; stopped for a few minutes.");
        throw new IgError("rate_limited");
      }
      return response;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async login(useLogin: boolean | undefined): Promise<string | null> {
    if (!useLogin) return null;
    if (!this.options.readLogin) throw new IgError("login_unavailable");
    let cookie: string | null = null;
    try {
      cookie = await this.options.readLogin();
    } catch {
      cookie = null;
    }
    if (!cookie || !/(?:^|;\s*)sessionid=/.test(cookie)) throw new IgError("login_unavailable");
    return cookie;
  }

  private static async page(response: Response): Promise<string> {
    const location = response.headers.get("location") ?? "";
    if (response.status >= 300 && response.status < 400) {
      if (/accounts\/login|challenge/.test(location)) throw new IgError("login_needed");
      throw new IgError("not_found");
    }
    if (response.status === 404) throw new IgError("not_found");
    if (response.status === 401 || response.status === 403) throw new IgError("login_needed");
    if (!response.ok) throw new IgError("network");
    const text = await response.text();
    if (/Please wait a few minutes before you try again/i.test(text)) throw new IgError("rate_limited");
    return text;
  }

  private target(input: string): InstagramLink {
    const link = parseInstagramLink(input);
    if (!link) throw new IgError("not_instagram");
    return link;
  }

  /** ig_profile: a profile's newest 12 posts, or the next 12 with a cursor. */
  async profile(input: string, cursor?: string | null, opts: { useLogin?: boolean } = {}): Promise<IgProfile | { items: IgPost[]; cursor: string | null; signedIn: boolean }> {
    const link = this.target(input);
    if (link.kind !== "profile") throw new IgError("not_instagram", "That's a reel link, not a profile. Cobble opened the reel instead.");
    const cookie = await this.login(opts.useLogin);
    if (cookie) return cursor ? this.moreSignedIn(link.handle, cursor, cookie) : this.profileSignedIn(link.handle, cookie);
    if (cursor) return this.more(link.handle, cursor);
    const response = await this.request(link.url, { headers: NAV_HEADERS });
    const html = await IgClient.page(response);
    const parsed = parseProfilePage(html, link.handle);
    const jar = (response.headers.getSetCookie?.() ?? []).map((line) => line.split(";")[0]).filter((pair) => /^(csrftoken|mid|ig_did|datr)=/.test(pair));
    if (parsed.lsd && parsed.userId) this.visitors.set(parsed.userId, { lsd: parsed.lsd, jar, handle: parsed.profile.handle, at: this.now() });
    this.log(`Opened @${parsed.profile.handle}: ${parsed.profile.items.length} posts.`);
    return parsed.profile;
  }

  private async more(handle: string, cursor: string): Promise<{ items: IgPost[]; cursor: string | null; signedIn: boolean }> {
    const split = cursor.indexOf(":");
    if (split < 1) throw new IgError("tool_out_of_date");
    const userId = cursor.slice(0, split);
    const after = cursor.slice(split + 1);
    let visitor = this.visitors.get(userId);
    if (!visitor || this.now() - visitor.at > VISITOR_TTL_MS) {
      this.visitors.delete(userId);
      await this.profile(handle);
      visitor = this.visitors.get(userId);
      if (!visitor) throw new IgError("tool_out_of_date");
    }
    const csrf = visitor.jar.find((pair) => pair.startsWith("csrftoken="))?.slice("csrftoken=".length) ?? "";
    const variables = {
      after,
      before: null,
      data: { count: 12, include_reel_media_seen_timestamp: true, include_relationship_info: true, latest_besties_reel_media: true, latest_reel_media: true },
      first: 12,
      last: null,
      id: userId,
      __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false,
    };
    const body = new URLSearchParams({ variables: JSON.stringify(variables), doc_id: MORE_DOC_ID, server_timestamps: "true", lsd: visitor.lsd });
    const response = await this.request("https://www.instagram.com/api/graphql", {
      method: "POST",
      body,
      headers: {
        "user-agent": UA,
        accept: "*/*",
        "content-type": "application/x-www-form-urlencoded",
        "x-ig-app-id": IG_APP_ID,
        "x-fb-lsd": visitor.lsd,
        "x-csrftoken": csrf,
        cookie: visitor.jar.join("; "),
        origin: "https://www.instagram.com",
        referer: profileUrl(visitor.handle),
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-origin",
      },
    });
    if (response.status === 401 || response.status === 403) throw new IgError("login_needed");
    if (!response.ok) throw new IgError("network");
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new IgError("tool_out_of_date");
    }
    if ((json as { require_login?: boolean })?.require_login) throw new IgError("login_needed");
    const page = parseMore(json, userId);
    this.log(`Loaded ${page.items.length} more posts from @${visitor.handle}.`);
    return { ...page, signedIn: false };
  }

  /** The headers Instagram's own web page sends with its API calls. Without the last few, the API can answer 404. */
  private apiHeaders(cookie: string, referer: string): Record<string, string> {
    const csrf = /(?:^|;\s*)csrftoken=([^;]+)/.exec(cookie)?.[1] ?? "";
    return {
      "user-agent": UA,
      accept: "*/*",
      "accept-language": "en-US,en;q=0.8",
      "x-ig-app-id": IG_APP_ID,
      "x-csrftoken": csrf,
      "x-asbd-id": "129477",
      "x-ig-www-claim": "0",
      "x-requested-with": "XMLHttpRequest",
      cookie,
      referer,
      "sec-fetch-dest": "empty",
      "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "cors",
    };
  }

  /**
   * One signed-in API call. A refusal is "signed_in_refused", never "not_found": the link is fine, it's the API that
   * said no. One plain line goes to the log with which call and its status (never the cookie).
   */
  private async apiJson(url: string, cookie: string, referer: string, what: string): Promise<Record<string, unknown>> {
    const response = await this.request(url, { headers: this.apiHeaders(cookie, referer), redirect: "manual" });
    if (!response.ok) {
      this.log(`Signed in: ${what} answered ${response.status}${response.status >= 300 && response.status < 400 ? ` (to ${(response.headers.get("location") ?? "").replace(/\?.*$/, "")})` : ""}.`);
      if (response.status === 429) throw new IgError("rate_limited");
      // The login itself wasn't accepted (expired, or a sign-in page): say it's the login.
      if (response.status === 401 || response.status === 403 || /accounts\/login|challenge/.test(response.headers.get("location") ?? "")) throw new IgError("login_unavailable");
      throw new IgError("signed_in_refused");
    }
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      this.log(`Signed in: ${what} didn't answer with JSON.`);
      throw new IgError("signed_in_refused");
    }
  }

  /**
   * Signed in (after the person said yes): the profile with views. First tried live by the person on 2026-12-22,
   * when web_profile_info's 404 came out as "this page doesn't exist". Now: the header from web_profile_info, or else
   * from the profile page itself (fetched with the login); the posts from the signed-in feed, or else the page's own
   * 12 with each reel's numbers read signed in, one after another.
   */
  private async profileSignedIn(handle: string, cookie: string): Promise<IgProfile> {
    let header: Omit<IgProfile, "items" | "cursor" | "signedIn"> | null = null;
    let userId = "";
    let pageItems: IgPost[] = [];
    try {
      const info = await this.apiJson(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`, cookie, profileUrl(handle), "the profile");
      const user = (info.data as { user?: Record<string, unknown> } | undefined)?.user;
      if (user) {
        if (user.is_private === true && user.followed_by_viewer !== true) throw new IgError("private");
        userId = str(user.id);
        header = {
          handle: str(user.username) || handle,
          name: str(user.full_name) || handle,
          pic: str(user.profile_pic_url_hd) || str(user.profile_pic_url),
          url: profileUrl(str(user.username) || handle),
          followers: num((user.edge_followed_by as { count?: number } | undefined)?.count),
          posts: num((user.edge_owner_to_timeline_media as { count?: number } | undefined)?.count),
          verified: user.is_verified === true,
        };
      }
    } catch (error) {
      if (error instanceof IgError && error.kind === "private") throw error;
    }
    if (!header || !userId) {
      // The profile page, as a signed-in browser would load it.
      const response = await this.request(profileUrl(handle), { headers: { ...NAV_HEADERS, cookie } });
      const parsed = parseProfilePage(await IgClient.page(response), handle);
      const { items, cursor: _cursor, signedIn: _signedIn, ...rest } = parsed.profile;
      header = rest;
      userId = parsed.userId;
      pageItems = items;
    }
    let page: { items: IgPost[]; cursor: string | null } = { items: [], cursor: null };
    try {
      if (userId) page = await this.moreSignedIn(handle, `${userId}:`, cookie);
    } catch (error) {
      if (!pageItems.length) throw error;
    }
    if (!page.items.length && pageItems.length) {
      page = { items: await this.withViews(pageItems, cookie), cursor: null };
    }
    const views = page.items.filter((item) => item.views !== null).length;
    this.log(`Opened @${header.handle} signed in: ${page.items.length} posts, ${views} with views.`);
    return { ...header, items: page.items, cursor: page.cursor, signedIn: views > 0 };
  }

  /** The page's own posts, each reel's numbers read signed in, one after another. Stops at the first refusal. */
  private async withViews(items: IgPost[], cookie: string): Promise<IgPost[]> {
    const out = [...items];
    for (let index = 0; index < out.length; index += 1) {
      const item = out[index];
      if (item.kind !== "reel" && item.kind !== "video") continue;
      try {
        const info = await this.apiJson(`https://www.instagram.com/api/v1/media/${pkFromCode(item.code)}/info/`, cookie, item.url, "a reel's numbers");
        const media = (info.items as Record<string, unknown>[] | undefined)?.[0];
        if (!media) continue;
        const reel = reelFromMedia(media, item.code, true);
        out[index] = { ...item, views: reel.views ?? item.views, likes: reel.likes ?? item.likes, postedAt: reel.postedAt ?? item.postedAt };
      } catch {
        break;
      }
    }
    return out;
  }

  private async moreSignedIn(handle: string, cursor: string, cookie: string): Promise<{ items: IgPost[]; cursor: string | null; signedIn: boolean }> {
    const split = cursor.indexOf(":");
    const userId = cursor.slice(0, split);
    const maxId = cursor.slice(split + 1);
    const feed = await this.apiJson(`https://www.instagram.com/api/v1/feed/user/${encodeURIComponent(userId)}/?count=12${maxId ? `&max_id=${encodeURIComponent(maxId)}` : ""}`, cookie, profileUrl(handle), "the posts");
    const items = ((feed.items as Record<string, unknown>[] | undefined) ?? []).map(postFromNode).filter((post): post is IgPost => post !== null);
    const next = feed.more_available === true && typeof feed.next_max_id === "string" ? `${userId}:${feed.next_max_id}` : null;
    return { items, cursor: next, signedIn: true };
  }

  /** ig_reel: one reel or post, with its numbers and a link to the video. */
  async reel(input: string, opts: { useLogin?: boolean } = {}): Promise<IgReel> {
    const link = this.target(input);
    if (link.kind !== "reel") throw new IgError("not_instagram", "That's a profile link, not a reel.");
    const cookie = await this.login(opts.useLogin);
    if (cookie) {
      const info = await this.apiJson(`https://www.instagram.com/api/v1/media/${pkFromCode(link.code)}/info/`, cookie, link.url, "the reel");
      const media = (info.items as Record<string, unknown>[] | undefined)?.[0];
      if (!media) throw new IgError("not_found");
      return reelFromMedia(media, link.code, true);
    }
    const response = await this.request(`https://www.instagram.com/p/${link.code}/`, { headers: NAV_HEADERS });
    const reel = parseReelPage(await IgClient.page(response), link.code);
    this.log(`Opened reel ${link.code}.`);
    return reel;
  }

  private folder(id: string): string {
    const clean = safeId(id);
    if (!clean) throw new IgError("not_found", "There's no saved reel with that id.");
    return join(this.options.cacheDir, "reels", clean);
  }

  /** ig_download: the reel's video into the bridge's data folder. Returns where it is and the reel. */
  async download(input: string, opts: { useLogin?: boolean } = {}): Promise<IgCacheEntry> {
    const reel = await this.reel(input, opts);
    if (!reel.videoUrl) throw new IgError("not_found", "This post is a photo, so there's no video to study.");
    const response = await this.request(reel.videoUrl, { headers: { "user-agent": UA, accept: "*/*", referer: "https://www.instagram.com/" }, redirect: "follow" }, 500);
    if (!response.ok || !response.body) throw new IgError(response.status === 403 ? "login_needed" : "network");
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_VIDEO_BYTES) throw new IgError("network", "This video is too big to study.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_VIDEO_BYTES) throw new IgError("network", "This video is too big to study.");
    const dir = this.folder(reel.code);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "video.mp4"), bytes);
    const entry: IgCacheEntry = { id: reel.code, reel: { ...reel, videoUrl: null }, hasVideo: true, bytes: bytes.length, savedAt: Math.round(this.now() / 1000) };
    await writeFile(join(dir, "reel.json"), JSON.stringify(entry, null, 1));
    this.log(`Saved reel ${reel.code} (${Math.round(bytes.length / 1024)} KB).`);
    return entry;
  }

  /** The path of a downloaded video, or null. */
  async videoPath(id: string): Promise<string | null> {
    const path = join(this.folder(id), "video.mp4");
    try {
      return (await stat(path)).isFile() ? path : null;
    } catch {
      return null;
    }
  }

  async cacheList(): Promise<IgCacheEntry[]> {
    const root = join(this.options.cacheDir, "reels");
    let names: string[] = [];
    try {
      names = await readdir(root);
    } catch {
      return [];
    }
    const entries: IgCacheEntry[] = [];
    for (const name of names) {
      try {
        const entry = JSON.parse(await readFile(join(root, name, "reel.json"), "utf8")) as IgCacheEntry;
        entry.hasVideo = (await this.videoPath(name)) !== null;
        entries.push(entry);
      } catch {
        // half-written: skip
      }
    }
    return entries.sort((a, b) => b.savedAt - a.savedAt);
  }

  /** ig_cache_delete: "Delete the video, keep the notes" (keepNotes) or "Delete everything". */
  async cacheDelete(id: string, keepNotes: boolean): Promise<{ id: string; deleted: "video" | "everything" }> {
    const dir = this.folder(id);
    if (keepNotes) {
      const names = await readdir(dir).catch(() => [] as string[]);
      for (const name of names) if (name !== "reel.json") await rm(join(dir, name), { recursive: true, force: true });
      try {
        const entry = JSON.parse(await readFile(join(dir, "reel.json"), "utf8")) as IgCacheEntry;
        await writeFile(join(dir, "reel.json"), JSON.stringify({ ...entry, hasVideo: false, bytes: 0 }, null, 1));
      } catch {
        // nothing saved: fine
      }
      return { id: safeId(id), deleted: "video" };
    }
    await rm(dir, { recursive: true, force: true });
    return { id: safeId(id), deleted: "everything" };
  }

  /** Deletes every downloaded video and note. */
  async cacheClear(): Promise<void> {
    await rm(join(this.options.cacheDir, "reels"), { recursive: true, force: true });
    await rm(join(this.options.cacheDir, "thumbs"), { recursive: true, force: true });
  }

  /** A picture from Instagram's picture servers, kept on disk so the grid doesn't fetch it twice. Never sends cookies. */
  async thumb(url: string): Promise<{ bytes: Buffer; type: string }> {
    if (!isCdnUrl(url)) throw new IgError("not_found", "Cobble only shows pictures from Instagram.");
    const dir = join(this.options.cacheDir, "thumbs");
    const name = createHash("sha256").update(new URL(url).pathname).digest("hex").slice(0, 32);
    const path = join(dir, `${name}.jpg`);
    try {
      return { bytes: await readFile(path), type: "image/jpeg" };
    } catch {
      // not yet
    }
    const response = await this.request(url, { headers: { "user-agent": UA, accept: "image/*" }, redirect: "follow" }, 150);
    if (!response.ok) throw new IgError(response.status === 404 || response.status === 403 ? "not_found" : "network", "Instagram didn't send this picture.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_THUMB_BYTES) throw new IgError("network", "This picture is too big.");
    await mkdir(dir, { recursive: true });
    await writeFile(path, bytes);
    return { bytes, type: response.headers.get("content-type")?.startsWith("image/") ? (response.headers.get("content-type") as string) : "image/jpeg" };
  }
}

/** What the editor gets back for an error: the kind and the plain words, nothing else. */
export function errorBody(error: unknown): { kind: IgErrorKind; message: string } {
  if (error instanceof IgError) return { kind: error.kind, message: error.message };
  return { kind: "network", message: IG_MESSAGES.network };
}
