import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Buddy, type BuddyOptions } from "./buddy";
import { BUDDY_EVERY_MS, compareWithUsual, type BuddyReel } from "./buddy-types";
import { IgClient, parseReelPage } from "./ig-client";

/** A small Instagram: any @name has the reels given; every page has likes, comments and a few comments' words. */
interface Post { code: string; at: number; likes?: number; comments?: number; pinned?: boolean }
const T0 = new Date(2026, 11, 20, 9).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const script = (value: unknown) => `<html><script type="application/json">${JSON.stringify(value)}</script></html>`;
const profilePage = (name: string, posts: Post[]) => script({ data: { xig_user_by_username: { username: name, full_name: `${name} full`, id: "1", polaris_ordered_timeline_connection: { edges: posts.map((post) => ({ node: { code: post.code, product_type: "clips", taken_at: Math.round(post.at / 1000), caption: { text: `caption ${post.code}` } } })), page_info: { has_next_page: false } } } } });
const reelPage = (name: string, post: Post) => script({ data: { xig_polaris_media: { if_not_gated_logged_out: { code: post.code, product_type: "clips", user: { username: name }, like_count: post.likes ?? 1000, comment_count: post.comments ?? 10, taken_at: Math.round(post.at / 1000), caption: { text: `caption ${post.code}` }, video_versions: [{ url: "https://x.fbcdn.net/v.mp4" }] }, comments_connection: { edges: [{ node: { pk: "c1", text: "@someone how did you get your first users?", user: { username: "fan" } } }, { node: { pk: "c2", text: "love it", user: { username: "fan2" } } }, { node: { pk: "c3", text: "want more?", user: { username: name } } }] } } } });

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(people: Record<string, Post[]>, extra: Partial<BuddyOptions> & { dir?: string; answer?: (url: string) => Response | undefined } = {}) {
  const dir = extra.dir ?? mkdtempSync(join(tmpdir(), "cobble-buddy-test-"));
  if (!extra.dir) dirs.push(dir);
  const clock = { at: T0 };
  const calls: string[] = [];
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    expect(JSON.stringify(init?.headers ?? {})).not.toContain("sessionid");
    const own = extra.answer?.(url);
    if (own) return own;
    const name = /instagram\.com\/([\w.]+)\/$/.exec(url)?.[1];
    if (name && people[name]) return new Response(profilePage(name, people[name]));
    const code = /\/p\/([^/]+)\//.exec(url)?.[1];
    for (const [who, posts] of Object.entries(people)) { const post = posts.find((one) => one.code === code); if (post) return new Response(reelPage(who, post)); }
    if (url.includes("fbcdn")) return new Response(Buffer.from("MP4"));
    return new Response("Sorry, this page isn't available.", { status: 404 });
  }) as unknown as typeof fetch;
  const sleep = async (ms: number) => { clock.at += ms; };
  const client = new IgClient({ cacheDir: join(dir, "ig"), fetch: fetcher, now: () => clock.at, sleep });
  const buddy = new Buddy({ dir, client, now: () => clock.at, sleep, ...extra });
  return { buddy, clock, calls, dir, client };
}
const reels = (prefix: string, count: number, newest = T0 - HOUR): Post[] => Array.from({ length: count }, (_, i) => ({ code: `${prefix}reel${String(i).padStart(2, "0")}`, at: newest - i * 10 * DAY }));

