import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { freePort } from "./cobble-bridge";

/**
 * Prompt 25, part 0: `pnpm cobble` for real, started from OLD code, with the code updated under it while it runs.
 * Never in the suite: needs COBBLE_RESTART_REPO, a scratch checkout of this repo (its files are switched between
 * commits here), COBBLE_RESTART_NEW, the commit to update to, and a signed-in `claude`.
 *   - a bridge from prompt 24 on: Restart → it exits with 75 → pnpm cobble starts it again → the waiting message goes
 *   - a bridge from before prompt 24: it can't restart itself → the line says how → pnpm cobble by hand → it goes
 */
const REPO = process.env.COBBLE_RESTART_REPO ?? "";
const NEW = process.env.COBBLE_RESTART_NEW ?? "";
const CAN_RESTART = "ed4e53c3";
const CANNOT_RESTART = "9a5d5fa7";
test.skip(!REPO || !NEW, "needs COBBLE_RESTART_REPO and COBBLE_RESTART_NEW");

const checkout = (commit: string) => execFileSync("git", ["-C", REPO, "checkout", "-q", "--detach", commit]);

async function cobble(port: number, bridgePort: number) {
  let log = "";
  const child: ChildProcess = spawn(process.execPath, ["scripts/cobble.mjs", "--port", String(port), "--bridge-port", String(bridgePort)], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, VITE_OPENREEL_E2E: "" } });
  child.stdout!.on("data", (c) => { log += c; });
  child.stderr!.on("data", (c) => { log += c; });
  await expect.poll(() => log, { timeout: 120_000 }).toContain("Cobble is running.");
  return { child, log: () => log, stop: async () => { child.kill("SIGINT"); await new Promise((r) => child.once("exit", r)); } };
}
const session = () => JSON.parse(readFileSync(join(REPO, ".cobble/session.json"), "utf8")) as { pid: number };

async function planChat(page: Page, port: number) {
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("openreel-onboarding-complete", "true"); });
  await page.goto(`http://localhost:${port}/`);
  // A browser that never saw Cobble gets the first run: Start, then Skip setup.
  await expect(page.getByTestId("home-plan-video")).toBeVisible({ timeout: 90_000 });
  if (await page.getByTestId("first-run-start").isVisible()) {
    await page.getByTestId("first-run-start").click();
    await page.getByTestId("first-run-skip-all").click();
  }
  await page.getByTestId("home-plan-video").click({ timeout: 90_000 });
  await expect(page.getByTestId("script-start-input")).toBeEnabled({ timeout: 60_000 });
}
const panel = (page: Page) => page.getByTestId("agent-panel");

for (const old of [CAN_RESTART, CANNOT_RESTART]) {
  test(`pnpm cobble started at ${old}, updated while it runs`, async ({ page }) => {
    test.setTimeout(600_000);
    checkout(old);
    const port = await freePort(), bridgePort = await freePort();
    let run = await cobble(port, bridgePort);
    try {
      await planChat(page, port);
      const first = session().pid;
      // The update: new files on disk, the old bridge still running. The editor comes back with the new code.
      checkout(NEW);
      await page.waitForTimeout(3_000);
      await planChat(page, port);
      await page.getByTestId("script-start-input").fill("Reply with only these two words: here now");
      await page.getByTestId("script-start-send").click();
      const line = panel(page).getByTestId("bridge-restart-line");
      await expect(line).toBeVisible({ timeout: 30_000 });
      await expect(panel(page).getByTestId("agent-card-waiting")).toContainText("here now");
      await line.getByTestId("bridge-restart").click();
      if (old === CAN_RESTART) {
        await expect.poll(run.log, { timeout: 30_000 }).toContain("is restarting with the newest code");
      } else {
        const manual = panel(page).getByTestId("bridge-restart-manual");
        await expect(manual).toBeVisible({ timeout: 15_000 });
        console.log("MANUAL:", await manual.innerText());
        await run.stop();
        run = await cobble(port, bridgePort);
      }
      await expect(panel(page).getByTestId("agent-card").last()).toHaveAttribute("data-state", "done", { timeout: 180_000 });
      await expect(panel(page).getByTestId("agent-card-result").last()).toContainText(/here now/i);
      await expect(line).toHaveCount(0);
      const second = session().pid;
      expect(second).not.toBe(first);
      console.log("RESTARTED", old, "bridge pid", first, "→", second);
    } finally {
      await run.stop();
    }
  });
}
