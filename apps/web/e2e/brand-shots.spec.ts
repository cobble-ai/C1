import { appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { openFinding, showAllFindings } from "./check-kit";
import { freePort } from "./cobble-bridge";
import { openSample } from "./home-doors";

/**
 * Prompt 15 (brand v2): screenshots of every main view, the same before and after the restyle. Not a pass/fail check on
 * looks; it records what a person sees, with only the shipped sample shoot and no agent connected.
 *   BRAND_SHOTS=before|after OPENREEL_E2E_PORT=<port> pnpm exec playwright test e2e/brand-shots.spec.ts --project gpu
 * Without BRAND_SHOTS the file is skipped.
 */
const phase = process.env.BRAND_SHOTS;
test.skip(!phase, "set BRAND_SHOTS=before or after");
const dir = fileURLToPath(new URL(`../../../reference/p15-shots/${phase ?? "none"}/`, import.meta.url));
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

async function shot(page: Page, name: string) {
  mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${dir}${name}.png` });
  // The orange budget: visible elements with a solid brand-orange fill, listed next to the shots.
  const solid = await page.evaluate(() => {
    // Colours are compared as pixels, so rgb() and the color(srgb …) Tailwind's color-mix gives compare the same.
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const pixel = (css: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "transparent"; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return ctx.getImageData(0, 0, 1, 1).data.join(","); };
    const orange = pixel(getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    const covered = (el: Element, r: DOMRect) => { const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !hit || !(el === hit || el.contains(hit) || hit.contains(el)); };
    return [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const bg = getComputedStyle(el).backgroundColor;
        return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight && bg !== "rgba(0, 0, 0, 0)" && pixel(bg) === orange && !covered(el, r);
      })
      .map((el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ""}.${String(el.className).split(" ")[0]} "${(el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
  });
  appendFileSync(`${dir}orange-count.txt`, `${name}: ${solid.length}\n${solid.map((s) => `  ${s}`).join("\n")}\n`);
}

async function fresh(page: Page, welcome = false) {
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-transcribe-engine", "companion");
  });
  await page.goto(`/?${welcome ? "welcome&" : ""}bridgePort=${port}`);
}

/** The sample shoot on New video, its tour skipped, with the plan text given (the sample's own, or a changed one). */
async function sample(page: Page, plan?: (text: string) => string) {
  await openSample(page);
  await expect(page.getByTestId("nv-clip")).toHaveCount(4, { timeout: 120_000 });
  await expect(page.getByTestId("tour-mark")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("tour-skip").click();
  const paste = page.getByTestId("nv-paste");
  await expect(paste).toHaveValue(/COBBLE PLAN/);
  if (plan) await paste.fill(plan(await paste.inputValue()));
}

async function toEditor(page: Page) {
  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("plan-row").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  for (const choice of await page.getByTestId("plan-choose").all()) await choice.getByTestId("plan-choice").first().click().catch(() => undefined);
  await page.getByTestId("plan-make-cut").click();
  await expect(page.getByTestId("cut-screen")).toBeVisible({ timeout: 30_000 });
  for (let guard = 0; guard < 8; guard += 1) {
    const question = page.getByTestId("cut-question");
    const done = page.getByTestId("cut-open");
    await expect(question.or(done).first()).toBeVisible({ timeout: 120_000 });
    if (!(await question.isVisible())) break;
    const heading = ((await question.getByRole("heading").textContent()) ?? "").trim();
    await question.locator('[data-testid^="cut-option-"]').first().click();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toHaveCount(0, { timeout: 60_000 });
  }
}

test("first run, Home empty, the script with its chat, settings", async ({ page }) => {
  test.setTimeout(240_000);
  await fresh(page, true);
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-step", "welcome", { timeout: 30_000 });
  await shot(page, "01-first-run-welcome");
  await page.getByTestId("first-run-start").click();
  // One question at a time (prompt 28).
  await page.getByTestId("first-run-name").fill("Sam");
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-make-talking").click();
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-cadence-weekly").click();
  await shot(page, "02-first-run-about");
  await page.getByTestId("first-run-next").click();
  await expect(page.getByTestId("first-run")).toHaveAttribute("data-step", "connect");
  await shot(page, "03-first-run-connect");
  await page.getByTestId("first-run-later").click();
  await page.getByTestId("first-run-skip").click();
  await expect(page.getByTestId("first-run")).toHaveCount(0);
  await expect(page.getByTestId("home-empty")).toBeVisible({ timeout: 30_000 });
  await shot(page, "04-home-empty");
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, "04b-home-empty-1280");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-settings").click();
  await expect(page.getByTestId("settings-sheet")).toBeVisible();
  await shot(page, "14-settings");
  await page.keyboard.press("Escape");
  await page.getByTestId("home-plan-video").click();
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  if (await page.getByTestId("script-write-myself").isVisible().catch(() => false)) await page.getByTestId("script-write-myself").click();
  await page.getByTestId("script-text").first().click();
  await page.keyboard.type("The camera has a very bright screen that you can read outside.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("The battery lasts for about nine hours of normal recording.");
  await shot(page, "05-script-with-chat");
});

test("the sample: clips, plan, making the cut, the editor, the check (all matched), the end screen, Home", async ({ page }) => {
  test.setTimeout(420_000);
  await fresh(page);
  await sample(page);
  await shot(page, "06-clips");
  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-row").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await shot(page, "07-plan");
  await page.goBack();
  await expect(page.getByTestId("nv-continue")).toBeVisible({ timeout: 30_000 });
  await toEditorFromPlan(page);
  await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("tour-mark")).toHaveCount(0);
  await shot(page, "09-editor");
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, "09b-editor-1280");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId("plan-check-button").click();
  await expect(page.getByTestId("plan-check-panel")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await shot(page, "10-check-open-items");
  // Accept every item ("Keep the cut", "Fine") until the cut matches the plan.
  const panel = page.getByTestId("plan-check-panel");
  for (let guard = 0; guard < 10; guard += 1) {
    // The first thing left is open; what is only worth knowing has to be opened (prompt 28).
    await showAllFindings(page);
    if (!(await panel.getByRole("button", { name: /^(Keep the cut|Fine)$/ }).first().isVisible())) {
      const closed = panel.locator('[data-testid="check-item"][data-state="open"]:not([data-opened])').first();
      if (await closed.isVisible()) await openFinding(closed);
    }
    const accept = panel.getByRole("button", { name: /^(Keep the cut|Fine)$/ }).first();
    if (!(await accept.isVisible().catch(() => false))) break;
    await accept.click();
    await page.waitForTimeout(800);
  }
  await shot(page, "10b-check-all-matched");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const downloading = page.waitForEvent("download", { timeout: 300_000 });
  await page.getByRole("button", { name: "Export Video" }).last().click();
  await downloading;
  await expect(page.getByTestId("done-screen")).toBeVisible({ timeout: 60_000 });
  await shot(page, "12-end-screen");
  await page.getByTestId("done-home").click();
  await expect(page.getByTestId("project-card").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "13-home-with-a-video");
});

/** From New video: Continue, then the plan and the cut, catching Making the cut while it works. */
async function toEditorFromPlan(page: Page) {
  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-row").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  for (const choice of await page.getByTestId("plan-choose").all()) await choice.getByTestId("plan-choice").first().click().catch(() => undefined);
  await page.getByTestId("plan-make-cut").click();
  await expect(page.getByTestId("cut-screen")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${dir}08-making-the-cut.png` });
  for (let guard = 0; guard < 8; guard += 1) {
    const question = page.getByTestId("cut-question");
    const done = page.getByTestId("cut-open");
    await expect(question.or(done).first()).toBeVisible({ timeout: 120_000 });
    if (!(await question.isVisible())) break;
    await question.locator('[data-testid^="cut-option-"]').first().click();
    await page.waitForTimeout(1500);
  }
  await shot(page, "08b-cut-ready");
  await page.getByTestId("cut-open").click();
}

test("the sample with a line nobody said: the check with a missing clip", async ({ page }) => {
  test.setTimeout(420_000);
  await fresh(page);
  await sample(page, (text) => text.replace(/\nEND \|/, '\n2 | "And it comes in a bright orange colour that nobody else sells." | face-close\nEND |'));
  await toEditor(page);
  await page.getByTestId("cut-open").click();
  await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("plan-check-button").click();
  await expect(page.getByTestId("plan-check-panel")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await shot(page, "11-check-missing-clip");
});
