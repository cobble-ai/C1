import { createServer, type IncomingMessage } from "node:http";
import { createServer as createNetServer } from "node:net";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { startBridgeHttp, type BridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { openEditor } from "./helpers";

/**
 * Shared set-up for the audit specs. Every server here binds a port the OS picked.
 * 47321 (a companion the person may be running) and 47322 (the phone link) are
 * never contacted: the page's attempts are intercepted inside the browser.
 */

const RESERVED = new Set([47321, 47322]);

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => (RESERVED.has(port) ? resolve(freePort()) : resolve(port)));
    });
  });
}

export async function blockReservedPorts(context: BrowserContext): Promise<void> {
  await context.routeWebSocket(/:4732[12]\//, (socket) => void socket.close());
  await context.route(/:4732[12]\//, (route) => route.abort());
}

export interface ToolResult {
  text: string;
  isError: boolean;
  images: string[];
}

export class Mcp {
  private id = 0;
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  async call(name: string, args: Record<string, unknown> = {}, timeoutMs = 25_000): Promise<ToolResult> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method: "tools/call", params: { name, arguments: args } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 400)}`);
    const data = body.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    const parsed = JSON.parse(data || body) as {
      result?: { content?: Array<{ type: string; text?: string; data?: string }>; isError?: boolean };
      error?: { message?: string };
    };
    if (parsed.error) throw new Error(parsed.error.message ?? "MCP error");
    const content = parsed.result?.content ?? [];
    return {
      text: content.filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n"),
      isError: parsed.result?.isError === true,
      images: content.filter((part) => part.type === "image").map((part) => part.data ?? ""),
    };
  }
}

export interface Bridge {
  mcp: Mcp;
  port: number;
  token: string;
  http: BridgeHttp;
  close(): Promise<void>;
}

const within = (work: Promise<unknown> | undefined, ms: number) =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, ms))]);

/** Open the editor with one clip on the timeline and pair a real companion to it on a free port. */
export async function openBridged(page: Page): Promise<Bridge> {
  await blockReservedPorts(page.context());
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const chip = page.getByTestId("agent-bridge-chip");
  await expect(chip).toBeVisible();
  const token = (await chip.locator("code").innerText()).trim();
  const gate = new PairingGate();
  gate.arm(token);
  const http = await startBridgeHttp({ port, gate, relay: new EditorRelay(gate), editorOrigins: [new URL(page.url()).origin] }).catch((error) => {
    throw new Error(`could not start the companion on ${port}: ${String(error)}`);
  });
  // The relay must be the one the server was started with.
  await expect(chip).toContainText("Paired", { timeout: 15_000 });
  return {
    mcp: new Mcp(`http://127.0.0.1:${port}/mcp`, token),
    port,
    token,
    http,
    close: async () => void (await within(http.close(), 1_000)),
  };
}

export function firstClip(timeline: string): { id: string; media: string; duration: number } {
  const match = /Clip (\S+) media (\S+) .* for (\d+(?:\.\d+)?)s/.exec(timeline);
  if (!match) throw new Error(`no clip in: ${timeline.slice(0, 300)}`);
  return { id: match[1], media: match[2], duration: Number(match[3]) };
}

export interface Hit {
  method: string;
  url: string;
  body: string;
}

