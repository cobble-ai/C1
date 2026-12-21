import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorBody, IgClient, IgError, isCdnUrl, parseMore, parseProfilePage, parseReelPage, pkFromCode, postedAtFromPk, type IgProfile } from "./ig-client";
import { handleInstagram } from "./ig-http";
import { decryptChromeValue, chromeKey } from "./chrome-login";
import { createCipheriv } from "node:crypto";
import { Ytdlp } from "./ytdlp";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/instagram/${name}`, import.meta.url), "utf8");
const SECRET = "sessionid=SECRET-SESSION-1234; csrftoken=SECRET-CSRF-5678; ds_user_id=99";

const SIGNED_IN_MEDIA = { pk: "4052434852665353978", code: "Dg9JAcch-b6", media_type: 2, product_type: "clips", like_count: 115385, play_count: 2400000, taken_at: 1797354006, user: { username: "natgeo", full_name: "National Geographic" }, video_versions: [{ url: "https://instagram.fixture.fbcdn.net/v/Dg9JAcch-b6.mp4" }] };

type Call = { url: string; init: RequestInit };

/** A stand-in for Instagram that answers from the recorded, stripped fixtures. */
function fakeInstagram(overrides: Partial<Record<string, () => Response>> = {}) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    for (const [match, make] of Object.entries(overrides)) if (url.includes(match) && make) return make();
    if (url === "https://www.instagram.com/natgeo/") {
      return new Response(fixture("profile-natgeo.html"), { status: 200, headers: [["content-type", "text/html"], ["set-cookie", "csrftoken=VISITOR-CSRF; Path=/"], ["set-cookie", "mid=VISITOR-MID; Path=/"]] });
    }
    if (url === "https://www.instagram.com/instagram/") return new Response(fixture("profile-instagram.html"), { status: 200 });
    if (url === "https://www.instagram.com/api/graphql") return new Response(fixture("more-natgeo.json"), { status: 200, headers: { "content-type": "application/json" } });
    if (url === "https://www.instagram.com/p/Dg9JAcch-b6/") return new Response(fixture("reel-Dg9JAcch-b6.html"), { status: 200 });
    if (url.startsWith("https://instagram.fixture.fbcdn.net/")) return new Response(Buffer.from("FAKE-MP4-BYTES"), { status: 200, headers: { "content-type": "video/mp4" } });
    if (url.startsWith("https://scontent.cdninstagram.com/")) return new Response(Buffer.from([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpeg" } });
    if (url.includes("/api/v1/")) return new Response(JSON.stringify({ status: "ok", items: [] }), { status: 200 });
    return new Response("Sorry, this page isn't available.", { status: 404 });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const dirs: string[] = [];
function client(fake = fakeInstagram(), extra: Partial<ConstructorParameters<typeof IgClient>[0]> = {}) {
  const cacheDir = mkdtempSync(join(tmpdir(), "cobble-ig-test-"));
  dirs.push(cacheDir);
  let clock = 1_000_000;
  const sleeps: number[] = [];
  const ig = new IgClient({
    cacheDir,
    fetch: fake.fetch,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    ...extra,
  });
  return { ig, cacheDir, sleeps, fake, tick: (ms: number) => (clock += ms) };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("parsing Instagram's pages (recorded, stripped fixtures)", () => {
  it("reads a profile's header, 12 posts and a cursor", () => {
    const { profile, userId, lsd } = parseProfilePage(fixture("profile-natgeo.html"), "natgeo");
    expect(profile).toMatchObject({ handle: "natgeo", name: "National Geographic", followers: 267015058, verified: true, signedIn: false });
    expect(profile.items).toHaveLength(12);
    expect(profile.items[0]).toMatchObject({ code: "Dg9JAcch-b6", kind: "reel", url: "https://www.instagram.com/reel/Dg9JAcch-b6/", views: null, likes: null });
    expect(profile.items[0].caption).toBe("Post 1 from @natgeo: a fixture caption.");
    expect(profile.items[1].kind).toBe("carousel");
    expect(profile.cursor).toBe(`${userId}:FIXTURE-CURSOR-natgeo`);
    expect(lsd).toBe("FIXTURE-LSD");
  });

  it("works out when a post was made from its id", () => {
    const at = postedAtFromPk("4052434852665353978");
    expect(at).not.toBeNull();
    expect(Math.abs((at ?? 0) - 1797354006)).toBeLessThan(86_400);
  });

  it("reads the next page and stops when there is no more", () => {
    const page = parseMore(JSON.parse(fixture("more-natgeo.json")), "17841400573960012");
    expect(page.items).toHaveLength(12);
    expect(page.cursor).toBeNull();
  });

  it("reads a reel's numbers and video link", () => {
    const reel = parseReelPage(fixture("reel-Dg9JAcch-b6.html"), "Dg9JAcch-b6");
    expect(reel).toMatchObject({ handle: "natgeo", likes: 115385, comments: 450, views: null, postedAt: 1797354006, kind: "reel", width: 720, height: 1280 });
    expect(reel.videoUrl).toBe("https://instagram.fixture.fbcdn.net/v/Dg9JAcch-b6.mp4");
  });

  it("turns a shortcode into the media id", () => {
    expect(pkFromCode("Dg9JAcch-b6")).toBe("4052434852665353978");
  });

  it("says not found for a page with no profile data, and out of date when the data is there in a new shape", () => {
    const kind = (html: string) => {
      try {
        parseProfilePage(html, "nobody_here");
      } catch (error) {
        return [(error as IgError).kind, (error as IgError).message];
      }
      return null;
    };
    expect(kind('<html><script type="application/json">{"a":1}</script></html>')).toEqual(["not_found", "Cobble couldn't find @nobody_here on Instagram. Check the link."]);
    expect(kind('<html><script type="application/json">{"xig_user_by_username_v2":{"name":"x"}}</script></html>')?.[0]).toBe("tool_out_of_date");
  });

  it("says private for a private account", () => {
    const html = fixture("profile-natgeo.html").replace('"is_private":false', '"is_private":true');
    expect(() => parseProfilePage(html, "natgeo")).toThrow(/private/);
  });

  it("only trusts Instagram's picture servers", () => {
    expect(isCdnUrl("https://scontent-lhr8-1.cdninstagram.com/v/x.jpg")).toBe(true);
    expect(isCdnUrl("https://instagram.flhr4-1.fna.fbcdn.net/v/x.mp4")).toBe(true);
    expect(isCdnUrl("https://evil.test/cdninstagram.com.jpg")).toBe(false);
    expect(isCdnUrl("http://scontent.cdninstagram.com/x.jpg")).toBe(false);
  });
});

describe("IgClient", () => {
  it("opens a profile and then 12 more, one request at a time with a pause", async () => {
    const { ig, sleeps, fake } = client();
    const profile = (await ig.profile("https://www.instagram.com/natgeo/?igsh=x")) as IgProfile;
    expect(profile.items).toHaveLength(12);
    const more = await ig.profile("natgeo".replace(/^/, "@"), profile.cursor);
    expect(more.items).toHaveLength(12);
    expect(more.cursor).toBeNull();
    expect(fake.calls.map((call) => call.url)).toEqual(["https://www.instagram.com/natgeo/", "https://www.instagram.com/api/graphql"]);
    expect(sleeps).toEqual([2000]);
    // "Show more" sends Instagram's own anonymous visitor cookies back, and nothing else.
    const headers = fake.calls[1].init.headers as Record<string, string>;
    expect(headers.cookie).toBe("csrftoken=VISITOR-CSRF; mid=VISITOR-MID");
    expect(headers["x-fb-lsd"]).toBe("FIXTURE-LSD");
    const body = new URLSearchParams(String(fake.calls[1].init.body));
    expect(JSON.parse(body.get("variables") ?? "{}")).toMatchObject({ after: "FIXTURE-CURSOR-natgeo", first: 12, id: "17841400573960012" });
  });

  it("runs requests one after another even when asked at once", async () => {
    const { ig, fake } = client();
    let inFlight = 0;
    let most = 0;
    const slow = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((done) => setTimeout(done, 5));
      inFlight -= 1;
      return fake.fetch(input, init);
    });
    (ig as unknown as { fetcher: typeof fetch }).fetcher = slow as unknown as typeof fetch;
    await Promise.all([ig.profile("@natgeo"), ig.profile("@instagram"), ig.reel("https://www.instagram.com/reel/Dg9JAcch-b6/")]);
    expect(most).toBe(1);
  });

  it("stops at the first rate limit and says so in plain words", async () => {
    const fake = fakeInstagram({ "instagram.com/natgeo/": () => new Response("", { status: 429 }) });
    const { ig, tick } = client(fake);
    await expect(ig.profile("@natgeo")).rejects.toMatchObject({ kind: "rate_limited", message: "Instagram asked Cobble to slow down. Try again in a few minutes." });
    await expect(ig.reel("https://www.instagram.com/reel/Dg9JAcch-b6/")).rejects.toMatchObject({ kind: "rate_limited" });
    expect(fake.calls).toHaveLength(1);
    tick(5 * 60 * 1000 + 1);
    await expect(ig.reel("https://www.instagram.com/reel/Dg9JAcch-b6/")).resolves.toMatchObject({ code: "Dg9JAcch-b6" });
  });

  it("says login needed when Instagram sends the login page", async () => {
    const fake = fakeInstagram({ "/p/Dg9JAcch-b6/": () => new Response(null, { status: 302, headers: { location: "https://www.instagram.com/accounts/login/?next=/p/Dg9JAcch-b6/" } }) });
    const { ig } = client(fake);
    await expect(ig.reel("instagram.com/p/Dg9JAcch-b6")).rejects.toMatchObject({ kind: "login_needed", message: "Instagram wants you signed in to open this." });
  });

  it("says not found, and refuses what isn't Instagram without a request", async () => {
    const { ig, fake } = client();
    await expect(ig.profile("@nobody_here_123")).rejects.toMatchObject({ kind: "not_found" });
    await expect(ig.profile("https://example.com/natgeo")).rejects.toMatchObject({ kind: "not_instagram" });
    expect(fake.calls).toHaveLength(1);
  });

  it("downloads a reel into the data folder, then deletes the video and keeps the notes, then everything", async () => {
    const { ig, cacheDir } = client();
    const entry = await ig.download("https://www.instagram.com/reel/Dg9JAcch-b6/");
    expect(entry).toMatchObject({ id: "Dg9JAcch-b6", hasVideo: true, bytes: 14 });
    expect(entry.reel.videoUrl).toBeNull();
    const dir = join(cacheDir, "reels", "Dg9JAcch-b6");
    expect(readFileSync(join(dir, "video.mp4"), "utf8")).toBe("FAKE-MP4-BYTES");
    expect(await ig.videoPath("Dg9JAcch-b6")).toBe(join(dir, "video.mp4"));

    await expect(ig.cacheDelete("Dg9JAcch-b6", true)).resolves.toEqual({ id: "Dg9JAcch-b6", deleted: "video" });
    expect(existsSync(join(dir, "video.mp4"))).toBe(false);
    expect(existsSync(join(dir, "reel.json"))).toBe(true);
    const listed = await ig.cacheList();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: "Dg9JAcch-b6", hasVideo: false });

    await ig.cacheDelete("Dg9JAcch-b6", false);
    expect(existsSync(dir)).toBe(false);
    expect(await ig.cacheList()).toEqual([]);
  });

  it("never deletes outside its folder", async () => {
    const { ig, cacheDir } = client();
    await ig.cacheDelete("../../etc", false);
    expect(existsSync(cacheDir)).toBe(true);
  });

  it("serves thumbnails only from Instagram's picture servers, from disk the second time", async () => {
    const { ig, fake } = client();
    const first = await ig.thumb("https://scontent.cdninstagram.com/fixture/natgeo-0.jpg");
    expect(first.bytes[0]).toBe(0xff);
    await ig.thumb("https://scontent.cdninstagram.com/fixture/natgeo-0.jpg");
    expect(fake.calls).toHaveLength(1);
    await expect(ig.thumb("https://evil.test/x.jpg")).rejects.toMatchObject({ kind: "not_found" });
  });

  it("uses the login only when asked, and only with the person's sessionid", async () => {
    const readLogin = vi.fn(async () => SECRET);
    const { ig, fake } = client(fakeInstagram(), { readLogin });
    await ig.reel("https://www.instagram.com/reel/Dg9JAcch-b6/");
    expect(readLogin).not.toHaveBeenCalled();
    expect(fake.calls.every((call) => !JSON.stringify(call.init.headers ?? {}).includes("SECRET"))).toBe(true);
    await expect(ig.reel("https://www.instagram.com/reel/Dg9JAcch-b6/", { useLogin: true })).rejects.toMatchObject({ kind: "not_found" });
    expect(readLogin).toHaveBeenCalledTimes(1);
    expect(fake.calls.at(-1)?.url).toBe("https://www.instagram.com/api/v1/media/4052434852665353978/info/");

    const none = client(fakeInstagram(), { readLogin: async () => null }).ig;
    await expect(none.reel("https://www.instagram.com/reel/Dg9JAcch-b6/", { useLogin: true })).rejects.toMatchObject({ kind: "login_unavailable" });
  });
});

describe("signed in, when Instagram's API says no (prompt 20: tried live, came out as 'page doesn't exist')", () => {
  it("a 404 from web_profile_info falls back to the profile page with the login, then the signed-in posts", async () => {
    const logs: string[] = [];
    const feed = { items: [SIGNED_IN_MEDIA], more_available: false };
    const fake = fakeInstagram({
      "/api/v1/users/web_profile_info/": () => new Response("", { status: 404 }),
      "/api/v1/feed/user/": () => new Response(JSON.stringify(feed), { status: 200 }),
    });
    const { ig } = client(fake, { readLogin: async () => SECRET, log: (line) => logs.push(line) });
    const profile = (await ig.profile("@natgeo", null, { useLogin: true })) as IgProfile;
    expect(profile.handle).toBe("natgeo");
    expect(profile.items[0]).toMatchObject({ code: "Dg9JAcch-b6", views: 2400000, likes: 115385 });
    expect(profile.signedIn).toBe(true);
    // The page was fetched with the login; the log names the call and its status, never the cookie.
    expect(fake.calls.some((call) => call.url === "https://www.instagram.com/natgeo/" && JSON.stringify(call.init.headers).includes("SECRET-SESSION"))).toBe(true);
    expect(logs).toContain("Signed in: the profile answered 404.");
    expect(logs.join("\n")).not.toContain("SECRET");
  });

  it("when the posts feed says no too, the page's own posts get their numbers read signed in", async () => {
    const fake = fakeInstagram({
      "/api/v1/users/web_profile_info/": () => new Response("", { status: 404 }),
      "/api/v1/feed/user/": () => new Response("", { status: 404 }),
      "/api/v1/media/": () => new Response(JSON.stringify({ items: [SIGNED_IN_MEDIA] }), { status: 200 }),
    });
    const { ig } = client(fake, { readLogin: async () => SECRET });
    const profile = (await ig.profile("@natgeo", null, { useLogin: true })) as IgProfile;
    expect(profile.items).toHaveLength(12);
    expect(profile.items.filter((item) => item.views === 2400000).length).toBeGreaterThan(0);
    expect(profile.signedIn).toBe(true);
  });

  it("an API refusal is never 'this page doesn't exist'", async () => {
    const fake = fakeInstagram({ "/api/v1/": () => new Response("", { status: 404 }) });
    const { ig } = client(fake, { readLogin: async () => SECRET });
    await expect(ig.reel("https://www.instagram.com/reel/Dg9JAcch-b6/", { useLogin: true })).rejects.toMatchObject({ kind: "signed_in_refused" });
  });
});

describe("cookies never leak", () => {
  it("keeps the person's cookies out of logs, answers, errors and the data folder", async () => {
    const logs: string[] = [];
    const spies = (["log", "error", "warn", "info", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args) => void logs.push(args.join(" "))));
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => (logs.push(String(chunk)), true));
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => (logs.push(String(chunk)), true));
    try {
      const fake = fakeInstagram({
        "/api/v1/media/": () => new Response(JSON.stringify({ items: [SIGNED_IN_MEDIA] }), { status: 200 }),
        "/api/v1/users/web_profile_info/": () => new Response("", { status: 403 }),
      });
      const { ig, cacheDir } = client(fake, { readLogin: async () => SECRET, log: (line) => logs.push(line) });
      const answers: unknown[] = [];
      const capture = async (run: () => Promise<unknown>) => {
        try {
          answers.push(await run());
        } catch (error) {
          answers.push(errorBody(error), String(error), (error as Error).stack);
        }
      };
      await capture(() => ig.reel("https://www.instagram.com/reel/Dg9JAcch-b6/", { useLogin: true }));
      await capture(() => ig.profile("@natgeo", null, { useLogin: true }));
      await capture(() => ig.download("https://www.instagram.com/reel/Dg9JAcch-b6/", { useLogin: true }));
      await capture(() => ig.profile("@natgeo"));
      const files = existsSync(join(cacheDir, "reels")) ? readFileSync(join(cacheDir, "reels", "Dg9JAcch-b6", "reel.json"), "utf8") : "";
      const everything = JSON.stringify(answers) + logs.join("\n") + files;
      expect(everything).not.toContain("SECRET");
      expect(everything).not.toContain("VISITOR-");
      // The signed-in request did carry it, to Instagram only.
      expect(fake.calls.some((call) => call.url.startsWith("https://www.instagram.com/") && JSON.stringify(call.init.headers).includes("SECRET-SESSION"))).toBe(true);
      expect(fake.calls.filter((call) => !call.url.startsWith("https://www.instagram.com/")).every((call) => !JSON.stringify(call.init.headers ?? {}).includes("SECRET"))).toBe(true);
    } finally {
      for (const spy of spies) spy.mockRestore();
      stdout.mockRestore();
      stderr.mockRestore();
    }
  });

  it("the bridge route answers with a kind and plain words, never a cookie", async () => {
    const { ig } = client(fakeInstagram({ "/api/v1/": () => new Response("", { status: 403 }) }), { readLogin: async () => SECRET });
    const server: Server = createServer((req, res) => void handleInstagram(req, res, { client: ig }));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    try {
      const answer = await fetch(`http://127.0.0.1:${port}/ig/reel`, { method: "POST", body: JSON.stringify({ input: "https://www.instagram.com/reel/Dg9JAcch-b6/", useLogin: true }), headers: { cookie: SECRET } });
      const text = await answer.text();
      expect(answer.status).toBe(401);
      expect(JSON.parse(text)).toEqual({ error: { kind: "login_unavailable", message: expect.stringContaining("Chrome") } });
      expect(text + JSON.stringify([...answer.headers])).not.toContain("SECRET");

      const profile = await fetch(`http://127.0.0.1:${port}/ig/profile`, { method: "POST", body: JSON.stringify({ input: "@natgeo" }) });
      expect(profile.status).toBe(200);
      const body = (await profile.json()) as IgProfile;
      expect(body.items).toHaveLength(12);
      expect(JSON.stringify(body)).not.toContain("VISITOR-");
    } finally {
      await new Promise((done) => server.close(done));
    }
  });
});

describe("Chrome cookie decryption (synthetic values only)", () => {
  it("decrypts a v10 value, with and without the host hash", () => {
    const key = chromeKey("not-a-real-password");
    const encrypt = (plain: Buffer) => {
      const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
      return Buffer.concat([Buffer.from("v10"), cipher.update(plain), cipher.final()]);
    };
    expect(decryptChromeValue(encrypt(Buffer.from("abc")), key, 20)).toBe("abc");
    expect(decryptChromeValue(encrypt(Buffer.concat([Buffer.alloc(32, 7), Buffer.from("abc")])), key, 24)).toBe("abc");
    expect(decryptChromeValue(Buffer.from("v11xxxx"), key, 24)).toBeNull();
  });
});

describe("yt-dlp", () => {
  it("throws a download away when its checksum doesn't match", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cobble-ytdlp-"));
    dirs.push(dir);
    const tool = new Ytdlp(dir, { platform: "darwin", arch: "arm64", fetch: (async () => new Response("not yt-dlp")) as unknown as typeof fetch });
    expect((await tool.status()).mb).toBe(36);
    await expect(tool.install()).rejects.toThrow(/checksum/);
    expect((await tool.status()).installed).toBe(false);
  });
});
