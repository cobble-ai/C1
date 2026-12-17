import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { startBridgeHttp, type BridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";
import { SpeechEngine } from "./speech-engine";

const EDITOR = "http://localhost:5199";
const FAKE_CLI = fileURLToPath(new URL("./fixtures/fake-whisper-cli.mjs", import.meta.url));
const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

async function listen(withModel = true): Promise<BridgeHttp> {
  const root = mkdtempSync(join(tmpdir(), "cobble-speech-http-"));
  temps.push(root);
  const models = join(root, "models");
  mkdirSync(models);
  if (withModel) writeFileSync(join(models, "m.bin"), "abcd");
  const speech = new SpeechEngine({ root, env: { COBBLE_MODEL_DIR: models }, model: { name: "m.bin", url: "http://127.0.0.1:1/", bytes: 4, sha1: "x" }, whisperCli: FAKE_CLI });
  const gate = new PairingGate();
  gate.arm(TOKEN);
  return startBridgeHttp({ port: 0, gate, relay: new EditorRelay(gate), editorOrigins: [EDITOR], speech });
}

const TOKEN = "speech-test-token-0123456789abcdef";

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
function call(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: Buffer): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port, path, method, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${TOKEN}`, ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
    });
    sent.on("error", reject);
    sent.end(body);
  });
}
/** Sound with a gap every 100 ms: loud enough that no word counts as invented over silence. */
const pcm = (seconds: number) => {
  const samples = new Int16Array(Math.round(seconds * 16000));
  for (let i = 0; i < samples.length; i += 1) samples[i] = i % 1600 < 800 ? Math.round(Math.sin(i / 8) * 8000) : 0;
  return Buffer.from(samples.buffer);
};
const octet = { "content-type": "application/octet-stream" };
const lines = (body: string) => body.trim().split("\n").map((line) => JSON.parse(line));

describe("speech routes", () => {
  let http: BridgeHttp | undefined;
  afterEach(async () => {
    await http?.close();
    http = undefined;
    delete process.env.FAKE_WHISPER_MODE;
    delete process.env.FAKE_WHISPER_LOG;
  });

  it("GET /speech answers the editor with CORS, and a program without", async () => {
    http = await listen();
    const fromEditor = await call(http.port, "GET", "/speech", { origin: EDITOR });
    expect(fromEditor.status).toBe(200);
    expect(fromEditor.headers["access-control-allow-origin"]).toBe(EDITOR);
    expect(JSON.parse(fromEditor.body)).toMatchObject({ ready: true, engine: "whisper.cpp 1.9.6", model: { name: "m.bin", bytes: 4, present: true, downloading: false } });
    const fromProgram = await call(http.port, "GET", "/speech");
    expect(fromProgram.status).toBe(200);
    expect(fromProgram.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("needs the pairing token on every speech route, like the rest of the bridge; only the preflight goes without", async () => {
    http = await listen();
    for (const [method, path] of [["GET", "/speech"], ["POST", "/speech/prepare"], ["POST", "/speech/transcribe"]]) {
      const body = method === "POST" ? pcm(1) : undefined;
      const none = await call(http.port, method, path, { origin: EDITOR, authorization: "", ...octet }, body);
      expect(none.status, `${method} ${path} with no token`).toBe(401);
      expect(none.headers["access-control-allow-origin"]).toBe(EDITOR);
      // Shareable as a bare answer, so a page can tell "refused" from "not running"; the body stays unreadable.
      expect(none.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    }
    // A wrong token counts toward the gate's lockout (five guesses), so try one.
    const wrong = await call(http.port, "GET", "/speech", { authorization: "Bearer not-the-token-0123456789abcdef" });
    expect(wrong.status).toBe(401);
    const preflight = await call(http.port, "OPTIONS", "/speech/transcribe", { origin: EDITOR, authorization: "", "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" });
    expect(preflight.status).toBe(204);
    expect(String(preflight.headers["access-control-allow-headers"])).toMatch(/authorization/);
  });

  it("refuses other origins, a wrong Host, and their preflights", async () => {
    http = await listen();
    for (const [method, path] of [["GET", "/speech"], ["POST", "/speech/prepare"], ["POST", "/speech/transcribe"], ["OPTIONS", "/speech/transcribe"]]) {
      const evil = await call(http.port, method, path, { origin: "https://evil.example", ...octet }, method === "POST" ? pcm(1) : undefined);
      expect(evil.status, `${method} ${path}`).toBe(403);
      expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
    }
    const rebind = await call(http.port, "GET", "/speech", { host: `evil.example:${http.port}`, origin: EDITOR });
    expect(rebind.status).toBe(403);
    const nullOrigin = await call(http.port, "POST", "/speech/transcribe", { origin: "null", ...octet }, pcm(1));
    expect(nullOrigin.status).toBe(403);
  });

  it("answers the editor's preflight", async () => {
    http = await listen();
    const preflight = await call(http.port, "OPTIONS", "/speech/transcribe", {
      origin: EDITOR,
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
      "access-control-request-private-network": "true",
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(EDITOR);
    expect(preflight.headers["access-control-allow-methods"]).toContain("POST");
    expect(preflight.headers["access-control-allow-headers"]).toBe("content-type, authorization");
    expect(preflight.headers["access-control-allow-private-network"]).toBe("true");
  });

  it("leaves /mcp behind its pairing token", async () => {
    http = await listen();
    const mcp = await call(http.port, "POST", "/mcp", { authorization: "", "content-type": "application/json", accept: "application/json, text/event-stream" }, Buffer.from("{}"));
    expect(mcp.status).toBe(401);
  });

  it("POST /speech/prepare returns the same status", async () => {
    http = await listen();
    const reply = await call(http.port, "POST", "/speech/prepare", { origin: EDITOR });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toMatchObject({ ready: true, model: { present: true } });
  });

  it("POST /speech/transcribe streams progress then words", async () => {
    http = await listen();
    const reply = await call(http.port, "POST", "/speech/transcribe?language=en", { origin: EDITOR, ...octet }, pcm(10));
    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toBe("application/x-ndjson");
    expect(reply.headers["access-control-allow-origin"]).toBe(EDITOR);
    const out = lines(reply.body);
    expect(out.slice(0, -1).every((line) => line.type === "progress")).toBe(true);
    // The engine's own progress, then a second pass over stretches the first left bare (speech-engine.ts).
    const fractions = out.slice(0, -1).map((line) => line.fraction);
    expect(fractions.slice(0, 4)).toEqual([0, 0.045, 0.36, 0.72]);
    expect(fractions.at(-1)).toBe(1);
    for (let i = 1; i < fractions.length; i += 1) expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
    const result = out.at(-1);
    expect(result).toMatchObject({ type: "result", engine: "whisper.cpp 1.9.6" });
    expect(result.words[0]).toEqual({ text: "I", start: 0.5, end: expect.any(Number) });
    expect(typeof result.seconds).toBe("number");
  });

  it("sends plain-word errors", async () => {
    http = await listen(false);
    const noModel = lines((await call(http.port, "POST", "/speech/transcribe", octet, pcm(1))).body).at(-1);
    expect(noModel).toMatchObject({ type: "error", message: expect.stringMatching(/still downloading/) });
    await http.close();
    http = await listen();
    const empty = lines((await call(http.port, "POST", "/speech/transcribe", octet, Buffer.alloc(0))).body).at(-1);
    expect(empty).toMatchObject({ type: "error", message: expect.stringMatching(/no audio/) });
    const wrongType = await call(http.port, "POST", "/speech/transcribe", { "content-type": "application/json" }, Buffer.from("{}"));
    expect(wrongType.status).toBe(415);
    const tooLong = await call(http.port, "POST", "/speech/transcribe", { ...octet, "content-length": String(2.5 * 3600 * 32000 + 2) });
    expect(tooLong.status).toBe(413);
    const get = await call(http.port, "GET", "/speech/transcribe");
    expect(get.status).toBe(405);
  });

  it("cancels the job when the page goes away", async () => {
    http = await listen();
    const log = join(temps[temps.length - 1], "log.ndjson");
    process.env.FAKE_WHISPER_LOG = log;
    process.env.FAKE_WHISPER_MODE = "slow";
    const port = http.port;
    await new Promise<void>((resolve) => {
      const sent = request({ host: "127.0.0.1", port, path: "/speech/transcribe", method: "POST", headers: { ...octet, authorization: `Bearer ${TOKEN}` } }, (res) => {
        res.on("data", (chunk: Buffer) => {
          // The engine is running (its first progress line): hang up.
          if (!String(chunk).includes("0.045")) return;
          sent.destroy();
          resolve();
        });
      });
      sent.on("error", () => undefined);
      sent.end(pcm(2));
    });
    let run: { pid: number; args: string[] } | undefined;
    for (let i = 0; i < 50 && !run; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      if (existsSync(log)) run = JSON.parse(readFileSync(log, "utf8").trim().split("\n")[0]);
    }
    expect(run).toBeDefined();
    let alive = true;
    for (let i = 0; i < 50 && alive; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      try {
        process.kill(run!.pid, 0);
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
    // The next job is not stuck behind it.
    delete process.env.FAKE_WHISPER_MODE;
    const next = lines((await call(port, "POST", "/speech/transcribe", octet, pcm(1))).body).at(-1);
    expect(next.type).toBe("result");
  });
});
