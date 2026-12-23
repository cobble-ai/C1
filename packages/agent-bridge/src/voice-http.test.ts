import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { startBridgeHttp, type BridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";
import { installedVoices, offeredVoices, type VoiceDeps } from "./voice-http";

const EDITOR = "http://localhost:5199";
const TOKEN = "voice-test-token-0123456789abcdef";
const LISTING = [
  "Albert              en_US    # Hello! My name is Albert.",
  "Daniel              en_GB    # Hello! My name is Daniel.",
  "Karen               en_AU    # Hello! My name is Karen.",
  "Samantha            en_US    # Hello! My name is Samantha.",
  "Eddy (English (UK)) en_GB    # Hello! My name is Eddy.",
].join("\n");

function fakeDeps(platform: NodeJS.Platform = "darwin"): VoiceDeps & { read: string[] } {
  const read: string[] = [];
  return {
    platform,
    read,
    listVoices: async () => LISTING,
    speak: async (voice, textFile, out) => {
      read.push(`${voice}:${readFileSync(textFile, "utf8")}`);
      writeFileSync(out, Buffer.from("RIFF0000WAVEfake"));
    },
  };
}

let server: BridgeHttp | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

async function listen(voice?: VoiceDeps): Promise<BridgeHttp> {
  const gate = new PairingGate();
  gate.arm(TOKEN);
  server = await startBridgeHttp({ port: 0, gate, relay: new EditorRelay(gate), editorOrigins: [EDITOR], voice });
  return server;
}

function call(port: number, method: string, path: string, body?: unknown, token = TOKEN): Promise<{ status: number; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: `127.0.0.1:${port}`, origin: EDITOR, "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    const sent = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let text = "";
      res.setEncoding("latin1");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body: text }));
    });
    sent.on("error", reject);
    sent.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

describe("the radio edit's voices (prompt 23)", () => {
  it("reads the installed voices from say's list and offers at most three, in order", async () => {
    expect([...installedVoices(LISTING)]).toEqual(["Albert", "Daniel", "Karen", "Samantha", "Eddy (English (UK))"]);
    expect((await offeredVoices(fakeDeps())).map((v) => v.id)).toEqual(["Samantha", "Daniel", "Karen"]);
    expect(await offeredVoices(fakeDeps("linux"))).toEqual([]);
  });

  it("serves the voices and a line read aloud, behind the pairing token", async () => {
    const deps = fakeDeps();
    const { port } = await listen(deps);
    expect((await call(port, "GET", "/voice", undefined, "")).status).toBe(401);
    const list = await call(port, "GET", "/voice");
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body).voices.map((v: { id: string }) => v.id)).toEqual(["Samantha", "Daniel", "Karen"]);
    const said = await call(port, "POST", "/voice/say", { text: "--help me", voice: "Daniel" });
    expect(said.status).toBe(200);
    expect(said.type).toBe("audio/wav");
    expect(said.body.startsWith("RIFF")).toBe(true);
    // The words went in a file, never as an option.
    expect(deps.read).toEqual(["Daniel:--help me"]);
  });

  it("refuses an unknown voice, empty or long text, and is off unless asked for", async () => {
    const { port } = await listen(fakeDeps());
    expect((await call(port, "POST", "/voice/say", { text: "Hi", voice: "Albert" })).status).toBe(400);
    expect((await call(port, "POST", "/voice/say", { text: " ", voice: "Daniel" })).status).toBe(400);
    expect((await call(port, "POST", "/voice/say", { text: "a".repeat(2001), voice: "Daniel" })).status).toBe(400);
    await server?.close();
    const off = await listen();
    expect((await call(off.port, "GET", "/voice")).status).toBe(404);
  });
});
