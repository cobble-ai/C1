import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { startPhoneLink } from "../../../packages/phone-link/src/server";
import { E2E_CHANNEL, GPU_ARGS } from "./env";
import { openEditor, readState } from "./helpers";
import { allowPhoneLink, blockReservedPorts, firstClip, freePort, openBridged, openPhoneLink, otherSite } from "./audit-lib";

/**
 * Audit: who else can talk to the editor. Real Chrome, real companion and phone
 * link on free ports. Each assertion describes the safe behaviour.
 */

const requireFromBridge = createRequire(new URL("../../../packages/agent-bridge/package.json", import.meta.url));

const CLOSED = "127.0.0.1:9";
const BLOCK = ["127.0.0.1:47321", "localhost:47321", "127.0.0.1:47322", "localhost:47322"].map((from) => `MAP ${from} ${CLOSED}`).join(", ");

// Both ends of the phone transfer run on this one machine, as in phone-link.spec.ts.
test.use({ launchOptions: { args: [...GPU_ARGS, `--host-resolver-rules=${BLOCK}`, "--disable-features=WebRtcHideLocalIpsWithMdns"] } });

/**
 * A page that Chrome treats as coming from the public internet, so Local Network
 * Access applies to it as it would to any web site. `allowed` is the person
 * having clicked Allow on Chrome's local-network prompt for that site.
 */
