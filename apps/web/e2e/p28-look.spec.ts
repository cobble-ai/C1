import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { seedStorage, seedVideos, GROUPS, type Ctx } from "./p28-screens";
import { measure } from "./p28-measure";
const OUT = "/tmp/claude-504/p28/look";
for (const v of ["1", "2", "3"]) test(`home ${v}`, async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  const group = GROUPS.find((g) => g.id === "home")!;
  const ctx = { page, base: baseURL!, port: await freePort(), shoot: () => { throw new Error("none"); }, ids: {} } as unknown as Ctx;
  await group.setUp(ctx);
  await page.evaluate((home) => { const u = new URL(location.href); u.searchParams.set("home", home); history.replaceState(null, "", u); location.hash = "#/new-video"; }, v);
  await expect(page.getByTestId("new-video-screen")).toBeVisible();
  await page.evaluate(() => { location.hash = "#/home"; });
  await expect(page.getByTestId("projects-page")).toHaveAttribute("data-home", v);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/home-${v}.png` });
  const m = await measure(page);
  console.log(`home ${v}`, JSON.stringify({ words: m.words, own: m.ownWords, texts: m.texts, small: m.small, contrast: m.contrast, claude: m.claude, mains: m.mains, mascots: m.mascots, clipped: m.clipped }));
  await group.tearDown?.(ctx);
});
test("fresh", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, { profile: false });
  for (const v of ["1", "2", "3"]) {
    await page.goto(`${baseURL}/?bridgePort=${await freePort()}&home=${v}`);
    await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/fresh-${v}.png` });
    const m = await measure(page);
    console.log(`fresh ${v}`, m.words, JSON.stringify(m.texts));
  }
  void seedVideos;
});
