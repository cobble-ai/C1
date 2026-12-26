import { copyFileSync, mkdtempSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devices, expect, test, type Page } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { importInput, openEditor } from "./helpers";
import { chatInput, clip, makeClips, quiet, sendChat, shot, startBridge } from "./p29-errors-kit";
import { openPlan } from "./home-doors";

/**
 * Prompt 29: every failure says what happened and what to do, and "Something wrong?" makes a report with nothing
 * private in it. Everything is simulated: a stand-in agent, storage that answers "full", clips made here.
 * Run it twice: as it is, and with VITE_COBBLE_HOSTED=1 for the first screens of the hosted editor.
 */
const HOSTED = process.env.VITE_COBBLE_HOSTED === "1";
test.setTimeout(180_000);
test.beforeAll(makeClips);

/** Nothing raw may reach the screen. */
const RAW = /DOMException|TypeError|QuotaExceeded|Failed to|undefined|\{"type"|ENOTFOUND|getaddrinfo|API Error|\/login|OpenReel/;
const calm = async (page: Page) => expect(await page.locator("body").innerText()).not.toMatch(RAW);
const card = (page: Page) => page.getByTestId("agent-card-problem");
const engineInBrowser = (page: Page) => page.addInitScript(() => localStorage.setItem("cobble-transcribe-engine", "browser"));
const home = async (page: Page, port: number) => {
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").waitFor({ timeout: 60_000 });
};

/** Every write to this browser's storage fails as on a full disk, from `window.__full = true` on. */
const fullDisk = (page: Page) => page.addInitScript(() => {
  const full = () => (window as unknown as { __full?: boolean }).__full;
  const no = () => new DOMException("Encountered full disk while opening backing store for indexedDB.open.", "QuotaExceededError");
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) { if (full()) throw no(); return put.apply(this, args as never); };
  const write = FileSystemWritableFileStream.prototype.write;
  FileSystemWritableFileStream.prototype.write = function (...args) { return full() ? Promise.reject(no()) : write.apply(this, args as never); };
});
const fill = (page: Page) => page.evaluate(() => { (window as unknown as { __full: boolean }).__full = true; });

