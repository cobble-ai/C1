import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, EDITOR, mailCatcher, startServer, style, testConfig, type Catcher } from "./harness";
import type { SyncServer } from "../src/server";
import { HISTORY_MS } from "../src/store";

let mail: Catcher;
const running: SyncServer[] = [];

beforeAll(async () => {
  mail = await mailCatcher();
});
afterAll(async () => {
  await mail.close();
});
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(running.splice(0).map((s) => s.close()));
});

async function boot(extra: Record<string, string> = {}, now?: () => number) {
  const { sync, base } = await startServer(testConfig({ SMTP_URL: mail.url, ...extra }), now);
  running.push(sync);
  return { sync, base };
}

describe("sign-in methods", () => {
  it("reports only the methods whose variables are set", async () => {
    const none = await startServer(testConfig());
    running.push(none.sync);
    expect((await new Client(none.base).request("GET", "/v1/methods")).data).toEqual({ emailCode: false, google: false, github: false });

    const { base } = await boot({ GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" });
    expect((await new Client(base).request("GET", "/v1/methods")).data).toEqual({ emailCode: true, google: false, github: true });
  });

  it("refuses an email code when email is not set up", async () => {
    const none = await startServer(testConfig());
    running.push(none.sync);
    const res = await new Client(none.base).request("POST", "/api/auth/email-otp/send-verification-otp", { email: "a@x.test", type: "sign-in" });
    expect(res.status).toBe(404);
  });

  it("keeps routes Cobble does not use closed (no passwords)", async () => {
    const { base } = await boot();
    const res = await new Client(base).request("POST", "/api/auth/sign-up/email", { email: "a@x.test", password: "password123", name: "a" });
    expect(res.status).toBe(404);
  });
});

describe("email codes", () => {
  it("signs in with a code and sets an httpOnly, SameSite=Lax cookie (not Secure on localhost)", async () => {
    const { base } = await boot();
    const client = new Client(base);
    await client.request("POST", "/api/auth/email-otp/send-verification-otp", { email: "ann@x.test", type: "sign-in" });
    const otp = await mail.codeFor("ann@x.test");
    const res = await fetch(`${base}/api/auth/sign-in/email-otp`, {
      method: "POST",
      headers: { origin: EDITOR, "x-cobble-sync": "1", "content-type": "application/json" },
      body: JSON.stringify({ email: "ann@x.test", otp }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith("cobble.session_token="))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i);
  });

  it("marks the cookie Secure when the server is not on localhost", async () => {
    const { base } = await boot({ COBBLE_SYNC_PUBLIC_URL: "https://sync.example.test" });
    const client = new Client(base);
    await client.request("POST", "/api/auth/email-otp/send-verification-otp", { email: "sec@x.test", type: "sign-in" });
    const otp = await mail.codeFor("sec@x.test");
    const res = await fetch(`${base}/api/auth/sign-in/email-otp`, {
      method: "POST",
      headers: { origin: EDITOR, "x-cobble-sync": "1", "content-type": "application/json" },
      body: JSON.stringify({ email: "sec@x.test", otp }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().find((c) => c.includes("cobble.session_token="))!;
    expect(cookie).toMatch(/^__Secure-cobble\.session_token=/);
    expect(cookie).toMatch(/; Secure/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it("a code works once", async () => {
    const { base } = await boot();
    const first = new Client(base);
    await first.request("POST", "/api/auth/email-otp/send-verification-otp", { email: "once@x.test", type: "sign-in" });
    const otp = await mail.codeFor("once@x.test");
    expect((await first.request("POST", "/api/auth/sign-in/email-otp", { email: "once@x.test", otp })).status).toBe(200);
    const again = await new Client(base).request("POST", "/api/auth/sign-in/email-otp", { email: "once@x.test", otp });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it("a code expires after 10 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T10:00:00Z"));
    const { base } = await boot();
    const client = new Client(base);
    await client.request("POST", "/api/auth/email-otp/send-verification-otp", { email: "late@x.test", type: "sign-in" });
    const otp = await mail.codeFor("late@x.test");
    vi.setSystemTime(new Date("2026-12-18T10:10:01Z"));
    const res = await client.request("POST", "/api/auth/sign-in/email-otp", { email: "late@x.test", otp });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.data)).toMatch(/expired/i);
  });

  it("a code allows 5 tries, then even the right code is refused", async () => {
    const { base } = await boot();
    const client = new Client(base);
    await client.request("POST", "/api/auth/email-otp/send-verification-otp", { email: "guess@x.test", type: "sign-in" });
    const otp = await mail.codeFor("guess@x.test");
    const wrong = otp === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i += 1) {
      expect((await client.request("POST", "/api/auth/sign-in/email-otp", { email: "guess@x.test", otp: wrong })).status).toBeGreaterThanOrEqual(400);
    }
    const res = await client.request("POST", "/api/auth/sign-in/email-otp", { email: "guess@x.test", otp });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.data)).toMatch(/TOO_MANY_ATTEMPTS|too many/i);
  });
});

describe("rate limits", () => {
  it("limits asking for codes", async () => {
    const { base } = await boot({ RATE_LIMIT_SIGN_IN_MAX: "3" });
    const client = new Client(base);
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await client.request("POST", "/api/auth/email-otp/send-verification-otp", { email: `r${i}@x.test`, type: "sign-in" })).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("limits starting OAuth sign-in", async () => {
    const { base } = await boot({ RATE_LIMIT_SIGN_IN_MAX: "2", GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" });
    const client = new Client(base);
    const statuses = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await client.request("POST", "/api/auth/sign-in/social", { provider: "github", callbackURL: EDITOR })).status);
    expect(statuses).toEqual([200, 200, 429]);
  });

  it("limits entering codes, per email even from new addresses", async () => {
    const { base } = await boot({ RATE_LIMIT_CODE_MAX: "3" });
    const client = new Client(base);
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await client.request("POST", "/api/auth/sign-in/email-otp", { email: "code@x.test", otp: "123456" })).status);
    expect(statuses.slice(0, 3).every((s) => s !== 429)).toBe(true);
    expect(statuses[3]).toBe(429);
  });

  it("limits the API", async () => {
    const { base } = await boot({ RATE_LIMIT_API_MAX: "5" });
    const client = new Client(base);
    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await client.request("GET", "/v1/methods")).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

describe("CSRF and CORS", () => {
  it("refuses a change with no Origin, a foreign Origin, or no sync header", async () => {
    const { base } = await boot();
    const owner = new Client(base);
    await owner.signIn(mail, "csrf@x.test");
    const push = { records: [style("s1", "Mine", 1000)] };

    const noOrigin = new Client(base, "");
    noOrigin.cookies = owner.cookies;
    expect((await noOrigin.request("POST", "/v1/records", push)).status).toBe(403);

    const evil = new Client(base, "https://evil.test");
    evil.cookies = owner.cookies;
    expect((await evil.request("POST", "/v1/records", push)).status).toBe(403);
    expect((await evil.request("POST", "/api/auth/sign-out", {})).status).toBe(403);

    const noHeader = new Client(base, EDITOR, false);
    noHeader.cookies = owner.cookies;
    expect((await noHeader.request("POST", "/v1/records", push)).status).toBe(403);
    expect((await noHeader.request("GET", "/v1/records")).status).toBe(403);
    expect((await noHeader.request("DELETE", "/v1/account")).status).toBe(403);
    expect((await noHeader.request("POST", "/api/auth/sign-out", {})).status).toBe(403);

    // Nothing above went through.
    expect((await owner.request("GET", "/v1/records")).data.records).toEqual([]);
    expect((await owner.request("GET", "/v1/me")).status).toBe(200);
  });

  it("answers CORS only for the configured editor origins, with credentials", async () => {
    const { base } = await boot();
    const ok = await fetch(`${base}/v1/records`, { method: "OPTIONS", headers: { origin: EDITOR, "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-cobble-sync" } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(EDITOR);
    expect(ok.headers.get("access-control-allow-credentials")).toBe("true");
    expect(ok.headers.get("access-control-allow-headers")).toMatch(/x-cobble-sync/);

    const bad = await fetch(`${base}/v1/records`, { method: "OPTIONS", headers: { origin: "https://evil.test", "access-control-request-method": "POST" } });
    expect(bad.status).toBe(403);
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();

    const read = await fetch(`${base}/v1/methods`, { headers: { origin: "https://evil.test" } });
    expect(read.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("records", () => {
  it("needs a session", async () => {
    const { base } = await boot();
    expect((await new Client(base).request("GET", "/v1/records")).status).toBe(401);
    expect((await new Client(base).request("POST", "/v1/records", { records: [] })).status).toBe(401);
  });

  it("user A never reads or writes user B's data", async () => {
    const { base } = await boot();
    const a = new Client(base);
    const b = new Client(base);
    const userA = await a.signIn(mail, "a@x.test");
    const userB = await b.signIn(mail, "b@x.test");
    expect(userA.user.id).not.toBe(userB.user.id);

    expect((await a.request("POST", "/v1/records", { records: [style("shared-id", "A's style", 1000)] })).data.results[0].status).toBe("applied");
    // B sees nothing of A's.
    expect((await b.request("GET", "/v1/records")).data.records).toEqual([]);
    // B writing the same id makes B's own record; A's is untouched, even with a newer time.
    expect((await b.request("POST", "/v1/records", { records: [style("shared-id", "B's style", 5000)] })).data.results[0].status).toBe("applied");
    expect((await b.request("POST", "/v1/records", { records: [{ kind: "style", id: "shared-id", updatedAt: 9000, deleted: true }] })).data.results[0].status).toBe("applied");
    const mine = (await a.request("GET", "/v1/records")).data.records;
    expect(mine).toHaveLength(1);
    expect(mine[0].data.name).toBe("A's style");
    expect(mine[0].deleted).toBeUndefined();
    // There is no way to name another user: query parameters are ignored.
    expect((await b.request("GET", `/v1/records?user=${userA.user.id}&userId=${userA.user.id}`)).data.records.every((r: any) => r.data === null || r.data.name !== "A's style")).toBe(true);
    // Export is B's only.
    const exported = (await b.request("GET", "/v1/export")).data;
    expect(JSON.stringify(exported)).not.toContain("A's style");
    expect(exported.user.email).toBe("b@x.test");
  });

  it("last write wins by updatedAt, and the replaced version is kept", async () => {
    const { base, sync } = await boot();
    const client = new Client(base);
    const { user } = await client.signIn(mail, "lww@x.test");
    expect((await client.request("POST", "/v1/records", { records: [style("s1", "First", 1000)] })).data.results[0].status).toBe("applied");
    expect((await client.request("POST", "/v1/records", { records: [style("s1", "Second", 2000)] })).data.results[0].status).toBe("applied");
    const stale = (await client.request("POST", "/v1/records", { records: [style("s1", "Older", 1500)] })).data.results[0];
    expect(stale.status).toBe("stale");
    expect(stale.record.data.name).toBe("Second");
    const history = await sync.store.history(user.id, "style", "s1");
    expect(history.map((h) => h.data?.name)).toEqual(["First"]);
  });

  it("pull returns only what changed since a cursor", async () => {
    const { base } = await boot();
    const client = new Client(base);
    await client.signIn(mail, "pull@x.test");
    await client.request("POST", "/v1/records", { records: [style("s1", "One", 1000), style("s2", "Two", 1000)] });
    const all = (await client.request("GET", "/v1/records")).data;
    expect(all.records).toHaveLength(2);
    await client.request("POST", "/v1/records", { records: [style("s1", "One again", 3000)] });
    const since = (await client.request("GET", `/v1/records?since=${all.cursor}`)).data;
    expect(since.records.map((r: any) => r.data.name)).toEqual(["One again"]);
  });

  it("refuses other kinds, unknown fields, files and oversized data", async () => {
    const { base } = await boot();
    const client = new Client(base);
    await client.signIn(mail, "refuse@x.test");
    const big = style("big", "x".repeat(10), 1000);
    (big.data as any).sources = Array.from({ length: 20 }, () => "y".repeat(3000));
    const records = [
      { kind: "project", id: "p1", updatedAt: 1, data: { id: "p1" } },
      { ...style("s1", "x", 1), data: { ...style("s1", "x", 1).data, password: "hunter2" } },
      { kind: "inspiration", id: "i1", updatedAt: 1, data: { id: "i1", kind: "video", name: "clip.mp4", video: "AAAA" } },
      { kind: "inspiration", id: "i2", updatedAt: 1, data: { id: "i2", kind: "video", name: "data:video/mp4;base64,AAAA" } },
      { kind: "inspiration", id: "i3", updatedAt: 1, data: { id: "i3", kind: "link", name: "x", url: "javascript:alert(1)" } },
      big,
      { kind: "style", id: "../etc", updatedAt: 1, data: { id: "../etc" } },
    ];
    const results = (await client.request("POST", "/v1/records", { records })).data.results;
    expect(results.map((r: any) => r.status)).toEqual(Array(records.length).fill("refused"));
    expect((await client.request("GET", "/v1/records")).data.records).toEqual([]);

    const tooMany = Array.from({ length: 101 }, (_, i) => style(`s${i}`, "x", 1));
    expect((await client.request("POST", "/v1/records", { records: tooMany })).status).toBe(413);
    const huge = { records: [style("h", "z".repeat(1_100_000), 1)] };
    expect((await client.request("POST", "/v1/records", huge)).status).toBe(413);
  });

  it("keeps an inspiration card and its link", async () => {
    const { base } = await boot();
    const client = new Client(base);
    await client.signIn(mail, "card@x.test");
    const card = { kind: "inspiration", id: "insp-1", updatedAt: 10, data: { id: "insp-1", kind: "link", name: "A reel", url: "https://example.com/reel", note: "", addedAt: 1, status: "ready", notes: [], edited: [] } };
    expect((await client.request("POST", "/v1/records", { records: [card] })).data.results[0].status).toBe("applied");
  });
});

describe("history purge", () => {
  it("drops replaced versions after 30 days and keeps younger ones", async () => {
    let clock = Date.parse("2026-01-01T00:00:00Z");
    const { base, sync } = await boot({}, () => clock);
    const client = new Client(base);
    const { user } = await client.signIn(mail, "purge@x.test");
    await client.request("POST", "/v1/records", { records: [style("old", "v1", 1000), style("young", "v1", 1000)] });
    await client.request("POST", "/v1/records", { records: [style("old", "v2", 2000)] }); // replaced at day 0
    clock += 2 * 24 * 60 * 60 * 1000;
    await client.request("POST", "/v1/records", { records: [style("young", "v2", 2000)] }); // replaced at day 2
    expect(await sync.store.history(user.id, "style", "old")).toHaveLength(1);

    const day31 = Date.parse("2026-01-01T00:00:00Z") + HISTORY_MS + 60_000;
    expect(await sync.purge(day31)).toBe(1);
    expect(await sync.store.history(user.id, "style", "old")).toHaveLength(0);
    expect(await sync.store.history(user.id, "style", "young")).toHaveLength(1);
    // The current records are never purged.
    expect((await client.request("GET", "/v1/records")).data.records).toHaveLength(2);
  });
});

describe("account", () => {
  it("exports everything of theirs as JSON, with no tokens", async () => {
    const { base } = await boot();
    const client = new Client(base);
    await client.signIn(mail, "export@x.test");
    await client.request("POST", "/v1/records", { records: [style("s1", "v1", 1000)] });
    await client.request("POST", "/v1/records", { records: [style("s1", "v2", 2000)] });
    const res = await client.request("GET", "/v1/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/attachment/);
    expect(res.data.user.email).toBe("export@x.test");
    expect(res.data.records.map((r: any) => r.data.name)).toEqual(["v2"]);
    expect(res.data.history.map((r: any) => r.data.name)).toEqual(["v1"]);
    expect(JSON.stringify(res.data)).not.toMatch(/token|secret|password/i);
  });

  it("deleting the account removes all data and every session", async () => {
    const { base, sync } = await boot();
    const laptop = new Client(base);
    const phone = new Client(base);
    const { user } = await laptop.signIn(mail, "gone@x.test");
    await phone.signIn(mail, "gone@x.test");
    await laptop.request("POST", "/v1/records", { records: [style("s1", "v1", 1000)] });
    await laptop.request("POST", "/v1/records", { records: [style("s1", "v2", 2000)] });

    const res = await laptop.request("DELETE", "/v1/account");
    expect(res.status).toBe(200);
    expect(laptop.cookies.size).toBe(0);
    expect((await phone.request("GET", "/v1/me")).status).toBe(401);

    for (const [table, column] of [["sync_record", "user_id"], ["sync_history", "user_id"], ["session", "userId"], ["account", "userId"]]) {
      const rows = await sync.db.all(`SELECT * FROM "${table}" WHERE "${column}" = ?`, [user.id]);
      expect(rows, table).toHaveLength(0);
    }
    expect(await sync.db.all(`SELECT * FROM "user" WHERE "id" = ?`, [user.id])).toHaveLength(0);

    // Signing in again starts a new, empty account.
    const again = new Client(base);
    const fresh = await again.signIn(mail, "gone@x.test");
    expect(fresh.user.id).not.toBe(user.id);
    expect((await again.request("GET", "/v1/records")).data.records).toEqual([]);
  });

  it("sign out ends the session", async () => {
    const { base } = await boot();
    const client = new Client(base);
    await client.signIn(mail, "out@x.test");
    const token = [...client.cookies.values()][0];
    expect((await client.request("POST", "/api/auth/sign-out", {})).status).toBe(200);
    const replay = new Client(base);
    replay.cookies.set("cobble.session_token", token);
    expect((await replay.request("GET", "/v1/me")).status).toBe(401);
  });
});
