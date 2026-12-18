import { describe, expect, it } from "vitest";
import { methodsOf, readConfig } from "../src/config";
import { RateLimiter } from "../src/rate-limit";

const base = { COBBLE_SYNC_SECRET: "x".repeat(32), COBBLE_EDITOR_ORIGINS: "https://cobble.example.com/, http://localhost:5173" };

describe("config", () => {
  it("needs a long secret and at least one editor origin", () => {
    expect(() => readConfig({ ...base, COBBLE_SYNC_SECRET: "short" })).toThrow(/COBBLE_SYNC_SECRET/);
    expect(() => readConfig({ ...base, COBBLE_EDITOR_ORIGINS: "" })).toThrow(/COBBLE_EDITOR_ORIGINS/);
    expect(() => readConfig({ ...base, COBBLE_EDITOR_ORIGINS: "ftp://x" })).toThrow();
  });

  it("turns a method on only when both of its variables are set", () => {
    expect(methodsOf(readConfig(base))).toEqual({ emailCode: false, google: false, github: false });
    expect(methodsOf(readConfig({ ...base, SMTP_URL: "smtp://x" }))).toEqual({ emailCode: false, google: false, github: false });
    expect(methodsOf(readConfig({ ...base, SMTP_URL: "smtp://x", MAIL_FROM: "a@x", GOOGLE_CLIENT_ID: "i", GITHUB_CLIENT_ID: "i", GITHUB_CLIENT_SECRET: "s" }))).toEqual({ emailCode: true, google: false, github: true });
  });

  it("keeps origins exact, without paths", () => {
    expect(readConfig(base).editorOrigins).toEqual(["https://cobble.example.com", "http://localhost:5173"]);
  });
});

describe("rate limiter", () => {
  it("counts per key in a window and frees up after it", () => {
    let now = 0;
    const limiter = new RateLimiter(() => now);
    const rule = { windowMs: 1000, max: 2 };
    expect([1, 2, 3].map(() => limiter.hit("a", rule).allowed)).toEqual([true, true, false]);
    expect(limiter.hit("b", rule).allowed).toBe(true);
    now = 1000;
    expect(limiter.hit("a", rule).allowed).toBe(true);
  });
});
