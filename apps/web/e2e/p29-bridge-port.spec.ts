import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Prompt 29: yesterday's bridge window is still open (or `pnpm cobble` runs), so the usual port is taken. The new
 * bridge starts on the next one and the page finds it, with the same command. Hosted behaviour, so run with
 *   VITE_COBBLE_HOSTED=1 OPENREEL_E2E_PORT=<free port> npx playwright test p29-bridge-port
 * It only starts and stops its own bridges: whatever else is on those ports is left alone.
 */
test.skip(process.env.VITE_COBBLE_HOSTED !== "1", "needs the hosted build (VITE_COBBLE_HOSTED=1)");

const dir = mkdtempSync(join(tmpdir(), "cobble-port-"));
const file = join(dir, "cobble-bridge.mjs");
const running: ChildProcess[] = [];

test.beforeAll(() => {
  const built = spawnSync(process.execPath, [resolve("../../scripts/build-bridge.mjs"), file], { encoding: "utf8" });
  expect(built.status, built.stderr).toBe(0);
});
test.afterEach(() => { for (const child of running.splice(0)) child.kill("SIGTERM"); });
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The command as the page gives it, with this token: the port it says it runs on. */
async function bridge(token: string, origin: string): Promise<number> {
  const child = spawn(process.execPath, [file, "--editor-origin", origin], { cwd: dir, env: { ...process.env, COBBLE_BRIDGE_TOKEN: token }, stdio: "pipe" });
  running.push(child);
  let said = "";
  child.stdout.on("data", (chunk) => { said += String(chunk); });
  child.stderr.on("data", (chunk) => { said += String(chunk); });
  await expect.poll(() => said, { timeout: 20_000 }).toMatch(/Port \d+ on/);
  return Number(/Port (\d+) on/.exec(said)![1]);
}

test("an older bridge is still running: the page says so, then finds the new one on the next port", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const origin = new URL(baseURL!).origin;
  const older = await bridge("a".repeat(48), origin);
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto("/");
  const status = page.getByTestId("hosted-status");
  await expect(status).toHaveAttribute("data-state", "impostor", { timeout: 30_000 });
  await page.getByTestId("hosted-setup").getByRole("button", { name: "Run one command" }).click();
  await expect(status).toHaveText("An older bridge is still running, so I left it alone. Copy the command, run it in a new Terminal window, then press Connect.");
  // The command names no port: the bridge finds its own.
  await expect(page.getByTestId("hosted-command-unix")).not.toHaveText(/--port/);
  await page.getByTestId("hosted-connect").click();
  await expect(status).not.toHaveText(/Chrome is blocking me/);

  const token = await page.evaluate(() => (window as unknown as { __openreelE2E: { bridgeToken: () => string } }).__openreelE2E.bridgeToken());
  expect(await bridge(token, origin)).not.toBe(older);
  // The page also looks by itself, so it can be connected before the press.
  await page.getByTestId("hosted-connect").click({ timeout: 3_000 }).catch(() => undefined);
  // Once it's connected the setup steps aside, so ask the connection itself.
  await expect.poll(() => page.evaluate(async () => (await import("/src/agent-bridge/client.ts" as string)).getBridgeSnapshot().status), { timeout: 20_000 }).toBe("paired");
});
