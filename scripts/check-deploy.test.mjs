// node --test scripts/check-deploy.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { checkSite } from "./check-deploy.mjs";

const BRIDGE = Buffer.concat([Buffer.from('#!/usr/bin/env node\nif (+process.versions.node.split(".")[0] < 22) { console.error("Cobble\'s bridge needs Node.js 22 or newer."); }\n'), Buffer.alloc(200_000, 32)]);
const SHA = createHash("sha256").update(BRIDGE).digest("hex");

function site({ sha = SHA, robots = "noindex, nofollow", token = "good" } = {}) {
  const server = createServer((req, res) => {
    const signed = req.headers["cf-access-client-id"] === "id" && req.headers["cf-access-client-secret"] === token;
    if (!signed) {
      res.writeHead(302, { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/cobble.pages.dev?kid=x" }).end();
      return;
    }
    const headers = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "x-robots-tag": robots, "permissions-policy": "loopback-network=(self), local-network=()" };
    if (req.url === "/") res.writeHead(200, { ...headers, "content-type": "text/html" }).end('<div id="root"></div>');
    else if (req.url === "/bridge/cobble-bridge.mjs") res.writeHead(200, headers).end(BRIDGE);
    else if (req.url === "/bridge/SHA256.txt") res.writeHead(200, headers).end(`${sha}  cobble-bridge.mjs\n`);
    else res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const env = { COBBLE_ACCESS_CLIENT_ID: "id", COBBLE_ACCESS_CLIENT_SECRET: "good" };

test("a good deploy passes every check", async () => {
  const server = await site();
  try {
    const results = await checkSite(`http://127.0.0.1:${server.address().port}`, { env });
    assert.deepEqual(results.filter((r) => r.ok !== true), []);
    assert.equal(results.length, 10);
  } finally {
    server.close();
  }
});

test("a wrong hash or a missing noindex fails, and no token skips the signed-in checks", async () => {
  const bad = await site({ sha: "0".repeat(64), robots: "all" });
  try {
    const base = `http://127.0.0.1:${bad.address().port}`;
    const failed = (await checkSite(base, { env })).filter((r) => r.ok === false).map((r) => r.name);
    assert.deepEqual(failed, ["X-Robots-Tag: noindex, nofollow", "the bridge matches SHA256.txt"]);
    const unsigned = await checkSite(base, { env: {} });
    assert.equal(unsigned.at(-1).ok, null);
    assert.ok(unsigned[0].ok, "the Access redirect is seen");
  } finally {
    bad.close();
  }
});

test("a site with no Access in front fails the first check", async () => {
  const open = createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end('<div id="root"></div>'));
  await new Promise((resolve) => open.listen(0, "127.0.0.1", resolve));
  try {
    const results = await checkSite(`http://127.0.0.1:${open.address().port}`, { env: {} });
    assert.equal(results[0].ok, false);
    assert.equal(results[1].ok, false);
  } finally {
    open.close();
  }
});
