import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { openSample } from "./home-doors";

/**
 * Prompt 13, part 5: "Try the sample shoot" is a guided first video with no agent connected. New video opens with the
 * sample's clips and its plan already pasted, then Plan (a Pick one, and a layout with a screen), Make the cut, the
 * editor, Export and the end screen, with one coach mark per screen (five at most). Also: Skip the tour hides them all.
 */

const SHOTS = process.env.COBBLE_JOURNEY_SHOTS;

async function fresh(page: Page) {
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-transcribe-engine", "companion");
  });
  await page.goto(`/?bridgePort=${port}`);
}

const mark = (page: Page) => page.getByTestId("tour-mark");

async function toNewVideo(page: Page) {
  await openSample(page);
  await expect(page.getByTestId("nv-clip")).toHaveCount(4, { timeout: 120_000 });
  await expect(page.getByTestId("nv-paste")).toHaveValue(/COBBLE PLAN/);
}

test("the sample shoot runs the whole flow with one coach mark per screen, and no agent", async ({ page }) => {
  test.setTimeout(420_000);
  const started = Date.now();
  const seen: string[] = [];
  const note = async (name: string) => {
    await expect(mark(page)).toHaveAttribute("data-mark", name, { timeout: 60_000 });
    expect(await mark(page).count()).toBe(1);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `30-sample-${name}.png`) });
    }
    seen.push(name);
    await page.getByTestId("tour-ok").click();
    await expect(mark(page)).toHaveCount(0);
  };
  await fresh(page);
  await toNewVideo(page);
  await note("new-video");

  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("plan-row")).toHaveCount(3, { timeout: 60_000 });
  // A Pick one, and a layout with a screen.
  await expect.poll(() => page.getByTestId("plan-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-status"))), { timeout: 60_000 }).toContain("choose");
  await note("plan");
  await page.getByTestId("plan-choice").first().click();
  await expect(page.locator('[data-testid="plan-row"][data-status="choose"]')).toHaveCount(0, { timeout: 30_000 });

  await page.getByTestId("plan-make-cut").click();
  await expect(page.getByTestId("cut-screen")).toBeVisible({ timeout: 30_000 });
  await note("cut");
  for (let guard = 0; guard < 8; guard += 1) {
    const question = page.getByTestId("cut-question");
    const done = page.getByTestId("cut-open");
    await expect(question.or(done).first()).toBeVisible({ timeout: 120_000 });
    if (!(await question.isVisible())) break;
    const heading = ((await question.getByRole("heading").textContent()) ?? "").trim();
    await question.locator('[data-testid^="cut-option-"]').first().click();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toHaveCount(0, { timeout: 60_000 });
  }
  await page.getByTestId("cut-open").click();
  await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
  await note("editor");

  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const downloading = page.waitForEvent("download", { timeout: 300_000 });
  await page.getByRole("button", { name: "Export Video" }).last().click();
  await downloading;
  await expect(page.getByTestId("done-screen")).toBeVisible({ timeout: 60_000 });
  await note("done");
  expect(seen).toEqual(["new-video", "plan", "cut", "editor", "done"]);
  console.log(`sample tour: ${Math.round((Date.now() - started) / 1000)} s, ${seen.length} coach marks`);
});

test("Skip the tour hides every coach mark after it", async ({ page }) => {
  test.setTimeout(240_000);
  await fresh(page);
  await toNewVideo(page);
  await expect(mark(page)).toHaveAttribute("data-mark", "new-video", { timeout: 30_000 });
  await page.getByTestId("tour-skip").click();
  await expect(mark(page)).toHaveCount(0);
  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("plan-row")).toHaveCount(3, { timeout: 60_000 });
  await page.waitForTimeout(1000);
  await expect(mark(page)).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-sample-tour") ?? "{}").skipped)).toBe(true);
});
