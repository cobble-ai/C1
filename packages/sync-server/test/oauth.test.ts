import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, EDITOR, startServer, testConfig } from "./harness";
import type { SyncServer } from "../src/server";

/**
 * Google and GitHub sign-in against a fake OAuth provider. The provider's token and profile endpoints are answered
 * in-process (global fetch is routed for github.com, api.github.com and oauth2.googleapis.com); everything else
 * (the sync server itself) goes to the network as usual. The browser's trip to the provider's consent page is the
 * one step skipped: the test plays the provider redirecting back with a code and the state it was given.
 */

const realFetch = globalThis.fetch;
let seen: string[] = [];
let sync: SyncServer | undefined;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const fakeIdToken = (claims: Record<string, unknown>) => `${b64({ alg: "RS256", kid: "fake" })}.${b64(claims)}.c2ln`;

function fakeProvider(expectedCode: string) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.host === "github.com" && url.pathname === "/login/oauth/access_token") {
      seen.push(`github token ${String(init?.body)}`);
      return String(init?.body).includes(`code=${expectedCode}`) ? answer({ access_token: "gh-access", token_type: "bearer", scope: "read:user,user:email" }) : answer({ error: "bad_verification_code" });
    }
    if (url.host === "api.github.com" && url.pathname === "/user") return answer({ id: 4242, login: "octo", name: "Octo Cat", email: null, avatar_url: "" });
    if (url.host === "api.github.com" && url.pathname === "/user/emails") return answer([{ email: "octo@x.test", primary: true, verified: true }]);
    if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
      seen.push(`google token ${String(init?.body)}`);
      if (!String(init?.body).includes(`code=${expectedCode}`)) return answer({ error: "invalid_grant" }, 400);
      const now = Math.floor(Date.now() / 1000);
      return answer({
        access_token: "g-access",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: fakeIdToken({ iss: "https://accounts.google.com", aud: "google-id", sub: "g-777", email: "gee@x.test", email_verified: true, name: "Gee", iat: now, exp: now + 3600 }),
      });
    }
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") throw new Error(`the test let a request out: ${url.href}`);
    return realFetch(input, init);
  });
}

beforeEach(() => {
  seen = [];
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await sync?.close();
  sync = undefined;
});

async function signInWith(provider: "github" | "google") {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const started = await startServer(
    testConfig({ PORT: String(port), COBBLE_SYNC_PUBLIC_URL: `http://localhost:${port}`, GITHUB_CLIENT_ID: "github-id", GITHUB_CLIENT_SECRET: "github-secret", GOOGLE_CLIENT_ID: "google-id", GOOGLE_CLIENT_SECRET: "google-secret" }),
  );
  sync = started.sync;
  const base = `http://localhost:${port}`;
  fakeProvider("the-code");
  const editor = new Client(base);
  const start = await editor.request("POST", "/api/auth/sign-in/social", { provider, callbackURL: `${EDITOR}/` });
  expect(start.status).toBe(200);
  const authorize = new URL(start.data.url);
  expect(authorize.host).toBe(provider === "github" ? "github.com" : "accounts.google.com");
  expect(authorize.searchParams.get("redirect_uri")).toBe(`${base}/api/auth/callback/${provider}`);
  const state = authorize.searchParams.get("state")!;
  expect(state).toBeTruthy();

  // The provider sends the browser back. A top-level navigation: no Origin, no sync header, cookies sent (SameSite=Lax).
  const browser = new Client(base, "", false);
  browser.cookies = editor.cookies;
  return { base, browser, state };
}

describe("OAuth against a fake provider", () => {
  for (const provider of ["github", "google"] as const) {
    it(`${provider}: a good code signs in and returns to the editor`, async () => {
      const { browser, state } = await signInWith(provider);
      const back = await browser.request("GET", `/api/auth/callback/${provider}?code=the-code&state=${encodeURIComponent(state)}`);
      expect(back.status).toBe(302);
      expect(back.headers.get("location")).toBe(`${EDITOR}/`);
      expect([...browser.cookies.keys()]).toContain("cobble.session_token");
      expect(seen.some((line) => line.startsWith(`${provider} token`))).toBe(true);
      const me = new Client(browser.base);
      me.cookies = browser.cookies;
      expect((await me.request("GET", "/v1/me")).data.user.email).toBe(provider === "github" ? "octo@x.test" : "gee@x.test");
    });

    it(`${provider}: a forged state is refused`, async () => {
      const { browser } = await signInWith(provider);
      const back = await browser.request("GET", `/api/auth/callback/${provider}?code=the-code&state=forged`);
      expect(back.headers.get("location") ?? "").toMatch(/error/);
      expect(browser.cookies.has("cobble.session_token")).toBe(false);
    });

    it(`${provider}: a bad code is refused`, async () => {
      const { browser, state } = await signInWith(provider);
      const back = await browser.request("GET", `/api/auth/callback/${provider}?code=wrong&state=${encodeURIComponent(state)}`);
      expect(back.headers.get("location") ?? "").toMatch(/error/);
      expect(browser.cookies.has("cobble.session_token")).toBe(false);
    });
  }

  it("refuses a callbackURL outside the editor origins", async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const started = await startServer(testConfig({ PORT: String(port), COBBLE_SYNC_PUBLIC_URL: `http://localhost:${port}`, GITHUB_CLIENT_ID: "a", GITHUB_CLIENT_SECRET: "b" }));
    sync = started.sync;
    const res = await new Client(`http://localhost:${port}`).request("POST", "/api/auth/sign-in/social", { provider: "github", callbackURL: "https://evil.test/" });
    expect(res.status).toBe(403);
  });
});
