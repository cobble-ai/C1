import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort } from "./cobble-bridge";
import { adoptManifestWords, planShoot, REPO } from "./plan-flow-lib";
import { openPlan } from "./home-doors";

/**
 * Prompt 13, part 7: the journey a first-time person takes, in a fresh browser profile with no agent connected.
 * First run (every screen skipped once and filled once, and a reload resumes), Home, then Plan a video → Script →
 * Film → I've filmed it → New video → Plan → Make the cut → Editor → Check → Export → the end screen → Plan your next
 * video, and Home's stage and button for both videos. Also: a returning person, and every connection pill state.
 * Test builds leave the first run out unless the address has ?welcome (first-run-gate.ts); the real build always shows it.
 * COBBLE_JOURNEY_SHOTS=<dir> saves a screenshot of each screen (generated footage only).
 */

type Hook = { __openreelE2E: { project: { getState(): any } } };
const SHOTS = process.env.COBBLE_JOURNEY_SHOTS;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function fresh(page: Page, port: number, welcome = true) {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-transcribe-engine", "companion");
  });
  await page.goto(`/?${welcome ? "welcome&" : ""}bridgePort=${port}`);
}

const profile = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("cobble-profile") ?? "{}").state ?? {});

test.describe.configure({ mode: "serial" });

test("first run: every screen filled once, and a reload resumes where it was", async ({ page }) => {
  const port = await freePort();
  await fresh(page, port);
  const run = page.getByTestId("first-run");
  await expect(run).toHaveAttribute("data-step", "welcome", { timeout: 30_000 });
  await expect(run).toContainText("You film it. I cut it.");
  await expect(run).toContainText("Your footage stays on this computer.");
  await shot(page, "01-first-run-welcome");
  await page.getByTestId("first-run-start").click();
  await expect(run).toHaveAttribute("data-step", "about");
  // One question at a time: the name, what they make, how often (prompt 28).
  await page.getByTestId("first-run-name").fill("Peter");
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-make-talking").click();
  await page.getByTestId("first-run-make-build-in-public").click();
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-cadence-few-a-week").click();
  await shot(page, "02-first-run-about");
  await expect.poll(() => profile(page)).toMatchObject({ name: "Peter", makes: ["talking", "build-in-public"], cadence: "few-a-week", firstRunStep: "about" });
  await page.getByTestId("first-run-next").click();
  await expect(run).toHaveAttribute("data-step", "connect");
  await expect(run).toContainText("I think with your own Claude.");
  await expect(page.getByTestId("first-run-setup")).toBeVisible();
  await expect(page.getByTestId("first-run-later")).toBeVisible();
  await shot(page, "03-first-run-connect");
  // A reload comes back to the same screen with the answers kept.
  await page.reload();
  await expect(run).toHaveAttribute("data-step", "connect", { timeout: 30_000 });
  await page.getByTestId("first-run-later").click();
  await expect(run).toHaveAttribute("data-step", "style");
  await expect(page.getByTestId("first-run-later-note")).toContainText("I'll doze till you connect Claude");
  await shot(page, "04-first-run-style");
  // Show Cobble your style with one generated video.
  const shoot = planShoot();
  await page.getByTestId("first-run-style-files").setInputFiles(shoot.files[0]);
  await page.getByTestId("first-run-find-style").click();
  await expect(page.getByTestId("first-run-style-message")).toContainText(/Got it\. That's how I'll cut\.|did not work/, { timeout: 120_000 });
  const found = (await page.getByTestId("first-run-style-message").textContent())?.includes("Got it.");
  await page.getByTestId(found ? "first-run-done" : "first-run-skip").click();
  await expect(run).toHaveCount(0);
  await expect(page.getByTestId("projects-page")).toBeVisible();
  // Home greets no more (prompt 28); the name is on the menu.
  await expect(page.getByTestId("profile-menu")).toHaveAccessibleName("Peter's menu");
  expect(await profile(page)).toMatchObject({ firstRunDone: true, connectSkipped: true });
  // Once done, never again.
  await page.reload();
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("first-run")).toHaveCount(0);
  // Settings > Run setup again shows it, with the answers kept.
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-settings").click();
  await page.getByTestId("settings-run-setup").click();
  await expect(run).toHaveAttribute("data-step", "welcome");
  await page.getByTestId("first-run-start").click();
  await expect(page.getByTestId("first-run-name")).toHaveValue("Peter");
});

