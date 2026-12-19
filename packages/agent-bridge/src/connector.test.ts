import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createConnector, NOT_RUNNING } from "./connector";
import { startBridgeHttp, type BridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";
import { installedSkills, readSession, SKILL_NAME, writeSession } from "./session-file";

const TOKEN = "a".repeat(48);
let dir = "";
let file = "";
let http: BridgeHttp | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cobble-"));
  file = join(dir, "session.json");
});
afterEach(async () => {
  await http?.close();
  http = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function companion(token = TOKEN) {
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  http = await startBridgeHttp({ port: 0, gate, relay, editorOrigins: ["http://localhost:5173"] });
  writeSession(file, { token, bridgePort: http.port, editorUrl: "http://localhost:5173/", pid: process.pid });
  return { gate, relay };
}

/** A stand-in for the editor tab. Answers each call with its name and turn. */
async function editor(token = TOKEN): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${http!.port}/editor`, { origin: "http://localhost:5173" });
  await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
  ws.on("message", (data) => {
    const message = JSON.parse(String(data)) as { type: string; id: string; tool: string; turn: string };
    if (message.type === "call") ws.send(JSON.stringify({ type: "result", id: message.id, text: `Done. ${message.tool} ${message.turn}` }));
  });
  const paired = new Promise<void>((resolve) => ws.on("message", (data) => { if (String(data).includes("\"paired\"")) resolve(); }));
  ws.send(JSON.stringify({ type: "hello", token }));
  await paired;
  return ws;
}

describe("what an agent starts", () => {
  it("says how to start Cobble when it is not running", async () => {
    const result = await createConnector(file).call("read_project", {});
    expect(result).toEqual({ text: NOT_RUNNING, isError: true });
  });

  it("finds a Cobble that was started after it, and passes the call on", async () => {
    const connector = createConnector(file);
    await connector.hello("Claude Code");
    await companion();
    const ws = await editor();
    expect((await connector.call("read_project", {})).text).toMatch(/^Done\. read_project/);
    ws.close();
  });

  it("is counted while it is there, by name", async () => {
    const { relay } = await companion();
    const ws = await editor();
    const seen: string[][] = [];
    ws.on("message", (data) => {
      const message = JSON.parse(String(data)) as { type: string; agents?: string[] };
      if (message.type === "status") seen.push(message.agents ?? []);
    });
    const connector = createConnector(file);
    await connector.hello("Claude Code");
    await vi.waitFor(() => expect(seen.at(-1)).toEqual(["Claude Code"]));
    await connector.goodbye();
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([]));
    expect(relay).toBeDefined();
    ws.close();
  });

  it("gives each agent its own request, so helpers do not share an undo step", async () => {
    await companion();
    const ws = await editor();
    const [one, two] = [createConnector(file), createConnector(file)];
    const turn = (result: { text: string }) => result.text.split(" ").at(-1);
    const a = turn(await one.call("read_project", {}));
    const b = turn(await two.call("read_project", {}));
    const c = turn(await one.call("read_project", {}));
    expect(a).toBe(c);
    expect(a).not.toBe(b);
    ws.close();
  });

  it("is refused with the wrong token", async () => {
    await companion();
    writeSession(file, { ...readSession(file)!, token: "b".repeat(48) });
    expect((await createConnector(file).call("read_project", {})).isError).toBe(true);
  });
});

describe("the session file", () => {
  it("can be read by this user only", () => {
    writeSession(file, { token: TOKEN, bridgePort: 1, editorUrl: "x", pid: 1 });
    // Windows has no POSIX modes (the file is in the user's own folder there).
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readSession(file)?.token).toBe(TOKEN);
  });

  it("is ignored when it is not one", () => {
    writeFileSync(file, "{}");
    expect(readSession(file)).toBeNull();
  });

  it("finds the playbook where each agent keeps skills", () => {
    expect(installedSkills(dir)).toEqual([]);
    const place = join(dir, ".agents", "skills", SKILL_NAME);
    mkdirSync(place, { recursive: true });
    writeFileSync(join(place, "SKILL.md"), "x");
    expect(installedSkills(dir)).toEqual(["Codex"]);
  });
});

describe("a new token while a tab is paired", () => {
  it("keeps the tab, and lets it come back", () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);
    expect(gate.claim(TOKEN).ok).toBe(true);
    gate.rotate("c".repeat(48));
    expect(gate.claim("c".repeat(48)).ok).toBe(false); // one tab at a time
    gate.release();
    expect(gate.claim(TOKEN).ok).toBe(false);
    expect(gate.claim("c".repeat(48)).ok).toBe(true);
  });
});
