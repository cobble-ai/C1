import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { startBridgeHttp, type BridgeHttp } from "../../../packages/agent-bridge/src/http";
import { openEditor, readState } from "./helpers";

/**
 * The bugs from the first real cut, through the bridge in a browser.
 * The server binds a free port. It does not use 47321 and it does not stop another process.
 */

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
      signal: AbortSignal.timeout(20_000),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 400)}`);
    const data = body.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    const parsed = JSON.parse(data) as { result?: { content?: Array<{ type: string; text?: string }> }; error?: { message?: string } };
    if (parsed.error) throw new Error(parsed.error.message ?? "MCP error");
    return (parsed.result?.content ?? []).map((part) => part.text ?? "").join("\n");
  }
}

function clipLine(timeline: string): { id: string; duration: number } {
  const match = /Clip (\S+) media \S+ .* for (\d+(?:\.\d+)?)s/.exec(timeline);
  if (!match) throw new Error(`no clip in: ${timeline.slice(0, 300)}`);
  return { id: match[1], duration: Number(match[2]) };
}

test("switching version changes the timeline the bridge reads", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const chip = page.getByTestId("agent-bridge-chip");
  await expect(chip).toBeVisible();
  const token = (await chip.locator("code").first().textContent() ?? "").trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  let http: BridgeHttp | undefined;
  try {
    http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
    await expect(chip).toContainText("Paired", { timeout: 15_000 });
    const mcp = new Mcp(`http://127.0.0.1:${port}/mcp`, token);
    const before = await mcp.call("read_timeline");
    const clip = clipLine(before);
    expect(await mcp.call("create_version", { name: "Shorter" })).toMatch(/^Done/);
    const trimmed = await mcp.call("edit_trim", { clipId: clip.id, outPoint: Math.max(0.4, clip.duration / 2) });
    expect(trimmed).toMatch(/^Done/);
    const onShorter = clipLine(await mcp.call("read_timeline")).duration;
    expect(onShorter).toBeLessThan(clip.duration - 0.2);
    expect(await mcp.call("switch_version", { versionId: "v1" })).toMatch(/^Done/);
    const restored = clipLine(await mcp.call("read_timeline")).duration;
    expect(restored).toBeGreaterThan(onShorter + 0.2);
    expect(await mcp.call("switch_version", { versionId: "v2" })).toMatch(/^Done/);
    expect(clipLine(await mcp.call("read_timeline")).duration).toBeLessThan(clip.duration - 0.2);
    const exported = await mcp.call("export_versions", { versionIds: ["v1", "v2"] });
    expect(exported).toMatch(/v1/);
    expect(exported).toMatch(/v2/);
  } finally {
    await Promise.race([http?.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});

test("an opening line is on screen in its own version only, and the clips do not move", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const chip = page.getByTestId("agent-bridge-chip");
  await expect(chip).toBeVisible();
  const token = (await chip.locator("code").innerText()).trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  let http: BridgeHttp | undefined;
  const titles = () => page.evaluate(() => {
    const hook = (window as unknown as { __openreelE2E: { project: { getState(): { project: { textClips?: Array<{ text: string; startTime: number }> } } } } }).__openreelE2E;
    return (hook.project.getState().project.textClips ?? []).map((clip) => `${clip.text}@${clip.startTime}`);
  });
  try {
    http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
    await expect(chip).toContainText("Paired", { timeout: 15_000 });
    const mcp = new Mcp(`http://127.0.0.1:${port}/mcp`, token);
    const clip = clipLine(await mcp.call("read_timeline"));
    expect(await mcp.call("create_version", { name: "Question hook" })).toMatch(/^Done/);
    expect(await mcp.call("edit_opening", { opening: "Why is this so loud?" })).toMatch(/^Done.*shown as a title/);
    expect(await titles()).toEqual(["Why is this so loud?@0"]);
    expect(clipLine(await mcp.call("read_timeline"))).toEqual(clip);
    expect(await mcp.call("switch_version", { versionId: "v1" })).toMatch(/^Done/);
    expect(await titles()).toEqual([]);
    expect(await mcp.call("edit_opening", { opening: "Three things I learned." })).toMatch(/^Done/);
    expect(await mcp.call("switch_version", { versionId: "v2" })).toMatch(/^Done/);
    expect(await titles()).toEqual(["Why is this so loud?@0"]);
    expect(await mcp.call("switch_version", { versionId: "v1" })).toMatch(/^Done/);
    expect(await titles()).toEqual(["Three things I learned.@0"]);
  } finally {
    await Promise.race([http?.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});

test("one agent request is one undo, and an overlay cannot see the page", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const chip = page.getByTestId("agent-bridge-chip");
  const token = (await chip.locator("code").first().textContent() ?? "").trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  let http: BridgeHttp | undefined;
  try {
    http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
    await expect(chip).toContainText("Paired", { timeout: 15_000 });
    const mcp = new Mcp(`http://127.0.0.1:${port}/mcp`, token);
    const timeline = await mcp.call("read_timeline");
    const clip = clipLine(timeline);
    const started = (await readState(page)).historyLength;
    expect(await mcp.call("edit_volume", { clipId: clip.id, volume: 0.2 })).toMatch(/^Done/);
    expect(await mcp.call("edit_speed", { clipId: clip.id, speed: 1.25 })).toMatch(/^Done/);
    await page.waitForTimeout(2_000);
    expect(await mcp.call("undo")).toMatch(/^Done/);
    const after = await readState(page);
    expect(after.historyLength).toBe(started);
    expect(after.tracks.flatMap((track) => track.clips).find((item) => item.id === clip.id)?.speed ?? 1).toBe(1);

    // The sandbox returns pixels only, so the overlay answers by failing: it throws if it can see the page.
    const placed = await mcp.call("create_code_overlay", {
      start: 0,
      duration: 2,
      code: "function (t) { if (typeof document !== 'undefined' || typeof fetch !== 'undefined' || typeof window !== 'undefined') throw new Error('can see the page'); return '<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>'; }",
    });
    expect(placed).toMatch(/^Done/);
    const id = /Placed (\S+)/.exec(placed)?.[1];
    const frame = await mcp.call("render_overlay_frames", { id, times: [0.2, 1.5] });
    expect(frame).not.toMatch(/failed|can see the page/);
    expect(frame).toContain("Overlay at 0.2s");
  } finally {
    await Promise.race([http?.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
