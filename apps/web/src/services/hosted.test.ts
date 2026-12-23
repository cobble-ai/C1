import { describe, expect, it } from "vitest";
import { bridgeCommands, browserCanReachBridge, browserKind, connectStep, hostedEditor, maskToken } from "./hosted";

describe("hostedEditor", () => {
  it("is on for any address that isn't this computer, off on a dev server here and in the desktop app", () => {
    expect(hostedEditor({ protocol: "https:", hostname: "cobble.pages.dev" }, {})).toBe(true);
    expect(hostedEditor({ protocol: "http:", hostname: "192.168.1.20" }, {})).toBe(true);
    expect(hostedEditor({ protocol: "https:", hostname: "localhost" }, {})).toBe(false);
    expect(hostedEditor({ protocol: "http:", hostname: "127.0.0.1" }, {})).toBe(false);
    expect(hostedEditor({ protocol: "app:", hostname: "openreel" }, { PROD: true })).toBe(false);
  });
  it("treats the production build served from this computer (wrangler pages dev) as the hosted site", () => {
    expect(hostedEditor({ protocol: "http:", hostname: "127.0.0.1" }, { PROD: true })).toBe(true);
    expect(hostedEditor({ protocol: "http:", hostname: "127.0.0.1" }, { PROD: true, VITE_OPENREEL_E2E: "1" })).toBe(false);
  });
  it("follows the build switch, and never under pnpm cobble", () => {
    expect(hostedEditor({ protocol: "http:", hostname: "127.0.0.1" }, { VITE_COBBLE_HOSTED: "1" })).toBe(true);
    expect(hostedEditor({ protocol: "https:", hostname: "cobble.pages.dev" }, { VITE_COBBLE_HOSTED: "0" })).toBe(false);
    expect(hostedEditor({ protocol: "https:", hostname: "cobble.pages.dev" }, { VITE_COBBLE: "1", VITE_COBBLE_HOSTED: "1" })).toBe(false);
  });
});

describe("bridgeCommands", () => {
  const token = "ab".repeat(24);
  it("puts the token in the environment and the site's origin in the flag", () => {
    const { unix, windows } = bridgeCommands({ token, origin: "https://cobble.pages.dev", port: 47321 });
    expect(unix).toBe(`cd ~/Downloads && COBBLE_BRIDGE_TOKEN=${token} node cobble-bridge.mjs --editor-origin https://cobble.pages.dev`);
    expect(windows).toBe(`cd "$HOME\\Downloads"; $env:COBBLE_BRIDGE_TOKEN="${token}"; node .\\cobble-bridge.mjs --editor-origin https://cobble.pages.dev`);
  });
  it("adds the port only when it is not the default", () => {
    expect(bridgeCommands({ token, origin: "https://x.example", port: 48001 }).unix).toMatch(/--editor-origin https:\/\/x\.example --port 48001$/);
  });
});

describe("browserKind", () => {
  it("knows Chrome, Edge, Safari and Firefox", () => {
    expect(browserKind({ userAgent: "", userAgentData: { brands: [{ brand: "Google Chrome" }, { brand: "Chromium" }] } })).toBe("chrome");
    expect(browserKind({ userAgent: "", userAgentData: { brands: [{ brand: "Microsoft Edge" }, { brand: "Chromium" }] } })).toBe("edge");
    const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
    expect(browserKind({ userAgent: safari })).toBe("safari");
    expect(browserKind({ userAgent: "Mozilla/5.0 (Macintosh; rv:150.0) Gecko/20100101 Firefox/150.0" })).toBe("firefox");
    expect(browserCanReachBridge("safari")).toBe(false);
    expect(browserCanReachBridge("edge")).toBe(true);
  });
});

describe("connectStep", () => {
  const base = { status: "paired", agents: [] as string[], cli: null };
  it("goes waiting → looking → connected, and names what is missing", () => {
    expect(connectStep({ ...base, status: "connecting" })).toBe("waiting");
    expect(connectStep({ ...base, status: "offline" })).toBe("waiting");
    expect(connectStep(base)).toBe("looking");
    expect(connectStep({ ...base, cli: { state: "checking" } })).toBe("looking");
    expect(connectStep({ ...base, cli: { state: "missing" } })).toBe("missing");
    expect(connectStep({ ...base, cli: { state: "signed-out" } })).toBe("signed-out");
    expect(connectStep({ ...base, cli: { state: "ready" } })).toBe("connected");
    expect(connectStep({ ...base, agents: ["claude"] })).toBe("connected");
  });
  it("an out-of-date bridge is never connected", () => {
    expect(connectStep({ ...base, outdated: true, cli: { state: "ready" } })).toBe("outdated");
  });
});

describe("maskToken", () => {
  it("keeps the token out of the shown command", () => {
    const token = "cd".repeat(24);
    const { unix } = bridgeCommands({ token, origin: "https://cobble-390.pages.dev" });
    expect(maskToken(unix, token)).not.toContain(token);
    expect(maskToken(unix, token)).toContain("COBBLE_BRIDGE_TOKEN=•••••• node cobble-bridge.mjs");
  });
});