test.describe("the local editor", () => {
  test.skip(HOSTED, "the hosted run covers the first screens");

  test("1. no bridge: Home, Plan and the chat say so and offer the way back", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await home(page, port);
    await expect(page.getByTestId("home-connect")).toHaveText("Connect Claude", { timeout: 15_000 });
    await shot(page, "1-home");
    await openPlan(page);
    await expect(page.getByTestId("script-start").or(page.getByTestId("agent-panel")).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await shot(page, "1-plan");
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    await chatInput(page).fill("cut the pauses");
    await chatInput(page).press("Enter");
    await expect(page.getByTestId("agent-panel-why")).toContainText("Connect Claude, then send again. You can still edit by hand.");
    await expect(chatInput(page), "what they typed stays").toHaveValue("cut the pauses");
    await shot(page, "1-editor");
    await page.getByTestId("agent-connect").click();
    await page.waitForTimeout(600);
    await shot(page, "1-editor-connect");
    await calm(page);
  });

  test("1. no bridge: clips are still added and transcribed in the browser", async ({ page }) => {
    await quiet(page);
    await engineInBrowser(page);
    await page.goto(`/?bridgePort=${await freePort()}#/new-video`);
    await page.getByTestId("nv-files").setInputFiles([clip("good.mp4")]);
    await expect(page.getByTestId("nv-clip")).toHaveCount(1, { timeout: 60_000 });
    await shot(page, "1-newvideo");
    await calm(page);
  });

  test("1. the bridge stops in the middle of a request: the request ends and says so", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    const bridge = await startBridge(page, port);
    await sendChat(page, "sleep 60000");
    await expect(page.getByTestId("agent-panel")).toContainText(/Thinking|Working/, { timeout: 15_000 });
    await bridge.close();
    await expect(card(page)).toHaveAttribute("data-kind", "connection-lost", { timeout: 15_000 });
    await expect(card(page)).toContainText("Start the bridge again, then try again.");
    await expect(page.getByTestId("agent-panel")).not.toContainText(/Thinking \d/);
    await shot(page, "1b-midrun");
  });

  test("2. an old bridge: the chat says it, with Restart", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    const bridge = await startBridge(page, port, { stamp: "0.0.0-old" });
    await expect(page.getByTestId("agent-restart")).toHaveText("Restart the bridge", { timeout: 15_000 });
    await chatInput(page).fill("cut the pauses");
    await chatInput(page).press("Enter");
    await expect(page.getByTestId("bridge-restart-line").first()).toContainText("Cobble updated. Restart the bridge to carry on.", { timeout: 15_000 });
    await expect(page.getByTestId("bridge-restart").first()).toBeVisible();
    await shot(page, "2-editor");
    await bridge.close();
  });

  test("2. an old bridge: Home says Restart, and never that Claude is connected", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await home(page, port);
    const bridge = await startBridge(page, port, { stamp: "0.0.0-old" });
    await expect(page.getByTestId("home-connect")).toHaveText("Restart the bridge", { timeout: 20_000 });
    await shot(page, "2-home");
    await bridge.close();
  });

  test("3. signed out from the start: Home says it, Setup has the command", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await home(page, port);
    const bridge = await startBridge(page, port, { signedOut: true });
    await expect(page.getByTestId("home-connect")).toHaveText("Sign in to Claude", { timeout: 20_000 });
    await shot(page, "3-home");
    await page.getByTestId("home-connect").click();
    await expect(page.getByTestId("agent-panel-fix")).toContainText("Paste this in Terminal, and sign in");
    await expect(page.getByTestId("agent-panel-check")).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, "3-setup");
    await bridge.close();
  });

  test("3. signed out in the middle: the steps are in the card, the raw text is not", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    const bridge = await startBridge(page, port);
    await sendChat(page, "say working on it\nsleep 500\nsignedout");
    await expect(card(page)).toHaveAttribute("data-kind", "signed-out", { timeout: 20_000 });
    await expect(card(page).getByTestId("agent-panel-fix")).toBeVisible();
    await shot(page, "3-midrun");
    await calm(page);
    await bridge.close();
  });

  const LIMITS: Array<[string, string, RegExp]> = [
    ["Claude AI usage limit reached. Your limit will reset at 3pm (Europe/Prague).", "limit", /your Claude plan's limit\. It resets at 3.*You can still edit by hand/],
    ["Claude AI usage limit reached|1798300800", "limit", /your Claude plan's limit\. It resets (?:at|on) .*You can still edit by hand/],
    ["You've hit your limit · resets 3pm (Europe/Prague)", "limit", /your Claude plan's limit\. It resets at 3/],
    ["5-hour limit reached ∙ resets 3pm", "limit", /your Claude plan's limit\. It resets at 3/],
    ['API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit. Please try again later."}}', "limit", /your Claude plan's limit\. Try again later/],
    ['API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', "busy", /Claude is busy right now\. Wait a minute/],
    ["API Error: Connection error. (getaddrinfo ENOTFOUND api.anthropic.com)", "offline", /Check your internet/],
  ];
  test("4 and 5. the plan's limit, a busy Claude and no internet, in Claude Code's own words", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    const bridge = await startBridge(page, port);
    for (const [index, [words, kind, says]] of LIMITS.entries()) {
      await sendChat(page, `say Looking at it.\nfail ${words}`);
      await expect(card(page)).toHaveCount(index + 1, { timeout: 20_000 });
      await expect(card(page).last()).toHaveAttribute("data-kind", kind);
      await expect(card(page).last()).toContainText(says);
      if (index === 0 || index >= 5) { await page.waitForTimeout(400); await shot(page, `4-${index}-${kind}`); }
    }
    await expect(page.getByRole("button", { name: "Export", exact: true }), "the editor itself still works").toBeEnabled();
    await bridge.close();
  });

  test("5. no internet and no speech model yet: the clip stays, says why, and has Try again", async ({ page }) => {
    await quiet(page);
    await engineInBrowser(page);
    await page.route(/huggingface|hf\.co/, (route) => route.abort("internetdisconnected"));
    await page.goto(`/?bridgePort=${await freePort()}#/new-video`);
    await page.getByTestId("nv-files").setInputFiles([clip("good.mp4")]);
    await expect(page.getByTestId("nv-clip")).toHaveCount(1, { timeout: 60_000 });
    await expect(page.getByTestId("nv-clip-again")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("nv-clip")).toContainText(/internet/i);
    await shot(page, "5-newvideo");
    await calm(page);
  });

  test("6. a full disk: adding clips says it once and what to keep", async ({ page }) => {
    await quiet(page);
    await engineInBrowser(page);
    await fullDisk(page);
    await page.goto(`/?bridgePort=${await freePort()}#/new-video`);
    await page.getByTestId("nv-files").waitFor({ state: "attached", timeout: 60_000 });
    await fill(page);
    await page.getByTestId("nv-files").setInputFiles([clip("good.mp4"), clip("voice only.m4a")]);
    await expect(page.getByText("The disk is full", { exact: true })).toHaveCount(1, { timeout: 60_000 });
    await expect(page.getByText(/Keep the original files, free some space/)).toBeVisible();
    await expect(page.getByTestId("nv-clip")).toHaveCount(2, { timeout: 60_000 });
    await expect(page.getByText("The disk is full", { exact: true })).toHaveCount(1);
    await shot(page, "6-import");
    await calm(page);
  });

  test("6. a full disk: edits that can't be saved and an export that can't be written", async ({ page }) => {
    await quiet(page);
    await fullDisk(page);
    await openEditor(page, undefined, `/?bridgePort=${await freePort()}`);
    await fill(page);
    await page.evaluate(() => {
      const store = (window as unknown as { __openreelE2E: { project: { getState(): { project: object }; setState(next: object): void } } }).__openreelE2E.project;
      store.setState({ project: { ...store.getState().project, modifiedAt: Date.now(), name: "Edited" } });
    });
    await expect(page.getByText("Your edits aren't being saved")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Free some space and keep this tab open/)).toBeVisible();
    await shot(page, "6-autosave");
    await page.getByRole("button", { name: "Export", exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Export Video", exact: true }).click();
    await expect(page.getByText("The video wasn't exported")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/The disk is full, so the video wasn't saved\. Free some space, then export again\./).first()).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, "6-export");
    await calm(page);
  });

  test("7. clips that can't be read, on New video: each says why, the good ones are in", async ({ page }) => {
    await quiet(page);
    await engineInBrowser(page);
    await page.goto(`/?bridgePort=${await freePort()}#/new-video`);
    await page.getByTestId("nv-files").setInputFiles(["good.mp4", "voice only.m4a", "old camera.mov", "broken.mp4", "empty.mp4", "notes.txt"].map(clip));
    await expect(page.getByTestId("nv-clip")).toHaveCount(3, { timeout: 90_000 });
    await expect(page.getByTestId("nv-broken")).toHaveCount(3, { timeout: 60_000 });
    const broken = (name: string) => page.getByTestId("nv-broken").filter({ hasText: name });
    await expect(broken("broken.mp4")).toContainText("This file is broken or not a kind I can read.");
    await expect(broken("empty.mp4")).toContainText("This file is empty.");
    await expect(broken("notes.txt")).toContainText("This isn't a video, sound or picture.");
    await expect(page.getByTestId("nv-clip-no-picture")).toContainText("MP4 (H.264)");
    await shot(page, "7-newvideo");
    await calm(page);
  });

  test("7. the same in the editor's Media panel, and a file that goes away before it is read", async ({ page }) => {
    await quiet(page);
    await openEditor(page, undefined, `/?bridgePort=${await freePort()}`);
    await importInput(page).setInputFiles(["broken.mp4", "empty.mp4", "notes.txt"].map(clip));
    await expect(page.getByText("3 files weren't added")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/empty\.mp4: This file is empty\./)).toBeVisible();
    await shot(page, "7-editor");
    // Chosen, then its drive is pulled out: the page has the file's name but nothing behind it.
    const gone = join(mkdtempSync(join(tmpdir(), "cobble-gone-")), "on a stick.mp4");
    copyFileSync(clip("good.mp4"), gone);
    await importInput(page).evaluate((input) => {
      input.addEventListener("change", (event) => { if (!(window as unknown as { __go?: boolean }).__go) event.stopImmediatePropagation(); }, { capture: true });
      window.addEventListener("change", (event) => { if (event.target === input && !(window as unknown as { __go?: boolean }).__go) event.stopImmediatePropagation(); }, { capture: true });
    });
    await importInput(page).setInputFiles(gone);
    unlinkSync(gone);
    await importInput(page).evaluate((input) => { (window as unknown as { __go: boolean }).__go = true; input.dispatchEvent(new Event("change", { bubbles: true })); });
    await expect(page.getByText("on a stick.mp4 wasn't added")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("This file has moved or its drive is gone. Find it, then add it again.")).toBeVisible();
    await shot(page, "7-gone");
    await calm(page);
  });

  test("8. a browser without video tools, and a phone: the first screen says what to do", async ({ browser }) => {
    const plain = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const old = await plain.newPage();
    await old.addInitScript(() => { for (const key of ["VideoDecoder", "VideoEncoder"]) delete (window as unknown as Record<string, unknown>)[key]; });
    await old.goto("/");
    await expect(old.getByTestId("browser-problem")).toContainText("This browser can't edit video", { timeout: 60_000 });
    await expect(old.getByTestId("browser-problem")).toContainText("Open this page in Chrome or Edge.");
    await shot(old, "8-no-video");
    await plain.close();
    const { defaultBrowserType: _type, ...iphone } = devices["iPhone 15"];
    const small = await browser.newContext(iphone);
    const phone = await small.newPage();
    await phone.addInitScript(() => Object.defineProperty(navigator, "userAgentData", { get: () => undefined }));
    await phone.goto("/");
    await expect(phone.getByTestId("browser-problem")).toContainText("Open Cobble on a computer", { timeout: 60_000 });
    await shot(phone, "8-phone");
    await phone.getByTestId("browser-anyway").click();
    await expect(phone.getByTestId("browser-problem")).toHaveCount(0);
    await small.close();
  });

  /** What must never be in a report. Each is put where it could leak from: the project, a clip, a script, an error. */
  const SECRETS = ["Vesna Kovalenko", "Kovalenko", "Lumenbakery", "lumenbakery launch", "sourdough", "vesna@lumenbakery.example", "sk-ant-api03-Zx9Qw8Er7Ty6Ui5Op4", "/Users/vesna", "My Shoot", "lumen final.mov", "bakery.internal", "token=abc"];
  const clean = (text: string) => { for (const secret of SECRETS) expect(text.toLowerCase(), secret).not.toContain(secret.toLowerCase()); };

  test("B. Something wrong?: shown whole, nothing private in it, nothing sent, copied by hand", async ({ page, context }) => {
    await quiet(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const port = await freePort();
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    const bridge = await startBridge(page, port);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const store = (window as unknown as { __openreelE2E: { project: { getState(): { project: Record<string, any> }; setState(next: object): void } } }).__openreelE2E.project;
      const { project } = store.getState();
      const [first, ...rest] = project.mediaLibrary.items;
      store.setState({ project: { ...project, name: "Lumenbakery launch", modifiedAt: Date.now(), mediaLibrary: { ...project.mediaLibrary, items: [{ ...first, name: "lumen final.mov" }, ...rest] } } });
    });
    await sendChat(page, "say Hello Vesna.\nfail Could not open Lumenbakery launch: our sourdough takes three days (/Users/vesna/My Shoot/lumen final.mov)");
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => {
      const throwLater = (message: string) => setTimeout(() => { throw new TypeError(message); });
      throwLater("Could not read \"/Users/vesna/My Shoot/lumen final.mov\" for Lumenbakery launch");
      throwLater("Request failed for vesna@lumenbakery.example at https://bakery.internal:9443/x?token=abc123 with sk-ant-api03-Zx9Qw8Er7Ty6Ui5Op4");
    });
    await page.waitForTimeout(1200);
    // The speech model for the clip that was added still loads (from its own host, or the bridge here), and is no part of the report.
    const asked: string[] = [];
    page.on("request", (request) => { if (!request.url().startsWith(new URL(page.url()).origin) && !/^(?:blob|data):/.test(request.url())) asked.push(request.url()); });
    const posted: string[] = [];
    page.on("request", (request) => { if (request.method() !== "GET") posted.push(request.url()); });
    await page.getByRole("button", { name: "Help", exact: true }).or(page.getByRole("menuitem", { name: "Help", exact: true })).first().click();
    await page.getByRole("menuitem", { name: "Something wrong?" }).click();
    const text = page.getByTestId("problem-report-text");
    await expect(text).toContainText("Cobble problem report");
    const shown = await text.innerText();
    console.log(shown);
    clean(shown);
    expect(shown).toMatch(/Screen: Editor/);
    expect(shown).toMatch(/Clips: 1 clip, /);
    expect(shown).toMatch(/Claude stopped with an unknown error/);
    expect(shown).toMatch(/TypeError/);
    expect(shown).toMatch(/Bridge: .*up to date/);
    expect(shown, "no query strings, addresses or ports").not.toMatch(/https?:|\?|localhost|127\.0\.0\.1|@|\//);
    await shot(page, "b-report");
    await page.getByTestId("problem-report-copy").click();
    await expect(page.getByTestId("problem-report-copy")).toHaveText("Copied");
    expect((await page.evaluate(() => navigator.clipboard.readText())).trim(), "what is copied is what is shown").toBe(shown.trim());
    expect(asked.filter((url) => !/huggingface|hf\.co|^http:\/\/127\.0\.0\.1:/.test(url)), "nothing leaves this computer").toEqual([]);
    expect(posted).toEqual([]);
    clean(await page.evaluate(() => sessionStorage.getItem("cobble-problem-log") ?? ""));
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("problem-report")).toHaveCount(0);
    await bridge.close();
  });

  test("B. reachable from Home's profile menu, New video and the crash screen, which keeps the log over a reload", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await home(page, port);
    await page.getByTestId("profile-menu").or(page.getByTestId("home-profile")).first().click();
    await shot(page, "b-menu");
    await page.getByTestId("menu-something-wrong").click();
    await expect(page.getByTestId("problem-report-text")).toContainText("Screen: Home");
    await shot(page, "b-report-home");
    await page.keyboard.press("Escape");
    await page.goto(`/?bridgePort=${port}#/new-video`);
    await page.getByTestId("something-wrong").first().click();
    await expect(page.getByTestId("problem-report-text")).toContainText("Screen: New video");
    await page.keyboard.press("Escape");
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const store = (window as unknown as { __openreelE2E: { project: { getState(): { project: object }; setState(next: object): void } } }).__openreelE2E.project;
      // A name React can't draw, in the header: outside every panel, so the whole screen goes.
      store.setState({ project: { ...store.getState().project, name: { not: "a name" } } });
    });
    await expect(page.getByTestId("crash-screen")).toBeVisible({ timeout: 20_000 });
    await shot(page, "b-crash");
    await page.getByTestId("crash-screen").getByTestId("something-wrong").click();
    await expect(page.getByTestId("problem-report-text")).toContainText("The screen crashed");
    await shot(page, "b-crash-report");
    await page.keyboard.press("Escape");
    await page.getByTestId("crash-home").click();
    await page.getByTestId("home-plan-video").waitFor({ timeout: 60_000 });
    await page.getByTestId("profile-menu").or(page.getByTestId("home-profile")).first().click();
    await page.getByTestId("menu-something-wrong").click();
    await expect(page.getByTestId("problem-report-text")).toContainText("The screen crashed");
  });
});

