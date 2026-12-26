import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { GPU_ARGS } from "./env";
import { keyOf } from "./p28-crawl";
import { measure } from "./p28-measure";
import { GROUPS, freePort, shoot, type Ctx } from "./p28-screens";

/**
 * Prompt 28 took most of the words off the screens and lost nothing: every action the app offered before (p28-actions.json,
 * written by walking the app as it was) is still there, on its screen or one press away. `now` says where; the ones
 * that have another name, or that wait for something first, are in MOVED with the reason.
 */
interface Place { on: string; tap?: string; see: string }
const EARLIER = JSON.parse(readFileSync(new URL("./p28-actions.json", import.meta.url), "utf8")) as Record<string, { name: string; was: string[]; now?: Place }>;

interface Moved { was: string[]; on: string; /** Pressed first, in order: a data-testid or "role:name". */ taps?: string[]; files?: string; fill?: [string, string]; /** What the pointer is on. */ hover?: string; see: string[]; why?: string }
const MOVED: Moved[] = [
  { was: ["first-run-make-talking", "first-run-make-build-in-public", "first-run-make-tutorials", "first-run-make-vlogs"], on: "first-run-about", taps: ["first-run-skip"], see: ["first-run-make-talking", "first-run-make-build-in-public", "first-run-make-tutorials", "first-run-make-vlogs"], why: "one question at a time" },
  { was: ["first-run-cadence-most-days", "first-run-cadence-few-a-week", "first-run-cadence-weekly", "first-run-cadence-less-often"], on: "first-run-about", taps: ["first-run-skip", "first-run-skip"], see: ["first-run-cadence-most-days", "first-run-cadence-few-a-week", "first-run-cadence-weekly", "first-run-cadence-less-often"], why: "the third question" },
  { was: ["first-run-next"], on: "first-run-about", fill: ["first-run-name", "Sam"], see: ["first-run-next"], why: "\"Skip\" becomes \"Next\" with an answer" },
  { was: ["button:Claude Code", "button:Codex", "button:Cursor"], on: "setup-local", taps: ["setup-others"], see: ["button:Claude Code", "button:Codex", "button:Cursor"] },
  { was: ["first-run-find-style"], on: "first-run-style", files: "first-run-style-files", see: ["first-run-find-style"], why: "there once a video is chosen" },
  { was: ["find-my-style"], on: "style-empty", files: "style-files", see: ["find-my-style"], why: "there once a video is chosen" },
  { was: ["home-new", "home-sample"], on: "home", taps: ["home-more"], see: ["home-new", "home-sample"] },
  { was: ["nv-tab-paste", "nv-tab-none"], on: "new-video-empty", see: ["nv-paste", "nv-continue"], why: "with no script yet the box is there, and leaving it empty is \"no plan\"" },
  { was: ["button:Project menu"], on: "editor-empty", see: ["button:New Project, Project menu"], why: "it carries the video's name" },
  { was: ["button:Images", "button:Sort media"], on: "editor-media-all", taps: ["media-search"], see: ["button:Images", "button:Sort media"] },
  { was: ["plan-layout"], on: "tour-plan", see: ["plan-layout"] },
  { was: ["script-layout"], on: "plan-script", see: ["script-layout"] },
  { was: ["button:Skip, keep the recommended one"], on: "cut-question", see: ["button:Skip"] },
  { was: ["button:Close this line", "idea-not-for-me"], on: "home", hover: "home-row", see: ["row-no"], why: "\"Not this one\", on the row (prompt 30)" },
  { was: ["idea-answer"], on: "home", taps: ["row-ask"], see: ["slot-tap"], why: "a row is the question, its answers are under the box (prompt 30)" },
  { was: ["preview-voice", "preview-read-rest", "preview-export-draft", "preview-compare"], on: "plan-preview", taps: ["preview-more"], see: ["preview-voice", "preview-read-rest", "preview-export-draft", "preview-compare"] },
  { was: ["button:Open your whole style"], on: "plan-your-style", see: ["button:How you cut"] },
  { was: ["button:Build again"], on: "cut-again", see: ["button:Cut again"] },
  { was: ["textbox:Search markers", "combobox:Filter by type", "combobox:Filter by colour", "markers-export-chapters", "markers-export-webvtt", "markers-copy-youtube", "markers-export-csv", "markers-export-edl"], on: "editor-markers", taps: ["button:Add marker at playhead"], see: ["textbox:Search markers", "combobox:Filter by type", "combobox:Filter by colour", "markers-export-chapters", "markers-export-webvtt", "markers-copy-youtube", "markers-export-csv", "markers-export-edl"], why: "there once there is a marker" },
  { was: ["textbox:Average watch (s)", "textbox:Shares", "textbox:Saves", "button:Paste from Instagram"], on: "trials", taps: ["trial-add-numbers"], see: ["textbox:Average watch (s)", "textbox:Shares", "textbox:Saves", "button:Paste from Instagram"] },
  { was: ["radio:Twitter", "radio:Facebook", "radio:LinkedIn"], on: "export", taps: ["export-more"], see: ["radio:Twitter", "radio:Facebook", "radio:LinkedIn"] },
  { was: ["radio:This cut", "radio:Your last video"], on: "beside-last", see: ["radio:This one", "radio:The last one"] },
  { was: ["button:Mac or Linux (Terminal)", "button:Windows (PowerShell)"], on: "setup-waiting", taps: ["button:3. Run one command"], see: ["hosted-os"], why: "the command for this computer, and one press for the other" },
  { was: ["style-overlaysPerMinute"], on: "style", taps: ["style-edit"], see: ["style-overlaysPerMinute"] },
  { was: ["button:Reset speed, volume and fades"], on: "editor-clip", see: ["button:Reset"] },
  { was: ["button:Pop words", "spinbutton:Caption text size"], on: "editor-caption", see: ["button:Pop words", "spinbutton:Caption text size"] },
  { was: ["spinbutton:Duration", "textbox:Prefix"], on: "editor-overlay", see: ["spinbutton:Duration", "textbox:Prefix"] },
  { was: ["button:Loop first 3s", "button:Export these"], on: "editor-versions", taps: ["button:More for versions"], see: ["button:Loop first 3s", "button:Export these"] },
  { was: ["button:Main · main"], on: "editor-versions", see: ["button:New from this", "version-picker"], why: "with one version there is nothing to switch to; the list is there from the second one" },
  { was: ["button:Toggle false colour", "button:No dropped frames during this playback"], on: "editor-clip", taps: ["button:Preview options"], see: ["~false colour", "~show dropped frame indicator"], why: "off the footage, in the preview's menu (prompt 29)" },
  { was: ["check-undo", "check-fine"], on: "check-cut-plan", taps: ["check-more"], see: ["check-undo", "check-fine"] },
  { was: ["check-option-first"], on: "check-cut-plan", taps: ["check-more"], see: ["check-option-first"] },
];
/** Not on a screen any more, on purpose. */
const GONE: Record<string, string> = {
  "button:Dismiss notification": "the finished video says it on the screen itself, so there is no notification to dismiss",
};

