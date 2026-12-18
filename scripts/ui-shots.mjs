/**
 * Screenshots of the editor at two sizes and three states.
 *   node scripts/ui-shots.mjs after
 * The dev server is started on a free port. It does not use 47321.
 */
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const label = process.argv[2] ?? "after";
const out = fileURLToPath(new URL("../docs/ui/", import.meta.url));
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const fixture = "/tmp/openreel-e2e-fixtures-v3/three-scenes.mp4";
mkdirSync(out, { recursive: true });

function freePort() {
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

const port = await freePort();
const vite = spawn("pnpm", ["exec", "vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], {
  cwd: web,
  env: { ...process.env, VITE_OPENREEL_E2E: "1" },
  stdio: "ignore",
});
async function waitUp() {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return;
    } catch { /* starting */ }
    await delay(250);
  }
  throw new Error("editor did not start");
}

const sizes = [[1440, 900], [1920, 1080]];
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await waitUp();
  for (const [width, height] of sizes) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.addInitScript(() => {
      localStorage.setItem("openreel-onboarding-complete", "true");
      localStorage.setItem("openreel-mograph-tour-complete", "true");
    });
    const bridge = await freePort();
    await page.goto(`http://127.0.0.1:${port}/?bridgePort=${bridge}`);
    await page.getByRole("button", { name: "New project" }).click();
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    await page.screenshot({ path: `${out}/${label}-empty-${width}x${height}.png` });
    await page.locator('[data-tour="assets"] input[type="file"]').setInputFiles(fixture);
    await page.getByLabel("Select media three-scenes.mp4").waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: "Media actions for three-scenes.mp4" }).click();
    await page.getByRole("menuitem", { name: "Add to timeline" }).click();
    const keep = page.getByRole("button", { name: "Keep Current" });
    if (await keep.isVisible().catch(() => false)) await keep.click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/${label}-cut-${width}x${height}.png` });
    await page.evaluate(async () => {
      const store = await import("/src/stores/agent-activity-store.ts");
      store.useAgentActivity.getState().start("edit_keep", { ranges: [{ start: 0, end: 2 }] });
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/${label}-agent-${width}x${height}.png` });
    await page.close();
  }
} finally {
  await browser.close();
  vite.kill("SIGTERM");
}
console.log(`Wrote ${label} shots to ${out}`);
