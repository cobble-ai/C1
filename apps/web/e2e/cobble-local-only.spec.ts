import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";

/**
 * Local by default: with no configuration (no sync server), opening Cobble, importing footage and
 * playing it makes no request to anything but this computer. Speech is not started here: its model download is the
 * one network use the person starts, and README → Privacy says so.
 */
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function watch(page: Page): string[] {
  const outside: string[] = [];
  const check = (raw: string) => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return;
    }
    if (!/^(https?|wss?):$/.test(url.protocol)) return; // data:, blob:, chrome-extension: and the like stay in the browser
    if (!LOCAL.has(url.hostname)) outside.push(`${url.protocol}//${url.host}${url.pathname}`);
  };
  page.on("request", (request) => check(request.url()));
  page.on("websocket", (socket) => check(socket.url()));
  page.on("worker", (worker) => check(worker.url()));
  return outside;
}

test("with no configuration, Cobble talks to nothing but this computer", async ({ page }) => {
  test.setTimeout(180_000);
  expect(process.env.VITE_COBBLE_SYNC_URL ?? "", "this test needs no sync server set").toBe("");
  const outside = watch(page);

  // The first screen, as someone sees it before doing anything. The flag lets the speech model download even under
  // automation, so what keeps it from downloading here is that nobody said yes, not that a test is running.
  await page.addInitScript(() => localStorage.setItem("cobble-preload-speech", "1"));
  await page.goto("/?firstRun=1");
  await expect(page.getByTestId("first-run-speech")).toHaveAttribute("data-phase", "ask", { timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);

  // Then the editor with footage in it, played for a moment.
  await openEditor(page);
  await page.locator('[data-clip-kind="video"]').first().waitFor();
  await page.keyboard.press("Space");
  await page.waitForTimeout(2000);
  await page.keyboard.press("Space");
  await page.waitForLoadState("networkidle");

  expect([...new Set(outside)], "requests that left this computer").toEqual([]);
});

test("the watcher above does see a request that leaves the computer", async ({ page }) => {
  const outside = watch(page);
  await page.route("https://cobble-check.invalid/**", (route) => route.abort());
  await page.goto("/");
  await page.evaluate(() => fetch("https://cobble-check.invalid/ping").catch(() => undefined));
  await expect.poll(() => outside).toEqual(["https://cobble-check.invalid/ping"]);
});
