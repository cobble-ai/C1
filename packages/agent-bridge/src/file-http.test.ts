import { mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { startBridgeHttp, type BridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";
import { checkMediaPath } from "./file-http";

const EDITOR = "http://localhost:5199";
const TOKEN = "file-test-token-0123456789abcdef";
const root = mkdtempSync(join(tmpdir(), "cobble-file-http-"));
const clip = join(root, "C276.MP4");
const secret = join(root, "keys.txt");
writeFileSync(clip, Buffer.alloc(1234, 7));
writeFileSync(secret, "not footage");
symlinkSync(secret, join(root, "sneaky.mov"));
mkdirSync(join(root, "folder.mov"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function get(port: number, path: string, token: string | null = TOKEN, origin?: string): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: `127.0.0.1:${port}`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}) };
    const sent = request({ host: "127.0.0.1", port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    sent.on("error", reject);
    sent.end();
  });
}

describe("media files for import_media", () => {
  let http: BridgeHttp | undefined;
  afterEach(async () => {
    await http?.close();
    http = undefined;
  });
  const listen = async () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);
    http = await startBridgeHttp({ port: 0, gate, relay: new EditorRelay(gate), editorOrigins: [EDITOR] });
    return http.port;
  };
  const at = (path: string) => `/file?path=${encodeURIComponent(path)}`;

  it("serves a media file to the paired editor, byte for byte, with its name", async () => {
    const port = await listen();
    const reply = await get(port, at(clip), TOKEN, EDITOR);
    expect(reply.status).toBe(200);
    expect(reply.body.length).toBe(1234);
    expect(reply.headers["x-file-name"]).toBe("C276.MP4");
    expect(reply.headers["access-control-allow-origin"]).toBe(EDITOR);
  });

  it("needs the pairing token and the editor's origin", async () => {
    const port = await listen();
    expect((await get(port, at(clip), null)).status).toBe(401);
    expect((await get(port, at(clip), "wrong-token-wrong-token-wrong-token")).status).toBe(401);
    expect((await get(port, at(clip), TOKEN, "https://evil.example")).status).toBe(403);
  });

  it("serves only picture and sound files: not documents, links to them, folders or relative paths", async () => {
    const port = await listen();
    expect((await get(port, at(secret))).status).toBe(403);
    expect((await get(port, at(join(root, "sneaky.mov")))).status).toBe(403);
    expect((await get(port, at(join(root, "folder.mov")))).status).toBe(403);
    expect((await get(port, at("C276.MP4"))).status).toBe(400);
    expect((await get(port, at(join(root, "missing.mov")))).status).toBe(404);
    expect(await checkMediaPath("/etc/passwd")).toMatchObject({ status: 403 });
  });
});
