import { crawl, stretch, type Found } from "./p28-crawl";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { GPU_ARGS } from "./env";
import { broken } from "./p28-limits";
import { OWN, measure, type Measure } from "./p28-measure";
import { GROUPS, OWN_TEXTS, SCREENS, freePort, shoot, type Ctx, type Group } from "./p28-screens";

/**
 * Prompt 28: walks every screen (p28-screens.ts) at 1280×800 and at 1440×900, takes its picture and counts what is on
 * it (p28-measure.ts). It reports; it never fails on a count or on a screen it could not open.
 *
 *   P28_OUT=<folder>   where <size>/<id>.png and measure.json go (default: a new temporary folder)
 *   P28_CHECK=1        a limit broken without a written reason (p28-limits.ts) fails
 *   P28_ONLY=a,b       only these groups or screens; the rest of an existing measure.json is kept
 *
 * measure.json: { "<size>": { "<id>": Measure } }. missed.json: { "<size>": { "<id>": why } }.
 */
const OUT = process.env.P28_OUT || mkdtempSync(join(tmpdir(), "cobble-p28-walk-"));
const ONLY = (process.env.P28_ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const SIZES = [{ width: 1280, height: 800 }, { width: 1440, height: 900 }];
const OPEN_MS = 45_000;

/** Nothing leaves this computer: every other address is unknown to this browser (a speech model, a font, a site). */
test.use({ launchOptions: { args: [...GPU_ARGS, "--autoplay-policy=no-user-gesture-required", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1"] } });

type Kept<T> = Record<string, Record<string, T>>;
function read<T>(name: string): Kept<T> {
  const file = join(OUT, name);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Kept<T>) : {};
}
const write = (name: string, value: unknown) => writeFileSync(join(OUT, name), `${JSON.stringify(value, null, 1)}\n`);
const wanted = (group: Group) => group.screens.filter((s) => !ONLY.length || ONLY.includes(group.id) || ONLY.includes(s.id));

async function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took over ${Math.round(ms / 1000)} s`)), ms); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}
/** Addresses the app asked for that were not this computer. None was reached. */
const outside = new Set<string>();
const line = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\u001b\[\d+m/g, "").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 3).join(" | ").slice(0, 400);

for (const size of SIZES) {
  const key = `${size.width}x${size.height}`;
  test(`every screen at ${key}`, async ({ playwright, launchOptions, baseURL }) => {
    test.setTimeout(45 * 60_000);
    mkdirSync(join(OUT, key), { recursive: true });
    const missed: Record<string, string> = {};
    const measured: Record<string, Measure> = {};
    for (const group of GROUPS) {
      const screens = wanted(group);
      // A browser of its own for each group: the browser itself can crash, and that must not cost the groups after it.
      if (screens.length) await walkGroup(() => playwright.chromium.launch(launchOptions), baseURL!, group, screens, size, key, measured, missed);
    }

    const all = read<Measure>("measure.json");
    const gone = read<string>("missed.json");
    all[key] = { ...all[key], ...measured };
    gone[key] = { ...gone[key], ...missed };
    for (const id of Object.keys(measured)) delete gone[key][id];
    for (const id of Object.keys(missed)) delete all[key][id];
    // In the list's order, whatever order they were taken in.
    all[key] = Object.fromEntries(SCREENS.flatMap((s) => (all[key][s.id] ? [[s.id, all[key][s.id]]] : [])));
    write("measure.json", all);
    write("missed.json", gone);

    console.log(`\nP28 ${key}: ${Object.keys(measured).length} screens, ${Object.keys(missed).length} not opened. In ${OUT}`);
    console.log("id | words | own words | small | contrast | mains | actions");
    for (const [id, m] of Object.entries(measured)) console.log(`${id} | ${m.words} | ${m.ownWords} | ${m.small.length} | ${m.contrast.length} | ${m.mains.length} | ${m.actions.length}`);
    console.log(`Asked for and not reached: ${[...outside].join(", ") || "nothing"}`);
    for (const [id, why] of Object.entries(missed)) console.log(`NOT OPENED ${id}: ${why}`);
    const limits = Object.entries(measured).flatMap(([id, m]) => broken(id, m).map((what) => `${id}: ${what}`));
    for (const one of limits) console.log(`LIMIT ${key} ${one}`);
    if (process.env.P28_CHECK) { expect(missed).toEqual({}); expect(limits).toEqual([]); }
  });
}

/** With P28_ACTIONS=1: what each screen offers at rest and one tap away (p28-actions.spec.ts checks the list). */
const reached: Record<string, Found[]> = {};
const tapped = new Set<string>();

async function walkGroup(launch: () => Promise<Browser>, base: string, group: Group, screens: Group["screens"], size: { width: number; height: number }, key: string, measured: Record<string, Measure>, missed: Record<string, string>): Promise<void> {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let ctx: Ctx | undefined;
  const close = async () => {
    if (ctx) await Promise.resolve(group.tearDown?.(ctx)).catch(() => undefined);
    await within(Promise.resolve(browser?.close()), 20_000, "closing the browser").catch(() => undefined);
    ctx = undefined;
    context = undefined;
    browser = undefined;
  };
  const start = async () => {
    browser = await launch();
    context = await browser.newContext({ viewport: size, baseURL: base, storageState: { cookies: [], origins: [] }, permissions: ["clipboard-read", "clipboard-write"] });
    context.on("request", (request) => { const { protocol, hostname } = new URL(request.url()); if (/^http|^ws/.test(protocol) && !/^(127\.0\.0\.1|(.*\.)?localhost)$/.test(hostname)) outside.add(hostname); });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    ctx = { page, base, port: await freePort(), shoot, ids: {} };
    await within(group.setUp(ctx), 240_000, `setting up ${group.id}`);
  };
  const walk = async (screen: Group["screens"][number]) => {
    if (!ctx) await start();
    const { page } = ctx!;
    const limit = screen.timeout ?? OPEN_MS;
    await within((async () => { await group.rest?.(ctx!); await screen.open(ctx!); })(), limit, "opening it");
    // What slides or fades in has done so; the pointer is off everything.
    await page.mouse.move(0, 0);
    await page.waitForTimeout(700);
    await within(page.screenshot({ path: join(OUT, key, `${screen.id}.png`) }), 30_000, "its picture");
    measured[screen.id] = await within(measure(page, OWN_TEXTS), 60_000, "measuring it");
    console.log(`P28 ${key} ${screen.id}: ${measured[screen.id].words} words`);
    if (process.env.P28_STRETCH) {
      const broke = await within(stretch(page, OWN), 60_000, "stretching it");
      for (const [size, found] of Object.entries(broke)) for (const one of found) console.log(`STRETCH ${key} ${screen.id} ${size}: ${one.kind} “${one.text.slice(0, 60)}”${one.with ? ` with “${one.with.slice(0, 40)}”` : ""} ${one.selector}`);
    }
    if (process.env.P28_ACTIONS) { reached[screen.id] = await within(crawl(page, tapped, `${group.id}/${screen.id.split("-").slice(0, 2).join("-")}`), 100_000, "pressing what opens").catch(() => []); writeFileSync(join(OUT, "reached.json"), JSON.stringify(reached)); }
  };
  for (const screen of screens) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await walk(screen);
        break;
      } catch (error) {
        const crashed = browser !== undefined && !(browser as Browser).isConnected();
        const why = `${crashed ? "the browser crashed; " : ""}${line(error)}`;
        console.log(`P28 ${key} ${screen.id}: NOT OPENED (try ${attempt}): ${why}`);
        if (attempt === 2) missed[screen.id] = why;
        await ctx?.page.screenshot({ path: join(OUT, key, `_missed-${screen.id}.png`), timeout: 10_000 }).catch(() => undefined);
        // The next try, or the next screen, starts from a new page, set up again.
        await close();
      }
    }
  }
  await close();
}
