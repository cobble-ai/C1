import { expect, test, type Page } from "@playwright/test";
import { GROUPS, freePort, shoot, type Ctx } from "./p28-screens";

/**
 * Prompt 28, on the walk's own screens (p28-screens.ts):
 *   1. the mascot follows a cut being made, one that failed and one that is done, and the finished video
 *   2. the export dialog asks for a shape and gets out of the way; everything else is one press down
 *   3. the main screens work with the keyboard alone: every stop can be seen, and the main action is one of them
 */
/** As a new person's browser: the older specs start with the export dialog's settings already open. */
test.use({ storageState: { cookies: [], origins: [] } });

async function open(page: Page, baseURL: string, screens: string[], each: (id: string, page: Page) => Promise<void>) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const group = GROUPS.find((one) => one.screens.some((screen) => screen.id === screens[0]))!;
  const ctx: Ctx = { page, base: baseURL, port: await freePort(), shoot, ids: {} };
  await group.setUp(ctx);
  try {
    for (const id of screens) {
      await group.rest?.(ctx);
      await group.screens.find((screen) => screen.id === id)!.open(ctx);
      await page.waitForTimeout(600);
      await each(id, page);
    }
  } finally { await group.tearDown?.(ctx); }
}
const face = (page: Page) => page.getByTestId("mascot").filter({ visible: true }).first();

test("1. Cobble follows the cut: working, stuck, done", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  const states: Record<string, RegExp> = { "cut-running": /working/, "cut-failed": /stuck/, "cut-done": /done/ };
  await open(page, baseURL!, Object.keys(states), async (id) => { await expect(face(page)).toHaveAttribute("data-state", states[id]); });
});

test("1b. and it is there when a video is finished", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  await open(page, baseURL!, ["done-first"], async () => {
    await expect(face(page)).toHaveAttribute("data-state", "done");
    await expect(page.getByTestId("mascot").filter({ visible: true })).toHaveCount(1);
  });
});

test("2. the export dialog is a shape and one button, the rest is a press away and stays open", async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  await open(page, baseURL!, ["export"], async () => {
    const dialog = page.getByRole("dialog").first();
    await expect(dialog.getByRole("button", { name: "Export Video" })).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Presets" })).toHaveCount(0);
    await expect(dialog.getByTestId("mascot")).toHaveCount(0);
    await dialog.getByTestId("export-more").click();
    await expect(dialog.getByRole("tab", { name: "Presets" })).toBeVisible();
    await expect(async () => { await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0, { timeout: 1_000 }); }).toPass({ timeout: 8_000 });
  });
});

/** The stops Tab makes, and whether each can be seen to have the keys: a ring, a border or a fill that wasn't there. */
async function tabbed(page: Page, most: number) {
  const stops: Array<{ name: string; seen: boolean; main: boolean }> = [];
  // A ring that fades in is not there yet when it is looked at.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  for (let i = 0; i < most; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      // Inside a video's own buttons: letting go and taking hold again would start them over.
      if (el.tagName === "VIDEO" && el.dataset.stop !== undefined) return null;
      const looks = () => { let at: HTMLElement | null = el; const out: string[] = []; for (let up = 0; at && up < 6; up++, at = at.parentElement) { const s = getComputedStyle(at); const b = getComputedStyle(at, "::before"); out.push([b.outlineStyle === "none" ? "" : `${b.outlineWidth} ${b.outlineColor}`, s.outlineStyle === "none" ? "" : `${s.outlineWidth} ${s.outlineColor}`, s.boxShadow, s.borderColor, s.backgroundColor, s.opacity].join("|")); } return out.join("~"); };
      const box = el.getBoundingClientRect();
      const now = looks();
      el.blur();
      const without = looks();
      el.focus({ focusVisible: true } as FocusOptions);
      const orange = getComputedStyle(el).backgroundColor;
      const again = el.dataset.stop;
      el.dataset.stop ??= String(document.querySelectorAll("[data-stop]").length);
      return { name: el.getAttribute("aria-label") || el.innerText?.slice(0, 40) || el.getAttribute("data-testid") || el.tagName, seen: now !== without && box.width > 0 && box.bottom > 0 && box.top < innerHeight, main: /rgb\(2\d\d, [5-9]\d, [2-6]\d\)/.test(orange), again };
    });
    // Round again. A video holds the keys for as many stops as it has buttons.
    if (stop?.again === "0") break;
    if (stop && stop.again === undefined) stops.push(stop);
  }
  return stops;
}

const KEYS: Array<{ screens: string[]; }> = [
  { screens: ["home-fresh", "plan-start-off", "new-video-empty"] },
  { screens: ["home", "knows"] },
  { screens: ["plan-start", "plan-script"] },
  { screens: ["check-plan", "cut-done"] },
  { screens: ["editor", "check-cut-plan"] },
  { screens: ["export", "done-first"] },
];
for (const { screens } of KEYS) test(`3. with the keyboard alone: ${screens.join(", ")}`, async ({ page, baseURL }) => {
  test.setTimeout(300_000);
  await open(page, baseURL!, screens, async (id) => {
    const stops = await tabbed(page, 120);
    const unseen = stops.filter((stop) => !stop.seen).map((stop) => stop.name);
    console.log(`KEYS ${id}: ${stops.length} stops, not seen: ${unseen.join(" · ") || "none"}. ${stops.slice(0, 12).map((stop) => stop.name).join(" · ")}`);
    expect(stops.length, `${id}: stops`).toBeGreaterThan(2);
    expect(unseen, `${id}: focus nobody can see`).toEqual([]);
    const main = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, a")].filter((el) => el.checkVisibility() && !(el as HTMLButtonElement).disabled && /rgb\(2\d\d, [5-9]\d, [2-6]\d\)/.test(getComputedStyle(el).backgroundColor) && el.getBoundingClientRect().width > 40 && !el.closest("[aria-hidden=true], [inert]")
      // Behind an open dialog it is out of reach, as it should be.
      && [...document.querySelectorAll("[role=dialog]")].filter((one) => (one as HTMLElement).checkVisibility()).every((one) => one.contains(el))).length);
    if (main) expect(stops.some((stop) => stop.main), `${id}: the main action`).toBe(true);
  });
});
