import type { Page } from "@playwright/test";
import { measure } from "./p28-measure";

/**
 * What one tap opens on a screen: every control that says it opens something (a menu, a tab, a folded part, "…", "More")
 * is pressed once, what it shows is noted, and it is closed again. Used to check that no action got lost (prompt 28).
 */
export interface Found { key: string; name: string; tap?: string }
/** Pressing these would start work, leave the screen or change the person's things. */
const LEAVE_ALONE = /\b(delete|forget|export|send|plan it|make|start|skip|stop|connect|undo|redo|play|build|save|accept|apply|record|remove|new project|open the)\b/i;
const OPENERS = '[aria-expanded="false"], [aria-haspopup]:not([aria-expanded="true"]), summary, [role="tab"][aria-selected="false"], [data-opens]';

export const keyOf = (action: { role: string; name: string; testId?: string | null }) => action.testId || `${action.role}:${action.name}`;

export async function crawl(page: Page, done: Set<string>, group = "", budget = 60_000): Promise<Found[]> {
  const found: Found[] = (await measure(page)).actions.map((action) => ({ key: keyOf(action), name: action.name }));
  const names = await page.evaluate((selector) => [...document.querySelectorAll<HTMLElement>(selector)].flatMap((el, i) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || !el.checkVisibility({ opacityProperty: false, visibilityProperty: true })) return [];
    el.dataset.crawl = String(i);
    return [{ at: String(i), name: `${el.dataset.testid ?? ""}|${(el.getAttribute("aria-label") ?? el.innerText ?? "").trim().slice(0, 40)}` }];
  }), OPENERS);
  const at = page.url();
  const until = Date.now() + budget;
  for (const { at: index, name } of names) {
    // The same menu on the next screen of a group is not pressed again; "More" on another group's screen is another menu.
    if (Date.now() > until) break;
    if (done.has(`${group}|${name}`) || LEAVE_ALONE.test(name.split("|")[1])) continue;
    done.add(`${group}|${name}`);
    const control = page.locator(`[data-crawl="${index}"]`).first();
    if (!(await control.count())) continue;
    await control.click({ timeout: 1500 }).catch(() => undefined);
    await page.waitForTimeout(200);
    for (const action of (await measure(page)).actions) found.push({ key: keyOf(action), name: action.name, tap: name });
    if (page.url() !== at) break;
    await page.keyboard.press("Escape");
    // Still open: a second press closes a folded part.
    if (await control.count() && (await control.getAttribute("aria-expanded")) === "true") await control.click({ timeout: 1500 }).catch(() => undefined);
  }
  return found;
}

const LONG = "The very long story of how one small export bug ate four whole days, my weekend and Donaudampfschifffahrtsgesellschaftskapitän as well";
/** The person's own words on this screen, as long and as short as they get: does anything break? Everything is put back after. */
export async function stretch(page: Page, own: readonly string[]): Promise<Record<"long" | "short", Array<{ kind: string; text: string; with?: string; selector: string }>>> {
  const key = (one: { kind: string; selector: string }) => `${one.kind}|${one.selector}`;
  const before = new Set((await measure(page)).clipped.map(key));
  const out = { long: [], short: [] } as Awaited<ReturnType<typeof stretch>>;
  for (const [size, words] of [["long", LONG], ["short", "Hi"]] as const) {
    await page.evaluate(([selectors, text]) => {
      const kept: Array<[Text, string]> = [];
      for (const el of document.querySelectorAll(selectors.join(","))) {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
          // Dates and lengths are the app's to write: they are never this long.
          if (!node.data.trim() || node.parentElement?.closest("time, button.cb-round, [data-fixed]") || kept.some(([one]) => one === node)) continue;
          kept.push([node, node.data]);
          node.data = text;
          break; // One long text in each place, not one in each word of it.
        }
      }
      (window as unknown as { p28Kept: typeof kept }).p28Kept = kept;
    }, [own, words] as const);
    await page.waitForTimeout(150);
    out[size] = (await measure(page)).clipped.filter((one) => !before.has(key(one)));
    if (process.env.P28_STRETCH_SHOTS && out[size].length) await page.screenshot({ path: `${process.env.P28_STRETCH_SHOTS}/${Date.now()}-${size}.png` });
    await page.evaluate(() => { for (const [node, data] of (window as unknown as { p28Kept: Array<[Text, string]> }).p28Kept) node.data = data; });
  }
  return out;
}