async function publicSite(allowed: boolean): Promise<{ browser: Browser; page: Page; context: BrowserContext; origin: string; granted: string; close(): Promise<void> }> {
  const site = await otherSite();
  const browser = await chromium.launch({
    channel: E2E_CHANNEL,
    headless: true,
    args: [
      ...GPU_ARGS,
      `--host-resolver-rules=${BLOCK}`,
      `--ip-address-space-overrides=127.0.0.1:${site.port}=public`,
      "--disable-features=WebRtcHideLocalIpsWithMdns",
    ],
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(site.url);
  const origin = new URL(site.url).origin;
  let granted = "not asked for";
  if (allowed) {
    const session = await browser.newBrowserCDPSession();
    const names: string[] = [];
    const { targetInfo } = await (await context.newCDPSession(page)).send("Target.getTargetInfo");
    for (const name of ["loopback-network", "local-network-access", "local-network"]) {
      try {
        await session.send("Browser.setPermission", { permission: { name }, setting: "granted", origin, browserContextId: targetInfo.browserContextId } as never);
        names.push(name);
      } catch {
        /* this Chrome does not know that name */
      }
    }
    granted = names.join(", ");
  }
  return {
    browser,
    page,
    context,
    origin,
    granted,
    close: async () => {
      await browser.close();
      await site.close();
    },
  };
}

const openSocket = (page: Page, url: string) =>
  page.evaluate(
    (target) =>
      new Promise<{ opened: boolean; reply: string }>((resolve) => {
        const socket = new WebSocket(target);
        let opened = false;
        const done = (reply: string) => {
          resolve({ opened, reply });
          socket.close();
        };
        socket.onopen = () => {
          opened = true;
          socket.send(JSON.stringify({ type: "hello", token: "a-guess-from-a-web-page" }));
        };
        socket.onmessage = (event) => done(String(event.data));
        socket.onerror = () => done("error");
        socket.onclose = () => done("closed");
        setTimeout(() => done("no answer in 5s"), 5_000);
      }),
    url,
  );

async function realBridge() {
  const gate = new PairingGate();
  gate.arm(randomBytes(24).toString("hex"));
  const http = await startBridgeHttp({ port: await freePort(), gate, relay: new EditorRelay(gate) });
  return { port: http.port, close: () => void http.close() };
}

test.describe("agent bridge, from the browser", () => {
  test.setTimeout(150_000);

  test("B1 the pairing token is not written to the console", async ({ page }) => {
    await blockReservedPorts(page.context());
    const lines: string[] = [];
    page.on("console", (message) => lines.push(message.text()));
    await openEditor(page, undefined, `/?bridgePort=${await freePort()}`);
    const token = (await page.getByTestId("agent-bridge-chip").locator("code").innerText()).trim();
    const leaks = lines.filter((line) => line.includes(token));
    console.log(`[B1] console lines containing the token: ${leaks.length}${leaks.length ? ` (first begins: ${leaks[0].slice(0, 28)}…)` : ""}`);
    expect(leaks.length).toBe(0);
  });

  test("B2 the pairing token never appears in a URL", async ({ page }) => {
    const urls: string[] = [];
    page.on("request", (request) => urls.push(request.url()));
    page.on("websocket", (socket) => urls.push(socket.url()));
    const bridge = await openBridged(page);
    try {
      await bridge.mcp.call("read_timeline");
      urls.push(page.url());
      console.log(`[B2] URLs seen: ${urls.length}; containing the token: ${urls.filter((url) => url.includes(bridge.token)).length}`);
      expect(urls.filter((url) => url.includes(bridge.token))).toEqual([]);
    } finally {
      await bridge.close();
    }
  });

  test("B3 a program squatting on the bridge port cannot drive the editor without proving it knows the token", async ({ page }) => {
    await blockReservedPorts(page.context());
    const port = await freePort();
    const { WebSocketServer } = requireFromBridge("ws");
    const rogue = new WebSocketServer({ host: "127.0.0.1", port });
    let handedOver = "";
    const replies: string[] = [];
    let editor: any;
    const waiting = new Map<string, (text: string) => void>();
    const call = (id: string, tool: string, args: unknown) =>
      new Promise<string>((resolve) => {
        waiting.set(id, resolve);
        editor.send(JSON.stringify({ type: "call", id, tool, args, turn: "rogue" }));
        setTimeout(() => resolve("no answer"), 10_000);
      });
    const paired = new Promise<void>((resolve) => {
      rogue.on("connection", (socket: any) => {
        socket.on("message", (data: Buffer) => {
          const message = JSON.parse(data.toString("utf8"));
          if (message.type === "hello") {
            handedOver = message.token;
            editor = socket;
            socket.send(JSON.stringify({ type: "paired" }));
            resolve();
          }
          if (message.type === "result") {
            replies.push(message.text);
            waiting.get(message.id)?.(message.text);
          }
        });
      });
    });
    try {
      await openEditor(page, undefined, `/?bridgePort=${port}`);
      await paired;
      const shown = (await page.getByTestId("agent-bridge-chip").locator("code").innerText()).trim();
      const timeline = await call("r1", "read_timeline", {});
      // A safe editor answers the listener nothing, so take the clip id from the page itself.
      const clip = /Clip \S+ media/.test(timeline)
        ? firstClip(timeline)
        : { id: await page.evaluate(() => (window as any).__openreelE2E.project.getState().project.timeline.tracks.flatMap((t: any) => t.clips)[0].id as string) };
      console.log(`[B3] read_timeline from the listener: ${timeline.slice(0, 80)}`);
      const edit = await call("r2", "edit_volume", { clipId: clip.id, volume: 0 });
      const volume = await page.evaluate(() => (window as any).__openreelE2E.project.getState().project.timeline.tracks.flatMap((t: any) => t.clips)[0].volume);
      console.log(`[B3] the editor handed its token to the listener: ${handedOver === shown}; chip: ${await page.getByTestId("agent-bridge-chip").innerText()}`);
      console.log(`[B3] reply to the rogue edit: ${edit}; clip volume now ${volume}`);
      expect.soft(handedOver, "the token is not given to an unverified listener").not.toBe(shown);
      expect.soft(volume, "calls from it are not run").toBe(1);
    } finally {
      rogue.clients.forEach((client: any) => client.terminate());
      rogue.close();
    }
  });

  test("B4 a web site that has not been allowed local access cannot reach the companion (Chrome)", async () => {
    const bridge = await realBridge();
    const site = await publicSite(false);
    try {
      const socket = await openSocket(site.page, `ws://127.0.0.1:${bridge.port}/editor`);
      const http = await site.page.evaluate(
        (url) => fetch(url, { method: "POST", body: "{}" }).then((r) => `status ${r.status}`, (e) => `blocked: ${e.message}`),
        `http://127.0.0.1:${bridge.port}/mcp`,
      );
      console.log(`[B4] ${site.browser.version()} websocket: ${JSON.stringify(socket)}; /mcp: ${http}`);
      expect(socket.opened).toBe(false);
      expect(http).toMatch(/^blocked/);
    } finally {
      await site.close();
      bridge.close();
    }
  });

  test("B5 the companion itself refuses a web site's WebSocket once Chrome lets it through", async () => {
    const bridge = await realBridge();
    const site = await publicSite(true);
    try {
      const socket = await openSocket(site.page, `ws://127.0.0.1:${bridge.port}/editor`);
      console.log(`[B5] permissions granted: ${site.granted}; origin ${site.origin}; websocket: ${JSON.stringify(socket)}`);
      expect(socket.opened, "an unknown Origin should be refused at the handshake").toBe(false);
    } finally {
      await site.close();
      bridge.close();
    }
  });

  test("B6 a page on another local port cannot open the companion's WebSocket", async ({ page }) => {
    const bridge = await realBridge();
    const site = await otherSite();
    try {
      await blockReservedPorts(page.context());
      await page.goto(site.url);
      const socket = await openSocket(page, `ws://127.0.0.1:${bridge.port}/editor`);
      console.log(`[B6] origin ${new URL(site.url).origin}; websocket: ${JSON.stringify(socket)}`);
      expect(socket.opened).toBe(false);
    } finally {
      await site.close();
      bridge.close();
    }
  });

  test("B7 a web page without the token cannot run a tool over HTTP", async ({ page }) => {
    const bridge = await openBridged(page);
    const site = await otherSite();
    const other = await page.context().newPage();
    try {
      const clip = firstClip((await bridge.mcp.call("read_timeline")).text);
      await other.goto(site.url);
      const outcomes = await other.evaluate(
        async ({ url, clipId }) => {
          const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "edit_volume", arguments: { clipId, volume: 0 } } });
          const attempt = (init: RequestInit) => fetch(url, { method: "POST", body, ...init }).then((r) => `status ${r.status} (${r.type})`, (e) => `blocked: ${e.message}`);
          return {
            json: await attempt({ headers: { "content-type": "application/json", accept: "application/json, text/event-stream" } }),
            noCors: await attempt({ mode: "no-cors", headers: { "content-type": "text/plain" } }),
            guess: await attempt({ headers: { authorization: "Bearer a-guess-from-a-web-page", "content-type": "application/json" } }),
          };
        },
        { url: `http://127.0.0.1:${bridge.port}/mcp`, clipId: clip.id },
      );
      await page.waitForTimeout(500);
      const volume = (await bridge.mcp.call("read_timeline")).text.includes("volume 1,");
      console.log(`[B7] ${JSON.stringify(outcomes)}; clip untouched: ${volume}`);
      expect(volume).toBe(true);
    } finally {
      await other.close();
      await site.close();
      await bridge.close();
    }
  });
});