/** A server on a free port that stands in for "somewhere on the network" and records what reaches it. */
export async function canary(): Promise<{ origin: string; port: number; hits: Hit[]; connections: () => number; close(): Promise<void> }> {
  const hits: Hit[] = [];
  let connections = 0;
  const read = async (request: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8");
  };
  const server = createServer(async (request, response) => {
    hits.push({ method: request.method ?? "", url: request.url ?? "", body: await read(request) });
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("cross-origin-resource-policy", "cross-origin");
    response.setHeader("content-type", "text/javascript");
    response.end("self.__ranRemoteScript = true;");
  });
  server.on("upgrade", (request, socket) => {
    hits.push({ method: "WEBSOCKET", url: request.url ?? "", body: "" });
    socket.destroy();
  });
  // Every TCP connection, even one that never sends a request (a preconnect).
  server.on("connection", () => {
    connections += 1;
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", () => resolve()));
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    hits,
    connections: () => connections,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Place code as an overlay and return what it produced for one frame. */
export async function runOverlay(mcp: Mcp, code: string, time = 0): Promise<{ placed: ToolResult; frame: string; image: string; id: string }> {
  const placed = await mcp.call("create_code_overlay", { start: 0, duration: 5, code });
  const id = /Placed (\S+)/.exec(placed.text)?.[1] ?? "";
  const shown = id ? await mcp.call("render_overlay_frames", { id, times: [time] }) : undefined;
  return { placed, frame: shown?.text ?? "", image: shown?.images[0] ?? "", id };
}

/**
 * The sandbox gives back pixels only, so a probe answers in pixels: a code
 * overlay that draws one white bar per check that came out true, and a
 * sentinel bar at the right edge to prove the frame was drawn. Each check is a
 * JavaScript expression evaluated inside the overlay; a throw counts as false.
 */
export const BITS_SENTINEL = 39;
export const bitsCode = (checks: string[], setup = ""): string => `function (t, params, size) {
  ${setup}
  var checks = [${checks.map((check) => `function () { return (${check}); }`).join(", ")}];
  var bars = '';
  for (var i = 0; i < checks.length; i += 1) {
    var on = false;
    try { on = !!checks[i](); } catch (error) { on = false; }
    if (on) bars += '<rect x="' + (i * 16 + 4) + '" y="20" width="10" height="320" fill="#fff"/>';
  }
  bars += '<rect x="${BITS_SENTINEL * 16 + 4}" y="20" width="10" height="320" fill="#fff"/>';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size.width + '" height="' + size.height + '" viewBox="0 0 640 360">' + bars + '</svg>';
}`;

/** Which bars are white in an overlay frame (a JPEG from render_overlay_frames), plus whether the sentinel drew. */
export async function readBits(page: Page, image: string, count: number): Promise<{ drawn: boolean; bits: boolean[] }> {
  return page.evaluate(async ({ image, count, sentinel }) => {
    const blob = await (await fetch(`data:image/jpeg;base64,${image}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0, 640, 360);
    const lit = (bar: number) => {
      const [r, g, b] = context.getImageData(bar * 16 + 9, 180, 1, 1).data;
      return r + g + b > 600;
    };
    return { drawn: lit(sentinel), bits: Array.from({ length: count }, (_, bar) => lit(bar)) };
  }, { image, count, sentinel: BITS_SENTINEL });
}

/** Place a probe overlay, look at its first frame, and decode its bars. */
export async function probe(page: Page, mcp: Mcp, checks: string[], setup = "", time = 0): Promise<{ placed: ToolResult; drawn: boolean; bits: boolean[]; id: string }> {
  const run = await runOverlay(mcp, bitsCode(checks, setup), time);
  if (!run.image) return { placed: run.placed, drawn: false, bits: [], id: run.id };
  return { placed: run.placed, id: run.id, ...(await readBits(page, run.image, checks.length)) };
}

export const svgOf = (expression: string): string =>
  `function (t) { return '<svg xmlns="http://www.w3.org/2000/svg">' + (${expression}) + '</svg>'; }`;

/** A blank page on its own origin: stands in for a web site the person happens to have open. */
export async function otherSite(): Promise<{ url: string; port: number; close(): Promise<void> }> {
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>some other site</title>");
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", () => resolve()));
  return {
    url: `http://127.0.0.1:${port}/`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * The phone link is off by default. Turn on its flag before the editor loads,
 * then open File → Import from phone, which starts the bar polling.
 */
export async function allowPhoneLink(page: Page): Promise<void> {
  await page.addInitScript(() => window.localStorage.setItem("cobble-phone-link", "1"));
}

export async function openPhoneLink(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("cobble:phone")));
  await page.getByTestId("phone-link").waitFor();
}
