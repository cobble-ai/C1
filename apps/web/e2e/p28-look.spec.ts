import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { GROUPS, shoot, type Ctx } from "./p28-screens";
import { measure } from "./p28-measure";
const OUT = process.env.P28_LOOK ?? "/tmp/claude-504/p28/look";
const report = async (page: import("@playwright/test").Page, name: string) => {
  await page.addStyleTag({ content: ".cb-home-switch,[data-testid=home-switch]{display:none!important}" }); await page.screenshot({ path: `${OUT}/${name}.png` });
  const m = await measure(page);
  console.log(`LOOK ${name}`, JSON.stringify({ words: m.words, small: m.small, contrast: m.contrast, claude: m.claude, mains: m.mains, mascots: m.mascots, clipped: m.clipped }));
};
for (const v of ["1", "2", "3"]) test(`home ${v}`, async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  const group = GROUPS.find((g) => g.id === "home")!;
  const ctx = { page, base: baseURL!, port: await freePort(), shoot, ids: {} } as unknown as Ctx;
  await group.setUp(ctx);
  await page.evaluate((home) => { const u = new URL(location.href); u.searchParams.set("home", home); history.replaceState(null, "", u); location.hash = "#/new-video"; }, v);
  await expect(page.getByTestId("new-video-screen")).toBeVisible();
  await page.evaluate(() => { location.hash = "#/home"; });
  await expect(page.getByTestId("projects-page")).toHaveAttribute("data-home", v);
  await page.waitForTimeout(800);
  await report(page, `home-${v}`);
  await group.tearDown?.(ctx);
});
for (const v of ["1", "2", "3"]) test(`chat ${v}`, async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  const group = GROUPS.find((g) => g.id === "editor")!;
  const ctx = { page, base: baseURL!, port: await freePort(), shoot, ids: {} } as unknown as Ctx;
  await group.setUp(ctx);
  await page.evaluate((chat) => { const u = new URL(location.href); u.searchParams.set("chat", chat); history.replaceState(null, "", u); location.hash = "#/new-video"; }, v);
  await expect(page.getByTestId("new-video-screen")).toBeVisible();
  for (const screen of ["editor", "editor-chat-running", "editor-chat-done", "editor-chat-failed"]) {
    await group.rest?.(ctx);
    await group.screens.find((s) => s.id === screen)!.open(ctx);
    await page.waitForTimeout(900);
    await report(page, `chat-${v}-${screen.replace("editor-chat-", "").replace("editor", "rest")}`);
  }
  await group.tearDown?.(ctx);
});
