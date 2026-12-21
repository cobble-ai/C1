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