test("first run: every screen skipped once", async ({ page }) => {
  const port = await freePort();
  await fresh(page, port);
  const run = page.getByTestId("first-run");
  await page.getByTestId("first-run-start").click();
  for (const question of ["What should I call you?", "What do you make?", "How often do you post?"]) {
    await expect(run.getByRole("heading", { name: question, exact: true })).toBeVisible();
    await page.getByTestId("first-run-skip").click();
  }
  await expect(run).toHaveAttribute("data-step", "connect");
  await page.getByTestId("first-run-later").click();
  await expect(run).toHaveAttribute("data-step", "style");
  await page.getByTestId("first-run-skip").click();
  await expect(run).toHaveCount(0);
  await expect(page.getByTestId("profile-menu")).toHaveAccessibleName("Your menu");
  // Skip setup from any screen ends it too.
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-settings").click();
  await page.getByTestId("settings-run-setup").click();
  await page.getByTestId("first-run-start").click();
  await page.getByTestId("first-run-skip-all").click();
  await expect(run).toHaveCount(0);
  // With setup put off, the setup screen does not come back over Home by itself.
  await expect(page.getByTestId("setup-screen")).toHaveCount(0);
});

test("Home: one question, one box, the small entries behind +, no videos section without videos", async ({ page }) => {
  const port = await freePort();
  await fresh(page, port, false);
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("textbox", { name: "What are we making?" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What are we making?");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await expect(page.getByTestId("home-new-video")).toHaveText("I've filmed it");
  await page.getByTestId("home-more").click();
  await expect(page.getByTestId("home-new")).toHaveText("Blank editor");
  await expect(page.getByTestId("home-sample")).toHaveText("Sample shoot");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("home-new")).toHaveCount(0);
  await expect(page.getByTestId("home-row")).toHaveCount(3);
  await expect(page.getByText("Your videos")).toHaveCount(0);
  await expect(page.getByText(/No projects yet/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New project", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("home-agent")).toHaveAttribute("data-state", "not-connected", { timeout: 15_000 });
  await expect(page.getByTestId("home-connect")).toHaveText("Connect Claude");
  await shot(page, "05-home-empty");
});

async function typeScript(page: Page, texts: string[]) {
  if (await page.getByTestId("script-write-myself").isVisible().catch(() => false)) await page.getByTestId("script-write-myself").click();
  await page.getByTestId("script-text").first().click();
  await page.keyboard.type(texts[0]);
  for (const text of texts.slice(1)) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(text);
  }
  await expect.poll(() => page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan?.plan.lines ?? []).map((l: { text: string }) => l.text)), { timeout: 15_000 }).toEqual(texts);
}

