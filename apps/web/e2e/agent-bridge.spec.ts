import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { startBridgeHttp, type BridgeHttp } from "../../../packages/agent-bridge/src/http";
import { openEditor } from "./helpers";
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/**
 * A scripted MCP client against a headless editor: every tool, undo, a wrong token,
 * a second client, and the tab closing while a call is in flight.
 */

function verdict(text: string): string {
  const line = text.trim();
  const match = /^(Done|Not done|Can't tell)\b/.exec(line);
  if (!match) throw new Error(`No verdict in: ${line.slice(0, 400)}`);
  return match[1];
}

class Mcp {
  private id = 0;
  constructor(private readonly url: string, private readonly token: string) {}

  async call(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method: "tools/call", params: { name, arguments: args } }),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 300)}`);
    const data = body.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    const parsed = JSON.parse(data) as { result?: { content?: Array<{ type: string; text?: string }> }; error?: { message?: string } };
    if (parsed.error) throw new Error(parsed.error.message ?? "MCP error");
    return (parsed.result?.content ?? []).map((part) => part.text ?? "").join("\n");
  }
}

test("a scripted MCP client drives the headless editor", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);

  const chip = page.getByTestId("agent-bridge-chip");
  await expect(chip).toBeVisible();
  const token = (await chip.locator("code").first().textContent() ?? "").trim();
  expect(token.length).toBeGreaterThanOrEqual(16);

  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  let http: BridgeHttp | undefined;
  try {
    http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
    await expect(chip).toContainText("Paired", { timeout: 15_000 });

    const wrong = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer not-the-token-0123456789", "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(wrong.status).toBe(401);

    const second = new WebSocket(`ws://127.0.0.1:${port}/editor`);
    const refused = new Promise<string>((resolve, reject) => {
      second.addEventListener("message", (event) => resolve(String(event.data)));
      second.addEventListener("error", () => reject(new Error("second editor socket failed")));
    });
    await new Promise<void>((resolve, reject) => {
      second.addEventListener("open", () => resolve());
      second.addEventListener("error", () => reject(new Error("second editor socket failed")));
    });
    second.send(JSON.stringify({ type: "hello", token }));
    expect(JSON.parse(await refused).reason).toBe("used");
    second.close();

    const mcp = new Mcp(`http://127.0.0.1:${port}/mcp`, token);
    const other = new Mcp(`http://127.0.0.1:${port}/mcp`, token);

    const project = await mcp.call("read_project");
    expect(project).toMatch(/Project/);
    const timeline = await mcp.call("read_timeline");
    expect(timeline).toMatch(/Clip /);
    const clipId = /Clip (\S+) media (\S+)/.exec(timeline);
    const trackId = /Track (\S+)/.exec(timeline);
    expect(clipId && trackId).toBeTruthy();
    const media = await mcp.call("read_media");
    expect(media).toMatch(clipId![2]);
    expect(await mcp.call("read_transcript")).toMatch(/transcript|caption|No word/i);
    // Every clip with sound is transcribed on its own now, so read_takes may say it is still at it.
    expect(await mcp.call("read_takes")).toMatch(/speech takes|Recording|Voice-over|Line |is transcribing/);
    const frames = await mcp.call("read_frames", { times: [0.2] });
    expect(frames).toMatch(/Frame at/);
    expect(await other.call("what_can_you_do")).toMatch(/connected to the open Cobble/);

    const volume = await mcp.call("edit_volume", { clipId: clipId![1], volume: 0.4 });
    expect(verdict(volume)).toBe("Done");
    expect(await mcp.call("read_timeline")).toMatch(/volume 0\.4/);
    expect(verdict(await mcp.call("undo"))).toBe("Done");
    expect(await mcp.call("read_timeline")).not.toMatch(/volume 0\.4/);
    expect(verdict(await mcp.call("redo"))).toBe("Done");
    expect(await mcp.call("read_timeline")).toMatch(/volume 0\.4/);
    expect(verdict(await mcp.call("undo"))).toBe("Done");

    const edits: Array<[string, Record<string, unknown>]> = [
      ["edit_speed", { clipId: clipId![1], speed: 1.25 }],
      ["edit_trim", { clipId: clipId![1], outPoint: 2 }],
      ["edit_split", { clipId: clipId![1], time: 1 }],
      ["edit_reorder", { clipId: clipId![1], startTime: 0.5 }],
      ["edit_add_overlay", { kind: "text", trackId: trackId![1], startTime: 0.2, text: "Hello", duration: 2 }],
      ["edit_add_clip", { mediaId: clipId![2], trackId: trackId![1], startTime: 4, duration: 1 }],
      ["edit_captions", { style: "bold", wordsPerCaption: 3 }],
      ["edit_cut", { ranges: [{ start: 0.2, end: 0.4 }] }],
      ["edit_keep", { ranges: [{ start: 0, end: 1.5 }] }],
      ["play_range", { start: 0.1, end: 0.8 }],
      ["export_project", {}],
    ];
    for (const [name, args] of edits) {
      const text = await mcp.call(name, args);
      expect(verdict(text), name).toMatch(/Done|Not done|Can't tell/);
    }
    // A new project has only Main: naming B-roll makes that track, above Main, in the same undo step.
    expect(await mcp.call("read_timeline")).not.toMatch(/“B-roll”/);
    expect(verdict(await mcp.call("edit_add_clip", { mediaId: clipId![2], trackId: "B-roll", startTime: 0, duration: 1 }))).toBe("Done");
    expect(await mcp.call("read_timeline")).toMatch(/Track \S+ “B-roll” \(video\)/);
    // A video file with sound on Music goes on as its sound only (prompt 10, failure 1).
    expect(verdict(await mcp.call("edit_add_clip", { mediaId: clipId![2], trackId: "Music", startTime: 0, duration: 1 }))).toBe("Done");
    expect(await mcp.call("read_timeline")).toMatch(/Track \S+ “Music” \(audio\)/);
    const overlay = /Text (\S+)/.exec(await mcp.call("read_timeline"));
    if (overlay) {
      expect(verdict(await mcp.call("edit_text", { clipId: overlay[1], text: "Hello there" }))).toMatch(/Done|Not done/);
    }
    expect(verdict(await mcp.call("edit_delete", { clipIds: [clipId![1]], ripple: false }))).toMatch(/Done|Not done|Can't tell/);

    const closing = mcp.call("read_frames", { times: [0, 0.5, 1, 1.5] });
    await page.close();
    const dropped = await closing;
    expect(dropped).toMatch(/disconnected|not paired|Can't tell|Not done/i);
  } finally {
    await http?.close();
  }
});
