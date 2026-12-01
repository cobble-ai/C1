import { describe, expect, it } from "vitest";
import { startPhoneLink } from "./server";

describe("phone link signalling", () => {
  it("gives the computer a local address and does not keep a large body", async () => {
    const link = await startPhoneLink({ port: 0, advertiseHost: "127.0.0.1" });
    try {
      const session = await fetch(`http://127.0.0.1:${link.port}/session`);
      expect(session.status).toBe(200);
      const card = await session.json() as { url: string; qr: string };
      expect(card.url).toBe(link.url);
      expect(card.qr).toContain("<svg");
      const posted = fetch(`http://127.0.0.1:${link.port}/signal/${link.token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: "phone", body: { kind: "offer", sdp: { type: "offer", sdp: "v=0" } } }),
      });
      const waited = await fetch(`http://127.0.0.1:${link.port}/signal/${link.token}?role=desk`);
      expect((await waited.json()).body.kind).toBe("offer");
      expect((await posted).status).toBe(204);
      const bulky = await fetch(`http://127.0.0.1:${link.port}/signal/${link.token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: "phone", body: { kind: "media", bytes: "x".repeat(70_000) } }),
      });
      expect(bulky.status).toBe(400);
    } finally {
      await link.close();
    }
  });
});