test("the whole journey with no agent: Plan a video → … → the end screen → Plan your next video, and Home after", async ({ page }) => {
  test.setTimeout(600_000);
  const shoot = planShoot();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const port = await freePort();
  await fresh(page, port, false);
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });

  // ---- Plan a video → Script --------------------------------------------------------------------------------------
  await openPlan(page);
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  const firstId = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.id as string);
  const bar = page.getByTestId("path-bar");
  await expect(bar).toHaveAttribute("data-current", "plan");
  await expect(page.getByTestId("path-plan")).toHaveAttribute("data-state", "current");
  await expect(page.getByTestId("path-film")).toHaveAttribute("data-state", "todo");
  // The plan's own lines, typed by hand (the shoot's words, so matching finds them).
  await typeScript(page, shoot.key.plan.map((line) => line.text));
  await shot(page, "06-script");

  // ---- Film (the path bar's Film step; Ready to edit replaced Ready to film in prompt 20) -------------------------
  await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "ready");
  await page.getByTestId("path-film-open").click();
  await expect(page.getByTestId("film-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("path-plan")).toHaveAttribute("data-state", "done");
  await expect(page.getByTestId("path-film")).toHaveAttribute("data-state", "current");
  await expect(page.getByTestId("shot-checklist")).toBeVisible();
  await expect(page.getByTestId("film-copy")).toBeEnabled();
  await shot(page, "07-film");
  // A finished step goes back to its screen, and nothing is lost.
  await page.getByTestId("path-plan").getByRole("button").click();
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("script-text")).toHaveCount(shoot.key.plan.length);
  await page.getByTestId("path-film").getByRole("button").click();
  await expect(page.getByTestId("film-screen")).toBeVisible({ timeout: 30_000 });

  // ---- I've filmed it: add clips → New video ---------------------------------------------------------------------------
  await page.getByTestId("film-add-clips").click();
  await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("path-clips")).toHaveAttribute("data-state", "current");
  await expect(page.getByTestId("nv-tab-script")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("nv-files").setInputFiles(shoot.files);
  await expect(page.getByTestId("nv-clip")).toHaveCount(shoot.files.length, { timeout: 180_000 });
  await adoptManifestWords(page, shoot);
  await expect.poll(async () => (await page.getByTestId("nv-clip").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-kind")))).filter((k) => !["talking", "screen", "broll"].includes(k ?? "")).length, { timeout: 30_000 }).toBe(0);
  await shot(page, "08-new-video");

  // ---- Continue → Plan -----------------------------------------------------------------------------------------------
  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("path-check-plan")).toHaveAttribute("data-state", "current");
  await expect(page.getByTestId("path-film")).toHaveAttribute("data-state", "done");
  await expect(page.getByTestId("plan-row")).toHaveCount(shoot.key.plan.length, { timeout: 60_000 });
  await expect.poll(() => page.getByTestId("plan-row").evaluateAll((rows) => rows.filter((r) => r.getAttribute("data-status") === "matched" || r.getAttribute("data-status") === "choose").length), { timeout: 60_000 }).toBeGreaterThan(0);
  await shot(page, "09-plan");

  // ---- Make the cut ------------------------------------------------------------------------------------------------
  await page.getByTestId("plan-make-cut").click();
  await expect(page.getByTestId("cut-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("path-cut")).toHaveAttribute("data-state", "current");
  await shot(page, "10-making-the-cut");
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

  // ---- Editor ---------------------------------------------------------------------------------------------------------
  await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
  await expect(bar).toHaveAttribute("data-current", "cut");
  await expect(page.getByTestId("path-check-plan")).toHaveAttribute("data-state", "done");
  await shot(page, "11-editor");

  // ---- Check ----------------------------------------------------------------------------------------------------------
  await page.getByTestId("plan-check-button").click();
  await expect(bar).toHaveAttribute("data-current", "check-cut");
  await shot(page, "12-check");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveAttribute("data-current", "cut");

  // ---- Export → the end screen -------------------------------------------------------------------------------------
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  await expect(bar).toHaveAttribute("data-current", "export");
  await shot(page, "13-export");
  const downloading = page.waitForEvent("download", { timeout: 300_000 });
  await page.getByRole("button", { name: "Export Video" }).last().click();
  await downloading;
  const done = page.getByTestId("done-screen");
  await expect(done).toBeVisible({ timeout: 60_000 });
  expect(new URL(page.url()).hash).toBe(`#/project/${firstId}/done`);
  await expect(done).toContainText("Your video is ready");
  await expect(page.getByTestId("done-where")).toContainText("In your Downloads folder.");
  await expect(page.getByTestId("done-where")).toHaveAttribute("title", /\.mp4$/);
  await expect(page.getByTestId("done-download")).toBeVisible();
  const video = page.getByTestId("done-video");
  await expect(video).toBeVisible();
  expect(await video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await shot(page, "14-after-export");
  // The quick question, saved with the numbers the app measured.
  await page.getByTestId("done-speed-much-faster").click();
  await expect(page.getByTestId("done-thanks")).toBeVisible();
  const numbers = await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-numbers") ?? "[]"));
  expect(numbers).toHaveLength(1);
  expect(numbers[0]).toMatchObject({ projectId: firstId, answer: "much-faster" });
  expect(numbers[0].videoSeconds).toBeGreaterThan(0);
  expect(typeof numbers[0].minutesNewVideoToExport).toBe("number");

  // ---- Plan your next video ------------------------------------------------------------------------------------------
  await page.getByTestId("done-plan-next").click();
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  const secondId = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.id as string);
  expect(secondId).not.toBe(firstId);
  await expect(page.getByTestId("script-start")).toBeVisible();
  await page.evaluate(async () => { await (window as unknown as Hook).__openreelE2E.project.getState().forceSave(); });

  // ---- Home shows the right stage and button on both --------------------------------------------------------------
  await page.evaluate(() => { location.hash = "#/home"; });
  await expect(page.getByTestId("project-card")).toHaveCount(1, { timeout: 30_000 });
  const first = page.getByTestId("project-card").first();
  await expect(first).toHaveAttribute("data-stage", "exported");
  await expect(first.getByTestId("project-stage")).toHaveText("Done");
  await first.getByTestId("project-more").click();
  await expect(first.getByRole("menuitem", { name: "Plan the next video" })).toBeVisible();
  await page.keyboard.press("Escape");
  // The second has nothing in it yet, so it is no card until it has.
  await page.getByRole("button", { name: "1 empty draft" }).click();
  await expect(page.getByTestId("empty-drafts").getByTestId("project-card")).toContainText("Nothing in it yet");
  await shot(page, "15-home-two-videos");
  // Settings > Export my numbers is a small JSON file.
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-settings").click();
  const numbersFile = page.waitForEvent("download");
  await page.getByTestId("settings-export-numbers").click();
  const saved = await numbersFile;
  expect(saved.suggestedFilename()).toBe("cobble-my-numbers.json");
  expect(errors).toEqual([]);
});

test("a returning person: no first run, and Home shows their videos", async ({ page }) => {
  const port = await freePort();
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("cobble-profile", JSON.stringify({ state: { name: "Sam", makes: ["tutorials"], cadence: "weekly", firstRunDone: true, firstRunStep: "welcome", connectSkipped: false, updatedAt: 1 }, version: 1 }));
  });
  await page.goto(`/?welcome&bridgePort=${port}`);
  await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("first-run")).toHaveCount(0);
  await expect(page.getByTestId("profile-menu")).toHaveAccessibleName("Sam's menu");
  await openPlan(page);
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(async () => { await (window as unknown as Hook).__openreelE2E.project.getState().forceSave(); });
  await page.goto(`/?welcome&bridgePort=${port}#/home`);
  await expect(page.getByTestId("first-run")).toHaveCount(0);
  await expect(page.getByTestId("videos-empty")).toHaveText("1 empty draft", { timeout: 30_000 });
  await expect(page.getByTestId("project-card")).toHaveCount(0);
});

