import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import QRCode from "qrcode";

export const PHONE_LINK_PORT = 47322;
const MAX_SIGNAL_BYTES = 64 * 1024;

export interface PhoneLink {
  port: number;
  token: string;
  url: string;
  close(): Promise<void>;
}

interface Signal {
  from: "desk" | "phone";
  body: unknown;
}

function lanHost(): string {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return "127.0.0.1";
}

function loopback(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) throw new Error("too large");
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/**
 * Serves the phone page and exchanges WebRTC signalling for one session.
 * File bytes are not accepted here.
 */
export async function startPhoneLink(options?: { port?: number; advertiseHost?: string }): Promise<PhoneLink> {
  const token = randomBytes(16).toString("hex");
  const advertise = options?.advertiseHost ?? lanHost();
  const here = dirname(fileURLToPath(import.meta.url));
  const wire = readFileSync(join(here, "wire.js"));
  const page = phonePage(token);

  const log: Array<{ n: number; role: "desk" | "phone"; body: unknown }> = [];
  let seq = 0;
  const waiting: Array<{ role: "desk" | "phone"; after: number; done: (message: { n: number; body: unknown } | null) => void }> = [];

  function push(message: Signal): void {
    const entry = { n: ++seq, role: message.from === "desk" ? "phone" as const : "desk" as const, body: message.body };
    log.push(entry);
    if (log.length > 80) log.shift();
    for (const waiter of [...waiting]) {
      if (waiter.role === entry.role && waiter.after < entry.n) {
        waiting.splice(waiting.indexOf(waiter), 1);
        waiter.done(entry);
      }
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type");
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    try {
      if (req.method === "GET" && url.pathname === "/wire.js") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
        res.end(wire);
        return;
      }
      if (req.method === "GET" && url.pathname === `/p/${token}`) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(page);
        return;
      }
      if (url.pathname === "/session") {
        if (!loopback(req.socket.remoteAddress)) {
          res.writeHead(403).end("The session card is only on this computer.");
          return;
        }
        const link = `http://${advertise}:${listeningPort()}/p/${token}`;
        const qr = await QRCode.toString(link, { type: "svg", margin: 1, width: 196 });
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
        res.end(JSON.stringify({ token, url: link, qr }));
        return;
      }
      if (url.pathname === `/signal/${token}`) {
        if (req.method === "POST") {
          const raw = await readBody(req, MAX_SIGNAL_BYTES);
          const message = JSON.parse(raw.toString("utf8")) as Signal;
          if (message.from !== "desk" && message.from !== "phone") throw new Error("bad role");
          if (!message.body || typeof message.body !== "object") throw new Error("bad signal");
          push(message);
          res.writeHead(204).end();
          return;
        }
        if (req.method === "GET") {
          const role = url.searchParams.get("role") === "phone" ? "phone" : "desk";
          const after = Number(url.searchParams.get("after") ?? 0);
          const queued = log.find((entry) => entry.role === role && entry.n > after);
          if (queued) {
            json(res, queued);
            return;
          }
          const timer = setTimeout(() => finish(null), 20_000);
          const finish = (message: { n: number; body: unknown } | null) => {
            clearTimeout(timer);
            if (!res.writableEnded) json(res, message);
          };
          waiting.push({ role, after, done: finish });
          req.on("close", () => {
            const index = waiting.findIndex((item) => item.done === finish);
            if (index >= 0) waiting.splice(index, 1);
          });
          return;
        }
      }
      res.writeHead(404).end("Not found");
    } catch {
      if (!res.headersSent) res.writeHead(400).end("Bad request");
    }
  });

  function listeningPort(): number {
    const address = server.address();
    return address && typeof address === "object" ? address.port : options?.port ?? PHONE_LINK_PORT;
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options?.port ?? PHONE_LINK_PORT, "0.0.0.0", () => resolve());
  });

  const url = `http://${advertise}:${listeningPort()}/p/${token}`;
  return {
    port: listeningPort(),
    token,
    url,
    close: () => new Promise((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

function json(res: ServerResponse, body: unknown): void {
  res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body));
}

function phonePage(token: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Send to Cobble</title>
<style>
  body { margin: 0; background: #120C0E; color: #EAE0CC; font: 16px -apple-system, system-ui, sans-serif; }
  main { padding: 20px; max-width: 32rem; }
  button, input { font: inherit; }
  button { background: #EC8E2D; color: #120C0E; border: 0; border-radius: 8px; padding: 12px 16px; font-weight: 650; }
  progress { width: 100%; height: 10px; }
  p { color: rgb(234 224 204 / 0.78); }
</style>
<main>
  <h1>Send to Cobble</h1>
  <p>Videos stay on this network. Nothing is uploaded.</p>
  <input id="files" type="file" accept="video/*,audio/*,image/*" multiple />
  <p id="status">Choose videos from this phone.</p>
  <progress id="bar" value="0" max="1" hidden></progress>
</main>
<script type="module">
import { CHUNK_BYTES, PIPELINE, encodeChunk } from "/wire.js";
const token = ${JSON.stringify(token)};
const status = document.querySelector("#status");
const bar = document.querySelector("#bar");
const files = document.querySelector("#files");
const pc = new RTCPeerConnection({ iceServers: [] });
const channel = pc.createDataChannel("files");
channel.binaryType = "arraybuffer";
const acked = new Map();
const waiters = new Map();
function sendSignal(body) {
  return fetch("/signal/" + token, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: "phone", body }) });
}
pc.onicecandidate = (event) => { if (event.candidate) void sendSignal({ kind: "ice", candidate: event.candidate.toJSON() }); };
channel.onmessage = (event) => {
  if (typeof event.data !== "string") return;
  const message = JSON.parse(event.data);
  if (message.type === "ack") {
    acked.set(message.id, message.offset);
    const left = [];
    for (const waiter of waiters.get(message.id) ?? []) {
      if (message.offset >= waiter.target) waiter.resolve(message.offset);
      else left.push(waiter);
    }
    waiters.set(message.id, left);
  }
};
let queue = [];
let pumping = false;
files.onchange = () => { queue = [...files.files]; void pump(); };
channel.onopen = () => { status.textContent = "Connected. Choose videos if you have not."; void pump(); };
async function pump() {
  if (pumping || channel.readyState !== "open" || !queue.length) return;
  pumping = true;
  const list = queue;
  queue = [];
  const total = list.reduce((sum, file) => sum + file.size, 0);
  let done = 0;
  bar.hidden = false;
  for (const file of list) {
    const id = crypto.randomUUID();
    channel.send(JSON.stringify({ type: "file", id, name: file.name, size: file.size, mime: file.type || "application/octet-stream" }));
    let offset = await untilPresent(id);
    while (offset < file.size) {
      while (offset - (acked.get(id) ?? 0) >= PIPELINE * CHUNK_BYTES) await untilAck(id, (acked.get(id) ?? 0) + CHUNK_BYTES);
      const end = Math.min(file.size, offset + CHUNK_BYTES);
      channel.send(encodeChunk(id, offset, new Uint8Array(await file.slice(offset, end).arrayBuffer())));
      offset = end;
      bar.value = total ? (done + offset) / total : 1;
      status.textContent = file.name + " " + Math.round((100 * (done + Math.min(offset, file.size))) / total) + "%";
    }
    await untilAck(id, file.size);
    done += file.size;
  }
  status.textContent = "Sent. You can lock the phone.";
  pumping = false;
  if (queue.length) void pump();
}
function untilAck(id, target) {
  if ((acked.get(id) ?? -1) >= target) return Promise.resolve(acked.get(id));
  return new Promise((resolve) => {
    const list = waiters.get(id) ?? [];
    list.push({ target, resolve });
    waiters.set(id, list);
  });
}
function untilPresent(id) {
  return untilAck(id, 0);
}
const offer = await pc.createOffer();
await pc.setLocalDescription(offer);
await sendSignal({ kind: "offer", sdp: pc.localDescription });
let after = 0;
while (pc.connectionState !== "closed") {
  const response = await fetch("/signal/" + token + "?role=phone&after=" + after);
  const message = await response.json();
  if (!message || !message.body) continue;
  after = message.n;
  if (message.body.kind === "answer" && pc.signalingState !== "stable") {
    try { await pc.setRemoteDescription(message.body.sdp); } catch { /* a repeated answer is ignored */ }
  }
  if (message.body.kind === "ice" && message.body.candidate) {
    try { await pc.addIceCandidate(message.body.candidate); } catch { /* a late candidate is harmless */ }
  }
}
</script>`;
}
