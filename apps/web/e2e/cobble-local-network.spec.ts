import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startBridgeHttp, type BridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { SpeechEngine } from "../../../packages/agent-bridge/src/speech-engine";

/**
 * public/local-network-test.html against the real companion code. Served here from localhost, so it shows the page's
 * logic and the companion's checks. Whether a page on a public HTTPS address gets through each browser's local
 * network rules is a manual check (DEPLOY.md), because that needs a real hosted address.
 */
const TOKEN = "lnt-test-token-0123456789abcdef";
const dirs: string[] = [];
test.afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

async function companion(origins: string[]): Promise<BridgeHttp> {
  const root = mkdtempSync(join(tmpdir(), "cobble-lnt-"));
  dirs.push(root);
  mkdirSync(join(root, "models"));
  writeFileSync(join(root, "models", "m.bin"), "abcd");
  const speech = new SpeechEngine({ root, env: { COBBLE_MODEL_DIR: join(root, "models") }, model: { name: "m.bin", url: "http://127.0.0.1:1/", bytes: 4, sha1: "x" }, whisperCli: "/bin/false" });
  const gate = new PairingGate();
  gate.arm(TOKEN);
  return startBridgeHttp({ port: 0, gate, relay: new EditorRelay(gate), editorOrigins: origins, speech });
}

async function check(page: Page, port: number, token: string): Promise<string> {
  await page.locator("#port").fill(String(port));
  await page.locator("#token").fill(token);
  await page.getByRole("button", { name: "Check" }).click();
  const result = page.locator("#result");
  await expect(result).toHaveAttribute("data-outcome", /reached/);
  return (await result.textContent()) ?? "";
}

test("the local network test page reaches the companion with the token, and says why when it cannot", async ({ page }) => {
  await page.goto("/local-network-test.html");
  const origin = new URL(page.url()).origin;
  const allowed = await companion([origin]);
  const other = await companion(["https://app.cobble.example"]);
  try {
    expect(await check(page, allowed.port, TOKEN)).toMatch(/Reached the companion at http:\/\/127\.0\.0\.1:\d+, with the token\./);
    expect(await check(page, allowed.port, "wrong-token-0123456789abcdef")).toMatch(/said the pairing token is wrong or missing/);
    expect(await check(page, other.port, TOKEN)).toMatch(/running, but it refused this page's address\..*COBBLE_EDITOR_ORIGIN=http:\/\/localhost/);
    await other.close();
    expect(await check(page, other.port, TOKEN)).toMatch(/Nothing could be reached/);
  } finally {
    await allowed.close();
    await other.close().catch(() => undefined);
  }
});