test("the connection pill: every state, by driving the bridge into it", async ({ page }) => {
  test.setTimeout(120_000);
  const port = await freePort();
  await fresh(page, port, false);
  const pill = page.getByTestId("home-agent");
  // No bridge on the port: not connected, with Connect, and it stays so through the quiet retries.
  await expect(pill).toHaveAttribute("data-state", "not-connected", { timeout: 15_000 });
  await expect(pill.getByRole("status")).toHaveText("Claude not connected");
  await expect(pill.getByTestId("home-connect")).toBeVisible();
  for (let i = 0; i < 6; i += 1) {
    await page.waitForTimeout(500);
    await expect(pill).toHaveAttribute("data-state", "not-connected");
  }
  await shot(page, "16-pill-not-connected");
  // A bridge with the page's token: paired, and nothing has said which agent yet → Connecting….
  const token = await page.evaluate(async () => {
    const { getBridgeSnapshot } = await import("/src/agent-bridge/client.ts" as string);
    return getBridgeSnapshot().token as string;
  });
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
  try {
    await expect(page.getByTestId("home-agent")).toHaveAttribute("data-bridge", "paired", { timeout: 30_000 });
    // The agent check: "checking" keeps it Connecting…, "ready" makes it connected, "missing" or "signed-out" not connected.
    const say = (state: "checking" | "ready" | "missing" | "signed-out") => expect(relay.sendToEditor({ type: "agent-cli", state, ...(state === "missing" ? {} : { name: "Claude Code", kind: "claude" }) } as never)).toBe(true);
    say("checking");
    await expect(pill).toHaveAttribute("data-state", "connecting");
    await shot(page, "17-pill-connecting");
    say("ready");
    await expect(pill).toHaveAttribute("data-state", "connected");
    // Prompt 30: fine is only said to a screen reader. There is no button, nothing to do.
    await expect(pill.getByRole("status")).toHaveText("Claude connected");
    await expect(pill.getByRole("button")).toHaveCount(0);
    await shot(page, "18-pill-connected");
    say("signed-out");
    await expect(pill).toHaveAttribute("data-state", "not-connected");
    say("missing");
    await expect(pill).toHaveAttribute("data-state", "not-connected");
  } finally {
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
  // The bridge goes away: not connected again.
  await expect(pill).toHaveAttribute("data-state", "not-connected", { timeout: 30_000 });
  void REPO;
});
