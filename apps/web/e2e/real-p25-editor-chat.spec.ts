import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort, readBridgeToken } from "./cobble-bridge";
import { openEditor } from "./helpers";

/**
 * Prompt 25, part 0: the editor's chat with the real agent (prompt 24 used a stand-in there): one request that changes
 * the timeline, a Retry and an Edit. Never in the suite: needs COBBLE_REAL_P25_OUT, a folder outside the repo.
 */
const OUT = process.env.COBBLE_REAL_P25_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
test.skip(!OUT, "needs COBBLE_REAL_P25_OUT (a folder outside the repo)");

type Hook = { __openreelE2E: { project: { getState(): any } } };
const chat = (page: Page) => page.getByTestId("agent-panel");
const turns = (page: Page) => chat(page).getByTestId("agent-card");
const clips = (page: Page) => page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.timeline.tracks as Array<{ clips: Array<{ startTime: number; duration: number }> }>).flatMap((t) => t.clips).sort((a, b) => a.startTime - b.startTime).map((c) => [Math.round(c.startTime * 100) / 100, Math.round(c.duration * 100) / 100]));
async function hover(turn: Locator) {
  await turn.getByTestId("user-message").hover();
  return turn.getByTestId("message-actions");
}
const done = (page: Page) => expect(turns(page).last()).toHaveAttribute("data-state", "done", { timeout: 240_000 });

test("the editor's chat with the real agent: a change, Retry, Edit", async ({ page }) => {
  test.setTimeout(900_000);
  mkdirSync(OUT, { recursive: true });
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const token = await readBridgeToken(page, 60_000);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p25-"));
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs"), workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, "editor-raw.jsonl") } });
  const report: Record<string, unknown> = {};
  try {
    await expect(page.getByTestId("agent-bridge-chip").first()).toHaveAttribute("data-bridge", "paired", { timeout: 60_000 });
    await runs.check();
    await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, MODEL);
    const before = await clips(page);
    report.before = before;
    const box = chat(page).getByTestId("agent-panel-input");
    await box.fill("Split the clip at 1 second. Just that, nothing else.");
    await box.press("Enter");
    await done(page);
    const first = await clips(page);
    report.first = first;
    expect(first).toHaveLength(before.length + 1);
    expect(first[1][0]).toBeCloseTo(1, 1);
    // Retry: back to the checkpoint, and the same words again.
    await (await hover(turns(page).first())).getByTestId("message-retry").click();
    await expect.poll(() => clips(page)).toEqual(before);
    await done(page);
    report.retried = await clips(page);
    expect(report.retried).toEqual(first);
    await expect(turns(page).first().getByTestId("message-versions")).toContainText("2 / 2");
    // Edit: other words, from the same checkpoint.
    await (await hover(turns(page).first())).getByTestId("message-edit").click();
    await turns(page).first().getByTestId("message-edit-input").fill("Split the clip at 2 seconds. Just that, nothing else.");
    await turns(page).first().getByTestId("message-edit-send").click();
    await expect.poll(() => clips(page)).toEqual(before);
    await done(page);
    const edited = await clips(page);
    report.edited = edited;
    expect(edited).toHaveLength(before.length + 1);
    expect(edited[1][0]).toBeCloseTo(2, 1);
    // ‹ : the retried version's cut comes back.
    await turns(page).first().getByTestId("message-version-prev").click();
    await expect.poll(() => clips(page)).toEqual(first);
    report.replies = await chat(page).getByTestId("agent-card-result").allInnerTexts();
    await page.screenshot({ path: join(OUT, "editor-chat.png") });
    console.log("P25 EDITOR", JSON.stringify(report));
  } finally {
    writeFileSync(join(OUT, "editor-result.json"), JSON.stringify(report, null, 2));
    runs.stopAll();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
