import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

/**
 * Prompt 21, part 3: the founder's second video. Three saved videos with exports seeded in this browser (synthetic
 * names only), then: Home's streak grid and "N weeks in a row", the end screen's "I posted it" tick, "Was this one
 * faster than the last?" on a later video (and the old question on the first), the answer in Export my numbers, and the
 * plan start screen's "Last video" line, which opens that video.
 * P21_SHOTS=<suffix> saves 1440×900 screenshots of Home and the end screen to reference/p21-shots/.
 */

type Store = { getState(): any; setState(change: unknown): void };
type Hook = { __openreelE2E: { project: Store } };

const SHOTS = process.env.P21_SHOTS;
const SHOT_DIR = fileURLToPath(new URL("../../../reference/p21-shots/", import.meta.url));
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOT_DIR, `${name}-${SHOTS}.png`) });
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Oldest first. `ago` is how long before now each export finished. */
const VIDEOS = [
  { name: "The bug that ate my weekend", format: "Talking head", seconds: 61.2, ago: [15 * DAY, 14 * DAY] },
  { name: "My first week of building", format: null, seconds: 39.6, ago: [7 * DAY] },
  { name: "Why I built my own editor", format: "Storytime", seconds: 47.6, ago: [HOUR] },
] as const;

/** Makes the videos as real saves (through the app's own store) and their journeys; returns their ids, oldest first. */
async function seed(page: Page, posted = false): Promise<string[]> {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-profile", JSON.stringify({ state: { name: "Sam", makes: ["talking"], cadence: "weekly", firstRunDone: true, firstRunStep: "welcome", connectSkipped: true, updatedAt: 1 }, version: 1 }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/home");
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  const ids = await page.evaluate(async (videos) => {
    const store = (window as unknown as Hook).__openreelE2E.project;
    const made: string[] = [];
    for (const video of videos) {
      store.getState().createNewProject(video.name);
      const project = store.getState().project;
      const brief = { ...(video.format ? { format: { text: video.format, by: "person" } } : {}), stage: "script", reached: "script" };
      store.setState({ project: { ...project, videoPlan: { schemaVersion: 1, plan: { id: `plan-${project.id}`, version: 1, source: "written", lines: [], updatedAt: Date.now(), brief }, matches: [], decisions: [], autoChanges: [] } } });
      await store.getState().forceSave();
      made.push(project.id);
    }
    return made;
  }, VIDEOS as unknown as { name: string; format: string | null }[]);
  await page.evaluate(({ ids, videos, posted }) => {
    const now = Date.now();
    const journeys: Record<string, unknown> = {};
    videos.forEach((video, index) => {
      journeys[ids[index]] = {
        start: "plan",
        newVideoAt: now - video.ago[0] - 25 * 60_000,
        exports: [...video.ago].sort((a, b) => a - b).map((ago) => ({ at: now - ago, file: `video-${index + 1}.mp4`, delivery: "download", seconds: video.seconds })),
      };
    });
    localStorage.setItem("cobble-journey", JSON.stringify(journeys));
    if (posted) {
      const day = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
      localStorage.setItem("cobble-posted", JSON.stringify([{ projectId: ids[1], day: day(now - videos[1].ago[0]), at: now - videos[1].ago[0] }]));
    }
  }, { ids, videos: VIDEOS as unknown as { ago: number[] }[], posted });
  return ids;
}

const go = async (page: Page, hash: string) => {
  await page.evaluate((next) => { location.hash = next; }, hash);
};

test("screenshots of Home and the end screen", async ({ page }) => {
  test.skip(!SHOTS, "P21_SHOTS=<suffix> takes them");
  const ids = await seed(page, true);
  await page.reload();
  await expect(page.getByTestId("project-card")).toHaveCount(3, { timeout: 30_000 });
  await shot(page, "home-streak");
  await go(page, `#/project/${ids[2]}/done`);
  await expect(page.getByTestId("done-screen")).toBeVisible({ timeout: 30_000 });
  await shot(page, "done");
  if (SHOTS === "before") return;
  await page.getByTestId("done-posted").click();
  await page.getByTestId("done-vs-last-faster").click();
  await shot(page, "done-answered");
  await page.getByTestId("done-plan-next").click();
  await expect(page.getByTestId("last-video")).toBeVisible({ timeout: 30_000 });
  await shot(page, "script-start-last-video");
});