describe("the buddy's research", () => {
  it("saves a creator without a request, finds what is new, reads its numbers and the questions under it", async () => {
    const people = { maker: reels("m", 3) };
    const { buddy, calls, clock } = setup(people);
    expect(await buddy.addCreator("https://www.instagram.com/Maker/?igsh=1")).toMatchObject({ creator: { handle: "maker" } });
    expect(await buddy.addCreator("not a link at all")).toMatchObject({ error: expect.stringContaining("isn't an Instagram profile") });
    expect(calls).toEqual([]);
    const run = await buddy.run("asked");
    // The first look: only the last two weeks' reels are news (0 and 10 days old, not 20).
    expect(run.found).toEqual(["mreel00", "mreel01"]);
    expect(run).toMatchObject({ checked: ["maker"], requests: calls.length });
    let { reels: known, creators, day } = await buddy.status();
    expect(creators[0]).toMatchObject({ name: "maker full" });
    expect(day).toMatchObject({ profileChecks: 1, reelStudies: 3, requests: calls.length });
    // Questions only, without who asked, and never the creator's own.
    expect(known.find((reel) => reel.code === "mreel00")).toMatchObject({ opened: true, downloaded: true, likes: 1000, questions: [{ id: "c1", text: "how did you get your first users?" }], commentsRead: 3 });
    expect(known.find((reel) => reel.code === "mreel02")).toMatchObject({ fresh: false, opened: true, downloaded: false });
    // Next day: one new reel, found once.
    people.maker.unshift({ code: "mnew0001", at: T0 + 20 * HOUR, likes: 9000 });
    clock.at = T0 + 24 * HOUR;
    expect((await buddy.run("asked")).found).toEqual(["mnew0001"]);
    expect((await buddy.run("asked")).found).toEqual([]);
    ({ reels: known } = await buddy.status());
    expect(known).toHaveLength(4);
  });

  it("keeps to 10 profile checks and 5 reel studies a day, across restarts, and starts again the next day", async () => {
    const people = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`person${i}`, reels(`p${i}`, 12)]));
    const first = setup(people);
    for (const name of Object.keys(people)) await first.buddy.addCreator(`@${name}`);
    expect(await first.buddy.addCreator("@onetoomany")).toMatchObject({ error: expect.stringContaining("10 creators") });
    const run = await first.buddy.run("asked");
    expect(run.checked).toHaveLength(10);
    expect(run.note).toContain("limit");
    const profileCalls = () => first.calls.filter((url) => /instagram\.com\/person\d\/$/.test(url)).length;
    const reelCalls = (calls: string[]) => calls.filter((url) => url.includes("/p/")).length;
    expect(reelCalls(first.calls)).toBe(5);
    await first.buddy.run("asked");
    expect(profileCalls()).toBe(10);
    expect(reelCalls(first.calls)).toBe(5);
    // A new bridge the same day has the same count.
    const again = setup(people, { dir: first.dir });
    await again.buddy.run("start");
    expect(again.calls).toEqual([]);
    again.clock.at = T0 + 24 * HOUR;
    await again.buddy.run("start");
    expect(again.calls.length).toBeGreaterThan(10);
    expect(reelCalls(again.calls)).toBe(5);
  });

  it.each([
    ["a login wall", () => new Response(null, { status: 302, headers: { location: "https://www.instagram.com/accounts/login/" } }), "login_needed", /asked for a login/],
    ["a rate limit", () => new Response("", { status: 429 }), "rate_limited", /slow down/],
    ["please wait", () => new Response("Please wait a few minutes before you try again."), "rate_limited", /slow down/],
    ["a page it can't read", () => new Response(script({ xig_user_changed: 1 })), "tool_out_of_date", /looked different/],
  ])("stops for the day at the first sign: %s", async (_name, answer, kind, words) => {
    const { buddy, calls, clock, dir } = setup({ maker: reels("m", 3), other: reels("o", 3) }, { answer: (url) => (url.includes("instagram.com/maker/") ? answer() : undefined) });
    await buddy.addCreator("@maker");
    await buddy.addCreator("@other");
    const run = await buddy.run("start");
    expect(run.note).toMatch(words);
    // The first block ends it: the second creator is not tried.
    expect(calls).toHaveLength(1);
    expect((await buddy.status()).day.stopped).toMatchObject({ kind });
    expect((await buddy.status()).nextAt).toBeUndefined();
    // Not by hand, not by the clock, not by a new bridge.
    await buddy.run("asked");
    clock.at += 7 * HOUR;
    expect(await buddy.due()).toBeNull();
    const again = setup({ maker: [], other: [] }, { dir });
    await again.buddy.run("asked");
    expect(calls).toHaveLength(1);
    expect(again.calls).toHaveLength(0);
    // Tomorrow is another day.
    clock.at = T0 + 26 * HOUR;
    expect(await buddy.due()).toBe("schedule");
  });

  it("one creator doesn't use up the day's reels while another saved one has some to open", async () => {
    const { buddy } = setup({ alpha: reels("a", 12), beta: reels("b", 4) });
    await buddy.addCreator("@alpha");
    await buddy.addCreator("@beta");
    await buddy.run("asked");
    const opened = (await buddy.status()).reels.filter((reel) => reel.opened).map((reel) => reel.handle);
    expect(opened).toHaveLength(5);
    expect(opened.filter((handle) => handle === "alpha").length).toBeLessThanOrEqual(3);
    expect(opened.filter((handle) => handle === "beta").length).toBeGreaterThanOrEqual(2);
  });

  it("alone, a creator may have the whole day; and with only old reels left, the other still gets its turn", async () => {
    const alone = setup({ alpha: reels("a", 12) });
    await alone.buddy.addCreator("@alpha");
    await alone.buddy.run("asked");
    expect((await alone.buddy.status()).reels.filter((reel) => reel.opened)).toHaveLength(5);
    // Five new ones from alpha, only old ones from beta: alpha stops at three.
    const both = setup({ alpha: reels("a", 12, T0 - HOUR).map((post, i) => ({ ...post, at: T0 - HOUR - i * HOUR })), beta: reels("b", 6, T0 - 40 * DAY) });
    await both.buddy.addCreator("@alpha");
    await both.buddy.addCreator("@beta");
    await both.buddy.run("asked");
    const opened = (await both.buddy.status()).reels.filter((reel) => reel.opened).map((reel) => reel.handle);
    expect(opened.filter((handle) => handle === "beta")).toHaveLength(2);
  });

  it("their own account: one at a time, read for its numbers, its videos never downloaded", async () => {
    const { buddy, calls } = setup({ sam: reels("s", 3), other: reels("o", 1) });
    await buddy.addCreator("@sam");
    await buddy.addCreator("@other");
    expect(await buddy.markOwn("@Sam", true)).toBe(true);
    expect(await buddy.markOwn("nobody", true)).toBe(false);
    await buddy.run("asked");
    const mine = (await buddy.status()).reels.filter((reel) => reel.handle === "sam" && reel.opened);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((reel) => !reel.downloaded && reel.likes === 1000)).toBe(true);
    expect(calls.filter((url) => url.includes("fbcdn"))).toHaveLength(1);
    await buddy.markOwn("other", true);
    expect((await buddy.status()).creators.map((creator) => creator.own)).toEqual([false, true]);
  });

  it("a private or renamed creator is noted and the others go on; no connection ends the check, not the day", async () => {
    const { buddy } = setup({ other: reels("o", 1) });
    await buddy.addCreator("@gone");
    await buddy.addCreator("@other");
    expect((await buddy.run("asked")).checked).toEqual(["other"]);
    expect((await buddy.status()).creators.find((creator) => creator.handle === "gone")?.problem).toBeTruthy();
    const offline = setup({}, { answer: () => { throw new Error("offline"); } });
    await offline.buddy.addCreator("@maker");
    expect((await offline.buddy.run("start")).note).toMatch(/couldn't reach/);
    expect((await offline.buddy.status()).day.stopped).toBeUndefined();
  });

  it("runs when the bridge starts, then every six hours while an editor is open, and never during an agent run", async () => {
    let busy = false;
    let open = true;
    const { buddy, clock, calls } = setup({ maker: reels("m", 1) }, { busy: () => busy, open: () => open });
    // Nothing saved: nothing to do.
    expect(await buddy.tick()).toBeNull();
    await buddy.addCreator("@maker");
    // An agent run is going: it waits, then runs as soon as that ends.
    busy = true;
    expect(await buddy.tick()).toBeNull();
    expect((await buddy.status()).waiting).toBe(true);
    expect(calls).toEqual([]);
    busy = false;
    expect(await buddy.tick()).toMatchObject({ why: "start", checked: ["maker"] });
    clock.at += BUDDY_EVERY_MS - 60_000;
    expect(await buddy.tick()).toBeNull();
    clock.at += 61_000;
    open = false;
    expect(await buddy.tick()).toBeNull();
    open = true;
    expect(await buddy.tick()).toMatchObject({ why: "schedule" });
  });

  it("an agent run that starts in the middle makes it wait, and it carries on after without checking anyone twice", async () => {
    let busy = false;
    const { buddy, calls } = setup({ one: reels("a", 1), two: reels("b", 1) }, { busy: () => busy, answer: (url) => { if (url.includes("instagram.com/one/")) busy = true; return undefined; } });
    await buddy.addCreator("@one");
    await buddy.addCreator("@two");
    expect((await buddy.tick())?.note).toMatch(/let Cobble work/);
    expect(calls).toHaveLength(1);
    expect(await buddy.tick()).toBeNull();
    busy = false;
    expect((await buddy.tick())?.checked).toEqual(["two"]);
    expect(calls.filter((url) => url.endsWith("instagram.com/one/"))).toHaveLength(1);
    expect((await buddy.status()).reels.every((reel) => reel.opened)).toBe(true);
  });

  it("everything it keeps can be deleted; forgetting does not reset the day's count", async () => {
    const { buddy, dir, client } = setup({ maker: reels("m", 1), other: reels("o", 1) });
    await buddy.addCreator("@maker");
    await buddy.addCreator("@other");
    await buddy.run("asked");
    expect(await client.videoPath("mreel00")).toBeTruthy();
    await buddy.markUsed(["oreel00"]);
    expect(await client.videoPath("oreel00")).toBeNull();
    expect(await buddy.removeCreator("@Maker")).toBe(true);
    expect(await client.videoPath("mreel00")).toBeNull();
    expect(existsSync(join(dir, "ig", "reels", "mreel00"))).toBe(false);
    expect((await buddy.status()).reels.map((reel) => reel.handle)).toEqual(["other"]);
    await buddy.forget();
    const kept = readFileSync(join(dir, "buddy.json"), "utf8");
    expect(kept).not.toMatch(/maker|other|caption|first users/);
    expect(existsSync(join(dir, "ig", "reels", "oreel00"))).toBe(false);
    expect((await buddy.status()).day).toMatchObject({ profileChecks: 2, reelStudies: 2 });
  });
});