test.use({ launchOptions: { args: [...GPU_ARGS, "--autoplay-policy=no-user-gesture-required", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1"] } });

test("every earlier action has a place written down", () => {
  const moved = new Set(MOVED.flatMap((one) => one.was));
  expect(Object.keys(EARLIER).filter((key) => !EARLIER[key].now && !moved.has(key) && !GONE[key])).toEqual([]);
  expect(Object.keys(EARLIER).length).toBeGreaterThan(600);
  expect(MOVED.filter((one) => (one.taps?.length ?? 0) > 1).map((one) => one.why)).toEqual(["the third question"]);
});

/** What is on the page, further down a list too, by data-testid and by "role:name". */
async function offered(page: Page): Promise<Set<string>> {
  const { actions } = await measure(page, [], true);
  return new Set(actions.flatMap((action) => [keyOf(action), `${action.role}:${action.name}`, `~${action.name.toLowerCase()}`]));
}
const has = (set: Set<string>, see: string, name = "") => set.has(see) || Boolean(name && set.has(`~${name.toLowerCase()}`)) || [...set].some((one) => /^\w+:/.test(see) && one.startsWith(see));
async function press(page: Page, what: string): Promise<void> {
  const [testId, full] = what.includes("|") ? what.split("|") : /^\w+:/.test(what) ? ["", what.slice(what.indexOf(":") + 1)] : [what, ""];
  const label = full.split("\n")[0];
  const ways = [
    ...(testId && label ? [page.getByTestId(testId).and(page.getByLabel(label, { exact: false }))] : []),
    ...(testId ? [page.getByTestId(testId)] : [page.getByRole("button", { name: label, exact: true }), page.getByRole("tab", { name: label, exact: true }), page.getByRole("menuitem", { name: label, exact: true }), page.getByLabel(label, { exact: false }), page.getByText(label, { exact: true })]),
  ];
  for (const way of ways) {
    const control = way.filter({ visible: true });
    if (!(await control.count())) continue;
    await control.first().click({ timeout: 5_000 });
    return page.waitForTimeout(350);
  }
  throw new Error(`nothing to press: ${what}`);
}

for (const group of GROUPS) {
  const spots = group.screens.flatMap((screen) => {
    const moved = MOVED.filter((one) => one.on === screen.id).map((one) => ({ screen, taps: one.taps ?? [], see: one.see.map((key) => ({ see: key, name: "" })), files: one.files, fill: one.fill, hover: one.hover }));
    const plain = moved.filter((one) => !one.taps.length && !one.files && !one.fill && !one.hover);
    const here = Object.values(EARLIER).filter((one) => one.now?.on === screen.id);
    const byTap = new Map<string, Array<{ see: string; name: string }>>();
    for (const one of here) byTap.set(one.now!.tap ?? "", [...(byTap.get(one.now!.tap ?? "") ?? []), { see: one.now!.see, name: one.name }]);
    // What needs no press first: one opening of the screen shows all of it.
    const rest = [...(byTap.get("") ?? []), ...plain.flatMap((one) => one.see)];
    byTap.delete("");
    return [
      ...(rest.length ? [{ screen, taps: [], see: rest, files: undefined, fill: undefined, hover: undefined }] : []),
      ...[...byTap].map(([tap, see]) => ({ screen, taps: [tap], see, files: undefined, fill: undefined, hover: undefined })),
      ...moved.filter((one) => !plain.includes(one)),
    ];
  });
  if (!spots.length) continue;
  test(`${group.id}: nothing that could be done is lost, and each is a press away`, async ({ playwright, launchOptions, baseURL }) => {
    test.setTimeout(20 * 60_000);
    let browser: Browser | undefined;
    let ctx: Ctx | undefined;
    let at = "";
    const close = async () => { if (ctx) await Promise.resolve(group.tearDown?.(ctx)).catch(() => undefined); await browser?.close().catch(() => undefined); ctx = undefined; at = ""; };
    const lost: string[] = [];
    for (const spot of spots) {
      let missing: string[] = [];
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          if (!ctx) {
            browser = await playwright.chromium.launch(launchOptions);
            const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL, storageState: { cookies: [], origins: [] }, permissions: ["clipboard-read", "clipboard-write"] });
            const page = await context.newPage();
            page.setDefaultTimeout(20_000);
            ctx = { page, base: baseURL!, port: await freePort(), shoot, ids: {} };
            await group.setUp(ctx);
          }
          const { page } = ctx;
          // A screen that was only looked at is still open.
          if (at !== spot.screen.id) {
            await group.rest?.(ctx);
            // The tour goes one way: from a fresh start its earlier steps come first.
            if (group.id === "sample" && !at) for (const before of group.screens.slice(0, group.screens.indexOf(spot.screen))) await before.open(ctx);
            await spot.screen.open(ctx);
            await page.waitForTimeout(500);
          }
          at = spot.taps.length || spot.fill || spot.files ? "?" : spot.screen.id;
          for (const tap of spot.taps) await press(page, tap);
          if (spot.fill) await page.getByTestId(spot.fill[0]).fill(spot.fill[1]);
          if (spot.hover) await page.getByTestId(spot.hover).first().hover();
          if (spot.files) await page.getByTestId(spot.files).setInputFiles({ name: "mine.mp4", mimeType: "video/mp4", buffer: Buffer.from("not really a video") });
          let there = await offered(page);
          missing = spot.see.filter((one) => !has(there, one.see, one.name)).map((one) => one.see);
          for (let wait = 0; missing.length && wait < 4; wait++) { await page.waitForTimeout(700); there = await offered(page); missing = spot.see.filter((one) => !has(there, one.see, one.name)).map((one) => one.see); }
          if (!missing.length) break;
        } catch (error) { missing = [`could not get there: ${String(error).split("\n")[0]}`]; }
        await close();
      }
      if (missing.length) { lost.push(`${spot.screen.id}${spot.taps.length ? ` > ${spot.taps.join(" > ")}` : ""}: ${missing.join(", ")}`); console.log(`LOST ${lost.at(-1)}`); }
    }
    await close();
    expect(lost).toEqual([]);
  });
}