test("the second video: streak, I posted it, faster than the last, and the last video line", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  // No exports yet: no grid at all.
  const ids = await seed(page);
  await page.evaluate(() => localStorage.removeItem("cobble-journey"));
  await page.reload();
  await expect(page.getByTestId("project-card")).toHaveCount(3, { timeout: 30_000 });
  await expect(page.getByTestId("streak-open")).toHaveCount(0);
  await expect(page.getByTestId("streak-grid")).toHaveCount(0);

  // ---- Home: the grid and the streak in weeks ----------------------------------------------------------------------
  const [first, , latest] = ids;
  await page.evaluate(({ ids, videos }) => {
    const now = Date.now();
    localStorage.setItem("cobble-journey", JSON.stringify(Object.fromEntries(ids.map((id, index) => [id, {
      start: "plan",
      newVideoAt: now - videos[index].ago[0] - 25 * 60_000,
      exports: [...videos[index].ago].sort((a, b) => a - b).map((ago) => ({ at: now - ago, file: `video-${index + 1}.mp4`, delivery: "download", seconds: videos[index].seconds })),
    }]))));
  }, { ids, videos: VIDEOS as unknown as { ago: number[]; seconds: number }[] });
  await page.reload();
  // Twelve weeks as dots, whose name is the streak; the sixteen weeks of days are one tap in.
  await expect(page.getByTestId("streak-open")).toHaveAccessibleName("3 weeks in a row", { timeout: 30_000 });
  await page.getByTestId("streak-open").click();
  const grid = page.getByTestId("streak-grid");
  await expect(grid).toBeVisible({ timeout: 30_000 });
  // Exports this week, last week and the week before: three weeks in a row.
  await expect(page.getByTestId("streak-weeks")).toHaveText("3 weeks in a row");
  await expect(grid.locator("[data-day]")).toHaveCount(16 * 7);
  await expect(grid.locator('[data-level="made"]')).toHaveCount(4);
  await expect(grid.locator('[data-level="posted"]')).toHaveCount(0);
  expect(await grid.getAttribute("aria-label")).toContain("4 videos");
  const today = grid.locator('[data-today="true"]');
  await expect(today).toHaveAttribute("data-level", "made");
  expect(await today.getAttribute("title")).toMatch(/^1 video · /);

  // ---- The end screen of a later video: I posted it, and "Faster than the last one?" ---------------------
  await go(page, `#/project/${latest}/done`);
  await expect(page.getByTestId("done-screen")).toBeVisible({ timeout: 30_000 });
  const posted = page.getByTestId("done-posted");
  await expect(posted).not.toBeChecked();
  await posted.click();
  await expect(posted).toBeChecked();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("cobble-posted") ?? "[]").length)).toBe(1);
  await posted.click();
  await expect(posted).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("cobble-posted") ?? "[]").length)).toBe(0);
  await posted.click();
  await expect(posted).toBeChecked();
  const marks = await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-posted") ?? "[]"));
  expect(marks).toEqual([expect.objectContaining({ projectId: latest, day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })]);

  const vsLast = page.getByTestId("done-vs-last");
  await expect(vsLast).toContainText("Faster than the last one?");
  await expect(page.getByTestId("done-ask")).toHaveCount(0);
  await expect(page.getByTestId("done-vs-last-about-the-same")).toHaveText("About the same");
  await expect(page.getByTestId("done-vs-last-slower")).toHaveText("Slower");
  await page.getByTestId("done-vs-last-faster").click();
  await expect(page.getByTestId("done-thanks")).toBeVisible();
  const numbers = await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-numbers") ?? "[]"));
  expect(numbers).toEqual([expect.objectContaining({ projectId: latest, vsLast: "faster", videoSeconds: 47.6, minutesNewVideoToExport: 25 })]);

  // Settings > Export my numbers carries it.
  await page.getByTestId("done-home").click();
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("streak-open").click();
  await expect(page.getByTestId("streak-grid").locator('[data-today="true"]')).toHaveAttribute("data-level", "posted");
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-settings").click();
  const download = page.waitForEvent("download");
  await page.getByTestId("settings-export-numbers").click();
  const file = JSON.parse(readFileSync((await (await download).path())!, "utf8"));
  expect(file.videos).toEqual([expect.objectContaining({ projectId: latest, vsLast: "faster" })]);
  await page.keyboard.press("Escape");

  // ---- The first video keeps the old question ---------------------------------------------------------------------
  await go(page, `#/project/${first}/done`);
  await expect(page.getByTestId("done-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("done-ask")).toContainText("Faster than usual?");
  await expect(page.getByTestId("done-vs-last")).toHaveCount(0);

  // ---- Plan a new video: "Last video" on the start screen, and it opens that video --------------------------------
  await page.getByTestId("done-plan-next").click();
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 30_000 });
  const last = page.getByTestId("last-video");
  await expect(last).toBeVisible({ timeout: 15_000 });
  await expect(last).toContainText("Last video:");
  await expect(last).toContainText("Why I built my own editor");
  // The length, the format and when it was exported are in its title.
  await expect(last).toHaveAttribute("title", "48 s · Storytime · exported 1 hour ago");
  await expect(last.locator("em")).toHaveText("Why I built my own editor");
  await last.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.id), { timeout: 30_000 }).toBe(latest);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#/editor");
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.name)).toBe("Why I built my own editor");
  expect(errors).toEqual([]);
});
