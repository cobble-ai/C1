import { expect, test, type Page } from "@playwright/test";
import { measure } from "./p28-measure";
import { CARL, DAY, IDEA, STUDIED, VIDEOS, seedHome, type Seed, type Video } from "./p30-kit";

/**
 * Prompt 30's checks by script, at the two sizes Peter uses: one element over 24 px and it is a question, one left edge,
 * one orange, rows that are questions of 8 words at most, no "Untitled video", AA contrast, and the keyboard alone.
 */
const SIZES = [{ width: 1280, height: 800 }, { width: 1440, height: 900 }];
const many = (count: number): Video[] => Array.from({ length: count }, (_, i) => ({ ...VIDEOS[i % 3], id: `many-${i}`, name: `${VIDEOS[i % 3].name} ${i + 1}`, ago: (i + 1) * DAY }));
const LONG = "The one where I rewrite the whole onboarding for the third time and still hate it";
const CASES: Array<{ name: string; seed: Seed; videos: number }> = [
  { name: "no videos", seed: {}, videos: 0 },
  { name: "1 video", seed: { memory: [CARL], videos: VIDEOS.slice(0, 1) }, videos: 1 },
  { name: "the mockup's three", seed: { memory: [CARL], ideas: [IDEA], studied: [STUDIED], videos: VIDEOS }, videos: 3 },
  { name: "30 videos", seed: { memory: [CARL], videos: many(30) }, videos: 6 },
  { name: "very long names", seed: { name: "Bartholomew-Alexander Featherstonehaugh the Third", memory: [{ ...CARL, text: "a user called Wolfeschlegelsteinhausenberger keeps writing to you", said: "Wolfeschlegelsteinhausenberger keeps writing to me" }], videos: [{ ...VIDEOS[0], name: LONG }, { ...VIDEOS[1], name: LONG.replace(/ /g, "") }, { ...VIDEOS[0], id: "p30-long", picture: undefined, name: LONG }] }, videos: 3 },
  { name: "one-letter names", seed: { name: "P", videos: [{ ...VIDEOS[0], name: "A" }, { ...VIDEOS[1], name: "B" }] }, videos: 2 },
  { name: "an unnamed one and an empty one", seed: { videos: [{ id: "u1", name: "Untitled video", ago: DAY, hook: "My app got banned on a Tuesday.", plan: { lines: 4, clips: 0 } }, { id: "u2", name: "Untitled video", ago: 2 * DAY, plan: { lines: 0, clips: 0 } }] }, videos: 1 },
];

/** What a person sees, measured in the page. */
const look = (page: Page) => page.evaluate(() => {
  const seen = (el: Element) => { const box = el.getBoundingClientRect(); const css = getComputedStyle(el); return box.width > 0 && box.height > 0 && css.visibility !== "hidden" && !el.closest(".sr-only"); };
  const own = (el: Element) => [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent!.trim()).join("");
  const all = [...document.querySelectorAll<HTMLElement>('[data-testid="projects-page"] *')].filter(seen);
  const left = (selector: string) => { const el = document.querySelector(selector); return el ? Math.round(el.getBoundingClientRect().left) : null; };
  const bottom = (selector: string) => { const el = document.querySelector(selector); return el ? el.getBoundingClientRect().bottom : null; };
  const orange = (colour: string) => { const [r, g, b, a = "1"] = colour.match(/[\d.]+/g) ?? []; return Number(a) > 0 && Number(r) > 200 && Number(g) > 50 && Number(g) < 130 && Number(b) < 80; };
  return {
    big: all.filter((el) => own(el) && parseFloat(getComputedStyle(el).fontSize) > 24).map((el) => el.innerText),
    lefts: { slot: left('[data-testid="home-slot"]'), box: left('[data-testid="home-start"]'), rows: left('[data-testid="home-row"]'), videos: left(".cb-video-grid") },
    orange: all.filter((el) => orange(getComputedStyle(el).backgroundColor) || (own(el) && orange(getComputedStyle(el).color))).map((el) => el.getAttribute("data-testid") ?? el.className),
    rows: [...document.querySelectorAll<HTMLElement>('[data-testid="row-question"]')].map((el) => ({ text: el.innerText, size: getComputedStyle(el).fontSize, weight: getComputedStyle(el).fontWeight })),
    wide: document.querySelector('[data-testid="projects-page"]')!.scrollWidth > window.innerWidth,
    videoBottom: bottom('[data-testid="project-card"]'),
    column: document.querySelector('[data-testid="home-start"]')!.getBoundingClientRect().width,
    text: document.body.innerText,
  };
});
const COMMAND = /^(build|make|film|read|show|tell|say|record|write|try|take|start|open|go|do|use|give|ask|answer|find|pick|put|turn|explain|share|talk)\b/i;

