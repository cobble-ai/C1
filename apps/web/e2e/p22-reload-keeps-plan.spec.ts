import { expect, test } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { openPlan } from "./home-doors";

/**
 * Prompt 22's stranger test lost a whole planned video to one reload: auto-save only started when the editor mounted,
 * so a video planned on Script (and New video, Plan) was never saved, and a reload brought back a blank project.
 * Here: a plan-first video that never opens the editor, a script typed by hand, a reload with no forced save.
 */
const LINES = ["Sixteen days ago I started a habit tracker", "I never wrote a backend", "Ask me what to show next"];

type Hook = { __openreelE2E: { project: { getState(): { project: { videoPlan?: { plan: { lines: Array<{ text: string }> } } } } } } };
const texts = (page: import("@playwright/test").Page) =>
  page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan?.plan.lines ?? []).map((line) => line.text));

test("a script written before the editor ever opens survives a reload", async ({ page }) => {
  test.setTimeout(120_000);
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await openPlan(page);
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("script-write-myself").click();
  await page.getByTestId("script-text").first().click();
  await page.keyboard.type(LINES[0]);
  for (const line of LINES.slice(1)) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(line);
  }
  await expect.poll(() => texts(page), { timeout: 15_000 }).toEqual(LINES);
  const url = page.url();
  expect(url).toMatch(/#\/project\/[^/]+\/script/);
  // Auto-save's own pace (it saves 2 s after the last change), then a reload with nothing forced.
  await page.waitForTimeout(4_000);
  await page.reload();
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => texts(page), { timeout: 20_000 }).toEqual(LINES);
});
