#!/usr/bin/env node
// Checks a deployed Cobble site (DEPLOY-WEB.md, step 5):
//   node scripts/check-deploy.mjs https://cobble.pages.dev
//
// 1. Without signing in, the site shows Cloudflare Access's sign-in, not Cobble.
// 2. Signed in (a Cloudflare Access service token in COBBLE_ACCESS_CLIENT_ID and COBBLE_ACCESS_CLIENT_SECRET, or your
//    browser's CF_Authorization cookie in COBBLE_ACCESS_COOKIE), it checks Cobble's headers (COOP, COEP, noindex,
//    the loopback permission), and that the bridge download matches /bridge/SHA256.txt.
//    Without either, step 2 is skipped and says so.
// --models <base>: also check the model host (VITE_COBBLE_MODEL_BASE) answers this site with CORS.
// --no-access: for a local server with no Access in front (wrangler pages dev); step 1 is skipped.
import { createHash } from "node:crypto";

export function accessHeaders(env = process.env) {
  if (env.COBBLE_ACCESS_CLIENT_ID && env.COBBLE_ACCESS_CLIENT_SECRET) {
    return { "CF-Access-Client-Id": env.COBBLE_ACCESS_CLIENT_ID, "CF-Access-Client-Secret": env.COBBLE_ACCESS_CLIENT_SECRET };
  }
  if (env.COBBLE_ACCESS_COOKIE) return { cookie: `CF_Authorization=${env.COBBLE_ACCESS_COOKIE.replace(/^CF_Authorization=/, "")}` };
  return null;
}

/** Cloudflare Access answers an unsigned request with a redirect to <team>.cloudflareaccess.com, or its own page. */
export function looksLikeAccess(response, body = "") {
  const location = response.headers.get("location") ?? "";
  if (response.status >= 300 && response.status < 400 && /\.cloudflareaccess\.com\//.test(location)) return true;
  if ((response.status === 401 || response.status === 403) && /cloudflareaccess|Cloudflare Access|cf-access/i.test(body)) return true;
  return false;
}

export async function checkSite(base, { access = true, env = process.env, fetchImpl = fetch, models = "" } = {}) {
  const site = new URL(base);
  const results = [];
  const record = (name, ok, detail = "") => results.push({ name, ok, detail });

  if (models) {
    const file = new URL("onnx-community/whisper-tiny/resolve/main/config.json", models.endsWith("/") ? models : `${models}/`);
    const response = await fetchImpl(file, { headers: { origin: site.origin } });
    const allowed = response.headers.get("access-control-allow-origin") ?? "";
    record("the model host answers with CORS for this site", response.status === 200 && allowed === site.origin, `${response.status}, allow-origin ${allowed || "none"}`);
  }

  if (access) {
    const unsigned = await fetchImpl(new URL("/", site), { redirect: "manual" });
    const body = unsigned.status === 200 || unsigned.status >= 400 ? await unsigned.text() : "";
    record("Access sign-in shows for an unsigned request", looksLikeAccess(unsigned, body), `${unsigned.status} ${unsigned.headers.get("location") ?? ""}`.trim());
    const bridge = await fetchImpl(new URL("/bridge/cobble-bridge.mjs", site), { redirect: "manual" });
    record("the bridge file is behind Access too", bridge.status !== 200, String(bridge.status));
  }

  const auth = access ? accessHeaders(env) : {};
  if (!auth) {
    record("signed-in checks", null, "skipped: set COBBLE_ACCESS_CLIENT_ID and COBBLE_ACCESS_CLIENT_SECRET (an Access service token), or COBBLE_ACCESS_COOKIE");
    return results;
  }
  const page = await fetchImpl(new URL("/", site), { headers: auth, redirect: "manual" });
  const html = await page.text();
  record("Home loads", page.status === 200 && /<div id="root"/.test(html), String(page.status));
  const h = (name) => page.headers.get(name) ?? "";
  record("Cross-Origin-Opener-Policy: same-origin", h("cross-origin-opener-policy") === "same-origin", h("cross-origin-opener-policy"));
  record("Cross-Origin-Embedder-Policy: require-corp", h("cross-origin-embedder-policy") === "require-corp", h("cross-origin-embedder-policy"));
  record("X-Robots-Tag: noindex, nofollow", /noindex/.test(h("x-robots-tag")) && /nofollow/.test(h("x-robots-tag")), h("x-robots-tag"));
  record("Permissions-Policy allows loopback-network for the site", /loopback-network=\(self\)/.test(h("permissions-policy")), h("permissions-policy"));

  const file = await fetchImpl(new URL("/bridge/cobble-bridge.mjs", site), { headers: auth });
  const bytes = Buffer.from(await file.arrayBuffer());
  const listed = await fetchImpl(new URL("/bridge/SHA256.txt", site), { headers: auth });
  const expected = /^[0-9a-f]{64}/.exec((await listed.text()).trim())?.[0] ?? "";
  const actual = createHash("sha256").update(bytes).digest("hex");
  record("the bridge downloads", file.status === 200 && bytes.length > 100_000, `${file.status}, ${bytes.length} bytes`);
  record("the bridge matches SHA256.txt", expected !== "" && expected === actual, `${actual.slice(0, 16)}…`);
  record("the bridge starts with a Node check", bytes.subarray(0, 400).toString("utf8").includes("Node.js 22"), "");
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const base = args.find((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--models");
  if (!base) {
    console.error("Usage: node scripts/check-deploy.mjs <https://your-site> [--no-access]");
    process.exit(2);
  }
  const modelsAt = args.indexOf("--models");
  const results = await checkSite(base, { access: !args.includes("--no-access"), models: modelsAt === -1 ? "" : args[modelsAt + 1] ?? "" });
  let failed = 0;
  for (const result of results) {
    const mark = result.ok === null ? "SKIP" : result.ok ? "PASS" : "FAIL";
    if (result.ok === false) failed += 1;
    console.log(`${mark}  ${result.name}${result.detail ? `  (${result.detail})` : ""}`);
  }
  console.log(failed ? `${failed} check(s) failed.` : "All checks that ran passed.");
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