for (const size of SIZES) {
  test.describe(`${size.width} × ${size.height}`, () => {
    for (const one of CASES) {
      test(one.name, async ({ page }) => {
        await page.setViewportSize(size);
        await seedHome(page, one.seed);
        await expect(page.getByTestId("project-card")).toHaveCount(one.videos);
        await expect(page.locator("body")).not.toContainText("Untitled video");
        const at = await look(page);
        expect(at.big).toEqual(["What are we making?"]);
        expect(at.column).toBe(760);
        const edge = at.lefts.box;
        for (const [part, x] of Object.entries(at.lefts)) if (x !== null) expect(x, part).toBe(edge);
        expect(at.orange).toEqual(["home-plan-video"]);
        expect(at.rows).toHaveLength(3);
        for (const row of at.rows) {
          expect(row.text.split(/\s+/).length, row.text).toBeLessThanOrEqual(8);
          expect(row.text).toMatch(/\?$/);
          expect(row.text).not.toMatch(COMMAND);
          expect(row).toMatchObject({ size: "16px", weight: "400" });
        }
        expect(new Set(at.rows.map((row) => row.text)).size).toBe(3);
        expect(at.wide).toBe(false);
        // Down to the first row of videos without scrolling.
        if (one.videos) expect(at.videoBottom!).toBeLessThanOrEqual(size.height);
        const m = await measure(page, []);
        expect(m.contrast).toEqual([]);
        expect(m.small).toEqual([]);
        expect(m.mascots).toHaveLength(1);
        expect(m.clipped.filter((clip) => !clip.text.startsWith("The one where") && !clip.text.startsWith("Theonewhere") && !clip.text.includes("Wolfeschlegel"))).toEqual([]);
        expect(m.words).toBeLessThanOrEqual(40);
        // After a tap too: still one big thing, still a question, and nothing under the box jumped.
        await page.getByTestId("row-ask").first().click();
        const asked = await look(page);
        expect(asked.big).toEqual([at.rows[0].text]);
        expect(asked.videoBottom).toBe(at.videoBottom);
        expect(asked.orange).toEqual(["home-plan-video"]);
        const after = await measure(page, []);
        expect(after.contrast).toEqual([]);
        expect(after.small).toEqual([]);
      });
    }
  });
}

test("the keyboard alone: tab to a row, answer it, come back, say no to one, and open a video's menu", async ({ page }) => {
  await seedHome(page, { memory: [CARL], ideas: [IDEA], studied: [STUDIED], videos: VIDEOS });
  await expect(page.getByTestId("home-connect")).toBeVisible({ timeout: 20_000 });
  const at = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? "");
  const tabTo = async (testId: string, most = 30) => { for (let i = 0; i < most; i++) { await page.keyboard.press("Tab"); if ((await at()) === testId) return; } throw new Error(`never reached ${testId}`); };
  const order: string[] = [];
  for (let i = 0; i < 14; i++) { await page.keyboard.press("Tab"); order.push(await at()); }
  // The arrow is dim with an empty box, so it isn't a stop.
  expect(order).toEqual(["home-connect", "profile-menu", "home-words", "home-more", "home-new-video", "rows-new", "row-ask", "row-no", "row-ask", "row-no", "row-ask", "row-no", "project-next", "project-more"]);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("home-words").focus();
  await tabTo("row-ask");
  // What has the focus shows it.
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  expect(await at()).toBe("home-words");
  await tabTo("slot-tap");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("home-question")).toHaveText("What are we making?");
  expect(await at()).toBe("home-words");
  await tabTo("row-no");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("row-question").first()).not.toHaveText("Who could you build something tiny for?");
  await expect(page.getByTestId("home-row")).toHaveCount(3);
});

test("a long question fits on one line, or wraps without covering anything", async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await seedHome(page, { ideas: [{ ...IDEA, ask: { question: "What surprisingly complicated everyday problem would grandmother appreciate?", answers: [] } }, { ...IDEA, id: "idea-short", ask: { question: "Why?", answers: [] } }] });
  for (const words of ["What surprisingly", "Why?"]) {
    await page.getByTestId("home-row").filter({ hasText: words }).getByTestId("row-ask").click();
    const boxes = await page.evaluate(() => ({ ask: document.querySelector('[data-testid="home-question"]')!.getBoundingClientRect().toJSON(), box: document.querySelector('[data-testid="home-start"]')!.getBoundingClientRect().toJSON(), bar: document.querySelector(".cb-home-bar")!.getBoundingClientRect().toJSON() }));
    expect(boxes.ask.bottom).toBeLessThanOrEqual(boxes.box.top + 1);
    expect(boxes.ask.top).toBeGreaterThanOrEqual(boxes.bar.bottom - 1);
    expect(boxes.ask.right).toBeLessThanOrEqual(boxes.box.right + 1);
    await page.keyboard.press("Escape");
  }
});