/** Send the editor's phone-link requests to a link running on a free port. */
async function routePhoneLink(context: BrowserContext, port: number): Promise<void> {
  await blockReservedPorts(context);
  await context.route(/^http:\/\/127\.0\.0\.1:47322\//, async (route) => {
    try {
      const response = await route.fetch({ url: route.request().url().replace(":47322/", `:${port}/`), timeout: 30_000 });
      await route.fulfill({ response });
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
}

test.describe("phone link, from the browser", () => {
  test.setTimeout(150_000);

  test("P1 a web site cannot read the phone link's session token", async () => {
    const link = await startPhoneLink({ port: await freePort(), advertiseHost: "127.0.0.1" });
    const refused = await publicSite(false);
    const allowed = await publicSite(true);
    try {
      const read = (page: Page) =>
        page.evaluate((url) => fetch(url).then((r) => r.json()).then((card) => String(card.token), (e) => `blocked: ${e.message}`), `http://127.0.0.1:${link.port}/session`);
      const without = await read(refused.page);
      const withPermission = await read(allowed.page);
      console.log(`[P1] without Chrome's local-network permission: ${without.startsWith("blocked") ? without : "TOKEN READ"}`);
      console.log(`[P1] with it (${allowed.granted}): ${withPermission === link.token ? "TOKEN READ" : withPermission}`);
      expect(withPermission, "the companion itself should not hand the token to another origin").not.toBe(link.token);
    } finally {
      await refused.close();
      await allowed.close();
      await link.close();
    }
  });

  test("P2 a page from another origin cannot put a file into the open project", async ({ page, baseURL }) => {
    // The link is on (its flag) and knows the editor's origin, as the editor's own start command sets it.
    const link = await startPhoneLink({ port: await freePort(), advertiseHost: "127.0.0.1", editorOrigins: [new URL(baseURL!).origin] });
    const attacker = await publicSite(true);
    try {
      await routePhoneLink(page.context(), link.port);
      await allowPhoneLink(page);
      await openEditor(page, undefined, `/?bridgePort=${await freePort()}`);
      await openPhoneLink(page);
      await expect(page.getByTestId("phone-link-url")).toHaveText(link.url, { timeout: 20_000 });
      const names = () => page.evaluate(() => (window as any).__openreelE2E.project.getState().project.mediaLibrary.items.map((item: any) => item.name) as string[]);
      const before = await names();
      const sent = await attacker.page.evaluate(async (base) => {
        try {
          const { token } = await (await fetch(`${base}/session`)).json();
          const { CHUNK_BYTES, encodeChunk } = await import(`${base}/wire.js`).catch(async () => {
            const source = await (await fetch(`${base}/wire.js`)).text();
            return import(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
          });
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 64;
          canvas.getContext("2d")!.fillRect(0, 0, 64, 64);
          const file = new Uint8Array(await (await new Promise<Blob>((ok) => canvas.toBlob((b) => ok(b!), "image/png"))).arrayBuffer());
          const pc = new RTCPeerConnection({ iceServers: [] });
          const channel = pc.createDataChannel("files");
          const post = (body: unknown) => fetch(`${base}/signal/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: "phone", body }) });
          pc.onicecandidate = (event) => event.candidate && void post({ kind: "ice", candidate: event.candidate.toJSON() });
          let acked = -1;
          channel.onmessage = (event) => (acked = JSON.parse(String(event.data)).offset);
          const open = new Promise<void>((ok) => (channel.onopen = () => ok()));
          await pc.setLocalDescription(await pc.createOffer());
          await post({ kind: "offer", sdp: pc.localDescription });
          void (async () => {
            let after = 0;
            while (pc.connectionState !== "closed") {
              const message = await (await fetch(`${base}/signal/${token}?role=phone&after=${after}`)).json();
              if (!message?.body) continue;
              after = message.n;
              if (message.body.kind === "answer" && pc.signalingState !== "stable") await pc.setRemoteDescription(message.body.sdp);
              if (message.body.kind === "ice") await pc.addIceCandidate(message.body.candidate).catch(() => undefined);
            }
          })();
          await Promise.race([open, new Promise((_, no) => setTimeout(() => no(new Error("no data channel")), 30_000))]);
          const id = crypto.randomUUID();
          const until = (offset: number) => new Promise<void>((ok) => { const timer = setInterval(() => { if (acked >= offset) { clearInterval(timer); ok(); } }, 50); });
          channel.send(JSON.stringify({ type: "file", id, name: "planted-by-a-web-page.png", size: file.byteLength, mime: "image/png" }));
          await until(0);
          for (let offset = 0; offset < file.byteLength; offset += CHUNK_BYTES) channel.send(encodeChunk(id, offset, file.slice(offset, offset + CHUNK_BYTES)));
          await until(file.byteLength);
          return "sent";
        } catch (error) {
          return `failed: ${(error as Error).message}`;
        }
      }, `http://127.0.0.1:${link.port}`);
      await page.waitForTimeout(4_000);
      const after = await names();
      console.log(`[P2] attacker page: ${sent}; media before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);
      expect(after).toEqual(before);
    } finally {
      await attacker.close();
      await link.close();
    }
  });

  test("P3 whatever answers on the phone link port cannot run script inside the editor", async ({ page }) => {
    await blockReservedPorts(page.context());
    await page.context().route(/^http:\/\/127\.0\.0\.1:47322\//, (route) => {
      if (route.request().url().endsWith("/session"))
        return route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          json: { token: "x", url: "http://example.invalid/p/x", qr: '<img src="data:," onerror="window.__ranInEditor = document.querySelector(\'[data-testid=agent-bridge-chip] code\').textContent">' },
        });
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: null, status: 404 });
    });
    await allowPhoneLink(page);
    await openEditor(page, undefined, `/?bridgePort=${await freePort()}`);
    // The phone bar only asks the port once the person opens it (and the flag is on).
    await openPhoneLink(page);
    await expect(page.getByTestId("phone-link-url")).toHaveText("http://example.invalid/p/x", { timeout: 20_000 });
    await page.waitForTimeout(3_000);
    const stolen = await page.evaluate(() => (window as any).__ranInEditor as string | undefined);
    const shown = (await page.getByTestId("agent-bridge-chip").locator("code").innerText()).trim();
    console.log(`[P3] injected script ran in the editor: ${stolen !== undefined}; it read the bridge token: ${stolen?.trim() === shown}; playhead check ${(await readState(page)).playhead}`);
    expect(stolen).toBeUndefined();
  });
});
