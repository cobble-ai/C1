import { request } from "node:http";
import { networkInterfaces } from "node:os";
import { describe, expect, it } from "vitest";
import { startPhoneLink, type PhoneLink } from "./server";

/**
 * Audit: who the phone link lets in. Each assertion describes the safe
 * behaviour, so a failing test is a finding. The port is picked by the OS.
 */

function get(host: string, port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; allowOrigin: string; body: string }> {
  return new Promise((resolve, reject) => {
    const sent = request({ host, port, path, headers }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += String(chunk)));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, allowOrigin: String(response.headers["access-control-allow-origin"] ?? ""), body }));
    });
    sent.on("error", reject);
    sent.end();
  });
}

async function withLink(work: (link: PhoneLink) => Promise<void>): Promise<void> {
  const link = await startPhoneLink({ port: 0, advertiseHost: "127.0.0.1" });
  try {
    await work(link);
  } finally {
    await link.close();
  }
}

const lanAddress = () =>
  Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .find((entry) => entry.family === "IPv4" && !entry.internal)?.address;

const signal = (link: PhoneLink, kind: string) =>
  fetch(`http://127.0.0.1:${link.port}/signal/${link.token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ from: "phone", body: { kind } }),
  }).then((response) => response.status);

describe("phone link", () => {
  it("L1 does not give the session card to another machine on the network", async () => {
    await withLink(async (link) => {
      const lan = lanAddress();
      if (!lan) return;
      const seen = await get(lan, link.port, "/session");
      console.log(`[L1] it listens on the network address (the phone needs that); /session from there: ${seen.status}`);
      expect(seen.status).toBe(403);
    });
  });

  // Open finding, docs/AUDIT.md H1: expected to fail until fixed.

  it.fails("L2 does not let another web origin read the session card", async () => {
    await withLink(async (link) => {
      const seen = await get("127.0.0.1", link.port, "/session", { origin: "https://evil.example" });
      console.log(`[L2] Origin https://evil.example: status ${seen.status}, access-control-allow-origin "${seen.allowOrigin}", token in body: ${seen.body.includes(link.token)}`);
      expect(seen.status === 200 && seen.allowOrigin === "*" && seen.body.includes(link.token)).toBe(false);
    });
  });

  // Open finding, docs/AUDIT.md H1: expected to fail until fixed.

  it.fails("L3 refuses a foreign Host, which is what DNS rebinding sends", async () => {
    await withLink(async (link) => {
      const seen = await get("127.0.0.1", link.port, "/session", { host: `rebind.evil.example:${link.port}` });
      console.log(`[L3] Host rebind.evil.example: status ${seen.status}, token in body: ${seen.body.includes(link.token)}`);
      expect(seen.status).toBe(403);
    });
  });

  // Open finding, docs/AUDIT.md M7: expected to fail until fixed.

  it.fails("L4 wrong tokens are slowed or locked out", async () => {
    await withLink(async (link) => {
      let plain = 0;
      for (let guess = 0; guess < 200; guess += 1) {
        if ((await get("127.0.0.1", link.port, `/p/wrong-${guess}`)).status === 404) plain += 1;
      }
      console.log(`[L4] ${plain} of 200 wrong tokens answered at once with 404`);
      expect(plain).toBeLessThan(200);
    });
  }, 30_000);

  // Open finding, docs/AUDIT.md M7: expected to fail until fixed.

  it.fails("L5 the token admits one phone, not every later client that learns it", async () => {
    await withLink(async (link) => {
      expect(await signal(link, "offer")).toBe(204);
      const second = await signal(link, "offer");
      console.log(`[L5] a second, unrelated client using the same token: ${second}`);
      expect(second).not.toBe(204);
    });
  });
});