test.describe("the hosted editor's first screens", () => {
  test.skip(!HOSTED, "needs VITE_COBBLE_HOSTED=1");

  test("1, 2 and 3. no bridge, an old one and a signed-out Claude: Setup says which, and has the report", async ({ page }) => {
    await quiet(page);
    const port = await freePort();
    await page.goto(`/?bridgePort=${port}`);
    await expect(page.getByTestId("hosted-setup")).toBeVisible({ timeout: 60_000 });
    await shot(page, "h-1");
    let bridge = await startBridge(page, port, { signedOut: true });
    await expect(page.getByTestId("hosted-setup")).toContainText(/sign/i, { timeout: 20_000 });
    await page.waitForTimeout(1500);
    await shot(page, "h-3");
    await bridge.close();
    await page.reload();
    bridge = await startBridge(page, port, { stamp: "old" });
    await expect(page.getByTestId("hosted-setup")).toContainText(/out of date/i, { timeout: 30_000 });
    await shot(page, "h-2");
    await page.getByTestId("something-wrong").first().click();
    await expect(page.getByTestId("problem-report-text")).toContainText(/Bridge: .*out of date/);
    await shot(page, "h-report");
    await bridge.close();
  });

  for (const [name, agent] of [
    ["Safari", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15"],
    ["Firefox", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0"],
  ] as const) {
    test(`8. ${name}: use Chrome or Edge`, async ({ browser }) => {
      const context = await browser.newContext({ userAgent: agent, viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.addInitScript(() => Object.defineProperty(navigator, "userAgentData", { get: () => undefined }));
      await quiet(page);
      await page.goto("/");
      await expect(page.locator("body")).toContainText(/Chrome or Edge/, { timeout: 60_000 });
      await shot(page, `h-8-${name}`);
      await context.close();
    });
  }
});
