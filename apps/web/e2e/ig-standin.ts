import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { IgClient } from "../../../packages/agent-bridge/src/ig-client";
import type { IgService } from "../../../packages/agent-bridge/src/ig-http";

/**
 * A stand-in for Instagram, for e2e (prompt 19): the bridge's real Instagram client and routes, with its fetch
 * answered from the recorded, stripped fixtures. Nothing here reaches instagram.com. The reel's "video" is the e2e
 * fixture video; thumbnails are one small PNG.
 */
const FIXTURES = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/instagram/", import.meta.url));
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
// A 9×16 PNG in a warm bone colour, standing in for every thumbnail.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAkAAAAQCAIAAABLKsIUAAAAE0lEQVR4nGN48egaLsQwKjfo5QDfNnoQWFhOhwAAAABJRU5ErkJggg==", "base64");

export interface StandIn {
  service: IgService;
  /** Every URL the client asked for, in order. */
  requests: string[];
  cacheDir: string;
}

export function instagramStandIn(videoPath: string): StandIn {
  const requests: string[] = [];
  const video = readFileSync(videoPath);
  const fake = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    if (url === "https://www.instagram.com/natgeo/") return new Response(fixture("profile-natgeo.html"), { status: 200, headers: [["content-type", "text/html"], ["set-cookie", "csrftoken=STANDIN; Path=/"]] });
    if (url === "https://www.instagram.com/instagram/") return new Response(fixture("profile-instagram.html"), { status: 200 });
    if (url === "https://www.instagram.com/api/graphql") return new Response(fixture("more-natgeo.json"), { status: 200, headers: { "content-type": "application/json" } });
    const post = /^https:\/\/www\.instagram\.com\/p\/([^/]+)\/$/.exec(url);
    if (post) {
      // Every reel of the stand-in profile answers with the recorded reel page, under its own code.
      return new Response(fixture("reel-Dg9JAcch-b6.html").replaceAll("Dg9JAcch-b6", post[1]), { status: 200 });
    }
    if (url.startsWith("https://instagram.fixture.fbcdn.net/")) return new Response(video, { status: 200, headers: { "content-type": "video/mp4", "content-length": String(video.length) } });
    if (url.startsWith("https://scontent.cdninstagram.com/")) return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
    return new Response("Sorry, this page isn't available.", { status: 404 });
  }) as unknown as typeof fetch;
  const cacheDir = mkdtempSync(join(tmpdir(), "cobble-ig-e2e-"));
  return { service: { client: new IgClient({ cacheDir, fetch: fake, pauseMs: 50 }) }, requests, cacheDir };
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** A reel code for a post made at `ms`: Instagram's ids hold the time, and the editor reads the date from them. */
export function codeAt(ms: number, n = 0): string {
  let id = (BigInt(ms - 1314220021721) << 23n) + BigInt(n);
  let code = "";
  while (id > 0n) { code = ALPHABET[Number(id % 64n)] + code; id /= 64n; }
  return code;
}
const pkOf = (code: string) => [...code].reduce((id, ch) => id * 64n + BigInt(ALPHABET.indexOf(ch)), 0n).toString();

export interface StandInReel { code: string; at: number; likes: number; comments: number; caption?: string; questions?: string[] }

/** A saved creator whose page the test changes between checks (prompt 26): the same recorded page shapes, other reels. */
export function creatorStandIn(videoPath: string, page: { handle: string; name: string; reels: StandInReel[]; wall?: boolean }): StandIn & { page: typeof page } {
  const requests: string[] = [];
  const video = readFileSync(videoPath);
  const wrap = (data: object) => `<!DOCTYPE html><html><head><title>Instagram</title></head><body><script type="application/json" data-sjs>${JSON.stringify({ require: [["ScheduledServerJS", "handle", null, [{ __bbox: { require: [["RelayPrefetchedStreamCache", "next", [], ["adp", { __bbox: { result: { data } } }]]] } }]]] })}</script><script>["LSD",[],{"token":"FIXTURE-LSD"},323]</script></body></html>`;
  const fake = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    if (page.wall) return new Response("", { status: 302, headers: { location: "https://www.instagram.com/accounts/login/?next=%2F" } });
    if (url === `https://www.instagram.com/${page.handle}/`) {
      const user = { pk: "1", id: "1", username: page.handle, full_name: page.name, is_private: false, is_verified: true, follower_count: 1000, all_media_count: null, profile_pic_url: "https://scontent.cdninstagram.com/fixture/pic.jpg", has_any_clips: true };
      const edges = page.reels.map((reel) => ({ node: { pk: pkOf(reel.code), id: `POLARIS_${pkOf(reel.code)}`, code: reel.code, media_type: 2, product_type: "clips", display_uri: "https://scontent.cdninstagram.com/fixture/thumb.jpg", user: { username: page.handle } } }));
      return new Response(wrap({ xig_user_by_username: { ...user, polaris_ordered_timeline_connection: { edges, page_info: { has_next_page: false, end_cursor: null } } } }), { status: 200, headers: { "content-type": "text/html" } });
    }
    const code = /^https:\/\/www\.instagram\.com\/p\/([^/]+)\/$/.exec(url)?.[1];
    const reel = page.reels.find((item) => item.code === code);
    if (reel) {
      const comments = (reel.questions ?? []).map((text, i) => ({ node: { pk: String(18_000_000 + i), text, user: { username: `viewer${i}` } } }));
      const media = {
        code: reel.code, media_type: 2, product_type: "clips", taken_at: Math.round(reel.at / 1000), like_count: reel.likes, comment_count: reel.comments, like_and_view_counts_disabled: false,
        caption: { text: reel.caption ?? "" }, display_uri: "https://scontent.cdninstagram.com/fixture/thumb.jpg", user: { username: page.handle, full_name: page.name },
        video_versions: [{ type: 101, url: `https://instagram.fixture.fbcdn.net/v/${reel.code}.mp4` }], original_width: 720, original_height: 1280,
      };
      return new Response(wrap({ xig_polaris_media: { pk: pkOf(reel.code), code: reel.code, if_not_gated_logged_out: media, comments_connection: { edges: comments } } }), { status: 200 });
    }
    if (url.startsWith("https://instagram.fixture.fbcdn.net/")) return new Response(video, { status: 200, headers: { "content-type": "video/mp4", "content-length": String(video.length) } });
    if (url.startsWith("https://scontent.cdninstagram.com/")) return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
    return new Response("Sorry, this page isn't available.", { status: 404 });
  }) as unknown as typeof fetch;
  const cacheDir = mkdtempSync(join(tmpdir(), "cobble-ig-e2e-"));
  return { service: { client: new IgClient({ cacheDir, fetch: fake, pauseMs: 20 }) }, requests, cacheDir, page };
}