describe("why this one did better", () => {
  const reel = (code: string, likes: number | null, comments = 10, i = 0): BuddyReel => ({ code, handle: "maker", url: "", postedAt: 1000 - i, fresh: false, foundAt: 0, opened: true, likes, comments, views: null, caption: "", questions: [], commentsRead: 0 });
  it("compares with the creator's last 12 others and names only a measured reason", () => {
    const others = Array.from({ length: 14 }, (_, i) => reel(`o${i}`, i < 12 ? 1000 : 99_999, 10, i + 1));
    expect(compareWithUsual(reel("x", 4000, 200), [...others, reel("x", 4000, 200)])).toEqual({ metric: "likes", times: 4, average: 1000, count: 12, reason: { what: "comments", value: 50, usual: 10 } });
    expect(compareWithUsual(reel("x", 4000, 44), others)?.reason).toBeNull();
  });
  it("says nothing with fewer than six others", () => {
    expect(compareWithUsual(reel("x", 4000), Array.from({ length: 5 }, (_, i) => reel(`o${i}`, 1000)))).toBeNull();
    expect(compareWithUsual(reel("x", null), Array.from({ length: 9 }, (_, i) => reel(`o${i}`, 1000)))).toBeNull();
  });
});

it("a page without comments gives no questions", () => {
  expect(parseReelPage(readFileSync(new URL("./fixtures/instagram/reel-Dg9JAcch-b6.html", import.meta.url), "utf8"), "Dg9JAcch-b6")).toMatchObject({ questions: [], commentsRead: 0 });
});
