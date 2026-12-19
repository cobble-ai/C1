import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { AGENT_HEADER, AGENT_PATH, CLIENT_HEADER } from "../../../packages/agent-bridge/src/protocol";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { freePort } from "./cobble-bridge";
import { adoptManifestWords, planShoot, REPO } from "./plan-flow-lib";

/**
 * Prompt 13, step 0: the journey on arrival ("before"), on the current code, as a first-time person sees it.
 * A fresh browser context (no localStorage, no saved projects), 1280x800, through every screen from first open to
 * after export, once with no agent and once with a fake agent (the test's own companion: the real bridge HTTP server
 * and relay from packages/agent-bridge, with an agent checked in as "Claude Code", the skill marked installed, and the
 * agent-panel spec's fake Claude Code CLI as the agent it runs). Screenshots go to reference/p13-shots/before/<nn>-<name>-<agent|noagent>.png.
 *
 * Kept as a first-time person has it: nothing is written to localStorage. The page is opened with ?firstRun=1 (what
 * `pnpm cobble` sets through VITE_COBBLE=1) and ?bridgePort=<free port> (so it never looks at 47321). Hugging Face is
 * blocked, so the browser's speech model is not downloaded; the clips' words come from the shoot's manifest through
 * the transcript store's own path, as the plan specs do.
 */

const SHOTS = join(REPO, "reference/p13-shots/before");
/** The fake Claude Code the agent-panel spec uses: it speaks stream-json and calls tools through the real connector. */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
type Mode = "agent" | "noagent";

interface Seen { shot: string; hash: string; headings: string[]; buttons: string[]; status?: string; note?: string }

async function look(page: Page): Promise<Pick<Seen, "hash" | "headings" | "buttons">> {
  return page.evaluate(() => {
    const visible = (el: Element) => { const r = (el as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const text = (el: Element) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    return {
      hash: location.hash,
      headings: [...document.querySelectorAll("h1,h2,h3,[role=heading]")].filter(visible).map(text).filter(Boolean).slice(0, 20),
      buttons: [...document.querySelectorAll("button,a[href],[role=tab],[role=menuitem]")].filter(visible).map(text).filter(Boolean).slice(0, 60),
    };
  });
}

function shooter(page: Page, mode: Mode, seen: Seen[]) {
  return async (nn: string, name: string, extra: Partial<Seen> = {}) => {
    await page.waitForTimeout(600);
    const shot = `${nn}-${name}-${mode}.png`;
    await page.screenshot({ path: join(SHOTS, shot) });
    const status = await page.getByTestId("home-agent").first().textContent({ timeout: 500 }).catch(() => undefined)
      ?? await page.getByTestId("agent-bridge-chip").first().textContent({ timeout: 500 }).catch(() => undefined);
    seen.push({ shot, ...(await look(page)), ...(status ? { status: status.replace(/\s+/g, " ").trim() } : {}), ...extra });
  };
}

/** The upstream editor tour shows over the editor on a fresh profile; a person closes it. Returns whether it was there. */
async function closeTour(page: Page, shot: ReturnType<typeof shooter>, nn: string): Promise<boolean> {
  const skipTour = page.getByRole("button", { name: "Skip tour" }).first();
  if (!(await skipTour.isVisible().catch(() => false))) return false;
  await shot(nn, "editor-tour", { note: "the editor tour, before Skip Tour" });
  await skipTour.click();
  await expect(page.getByRole("button", { name: "Skip tour" })).toHaveCount(0, { timeout: 10_000 });
  // A second tour (motion graphics) can follow the first.
  const again = page.getByRole("button", { name: /^(Skip Tour|Skip tour|Got it)$/ });
  if (await again.first().isVisible().catch(() => false)) {
    await shot(`${nn}x`, "editor-second-tour");
    await again.first().click();
  }
  return true;
}

async function freshContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await context.route(/huggingface\.co|hf\.co/, (route) => route.abort());
  return context;
}

/** The fake agent: the bridge's own HTTP server and relay, with the page's token, an agent checked in, the skill installed. */
async function fakeAgent(page: Page, port: number) {
  const readToken = () => page.evaluate(async () => {
    const { getBridgeSnapshot } = await import("/src/agent-bridge/client.ts" as string);
    return getBridgeSnapshot().token as string;
  });
  await expect.poll(readToken, { timeout: 15_000 }).not.toBe("");
  const token = await readToken();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
  const checkIn = await fetch(`http://127.0.0.1:${port}${AGENT_PATH}`, { method: "POST", headers: { authorization: `Bearer ${token}`, [CLIENT_HEADER]: "journey-spec", [AGENT_HEADER]: "Claude Code" } });
  expect(checkIn.status).toBe(204);
  relay.setSkills(["Claude Code"]);
  // The fake CLI as the agent the companion finds and starts, so the line reads "Connected · Claude Code".
  const dir = mkdtempSync(join(tmpdir(), "cobble-journey-"));
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE } });
  await runs.check();
  return {
    close: async () => {
      runs.stopAll();
      await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function journey(browser: Browser, mode: Mode, info: TestInfo): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const shoot = planShoot();
  const seen: Seen[] = [];
  const errors: string[] = [];
  const context = await freshContext(browser);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = shooter(page, mode, seen);
  const port = await freePort();
  let agent: { close: () => Promise<unknown> } | null = null;
  try {
    // ---- 01 First open ------------------------------------------------------------------------------------------
    await page.goto(`/?firstRun=1&bridgePort=${port}`);
    if (mode === "agent") agent = await fakeAgent(page, port);
    await page.waitForTimeout(4_500);
    await shot("01", "first-open");

    // ---- 02 Home --------------------------------------------------------------------------------------------------
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.isVisible()) await skip.click();
    await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
    await shot("02", "home");

    // ---- 03 New project: what it opens --------------------------------------------------------------------------
    await page.getByRole("button", { name: "New project", exact: true }).first().click();
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1_500);
    await shot("03", "new-project-opens");
    await closeTour(page, shot, "03b");
    const projectId = await page.evaluate(async () => {
      const store = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState();
      await store.forceSave();
      return store.project.id as string;
    });

    // ---- 04 Script ------------------------------------------------------------------------------------------------
    await page.evaluate((id) => { location.hash = `#/project/${id}/script`; }, projectId);
    await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
    await shot("04", "script");

    // ---- 05 New video: what it opens --------------------------------------------------------------------------------
    await page.evaluate(() => { location.hash = "#/home"; });
    await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(800);
    await shot("05a", "home-after-new-project");
    await page.getByTestId("home-new-video").click();
    await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
    await shot("05", "new-video-opens");
    // New project (left) and New video (right) side by side, each at half size.
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(SHOTS, `03-new-project-opens-${mode}.png`), "-i", join(SHOTS, `05-new-video-opens-${mode}.png`),
      "-filter_complex", "[0]scale=640:400[a];[1]scale=640:400[b];[a][b]hstack,pad=1280:800:0:200:color=0x18181b",
      join(SHOTS, `05b-new-project-vs-new-video-${mode}.png`)]);

    // ---- 06 New video with clips and a pasted plan -------------------------------------------------------------------
    await page.getByTestId("nv-files").setInputFiles(shoot.files);
    await expect(page.getByTestId("nv-clip")).toHaveCount(shoot.files.length, { timeout: 180_000 });
    await adoptManifestWords(page, shoot);
    await page.getByTestId("nv-paste").fill(shoot.planText);
    await expect(page.getByTestId("nv-parse").getByRole("status")).toContainText("Found 6 lines");
    await page.waitForTimeout(1_000);
    await shot("06", "new-video-clips-plan");

    // ---- 07 Plan ----------------------------------------------------------------------------------------------------
    await page.getByTestId("nv-continue").click();
    await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.getByTestId("plan-row").count(), { timeout: 60_000 }).toBe(shoot.key.plan.length);
    await page.waitForTimeout(2_000);
    await shot("07", "plan");
    const choice = page.getByTestId("plan-choice").filter({ hasText: "talk-01.mp4" }).first();
    if (await choice.isVisible()) {
      await choice.click();
      await page.waitForTimeout(800);
      await shot("07b", "plan-after-pick-one");
    }

    // ---- 08 Making the cut ------------------------------------------------------------------------------------------
    await page.getByTestId("plan-make-cut").click();
    await expect(page.getByTestId("cut-screen")).toBeVisible({ timeout: 30_000 });
    await shot("08", "making-the-cut");
    let asked = 0;
    for (let guard = 0; guard < 8; guard += 1) {
      const question = page.getByTestId("cut-question");
      await expect(question.or(page.getByTestId("cut-open")).first()).toBeVisible({ timeout: 180_000 });
      if (!(await question.isVisible())) break;
      if (asked === 0) await shot("08b", "cut-question");
      asked += 1;
      const heading = ((await question.getByRole("heading").textContent()) ?? "").trim();
      await question.locator('[data-testid^="cut-option-"]').first().click();
      await expect(page.getByRole("heading", { name: heading, exact: true })).toHaveCount(0, { timeout: 60_000 });
    }
    await expect(page.getByTestId("cut-open")).toBeVisible({ timeout: 60_000 });
    await shot("08c", "cut-done", { note: `${asked} question(s) asked` });

    // ---- 09 Editor ----------------------------------------------------------------------------------------------------
    await page.getByTestId("cut-open").click();
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(2_500);
    await shot("09", "editor");
    if (await closeTour(page, shot, "09a")) await shot("09b", "editor-after-tour");

    // ---- 10 Check ---------------------------------------------------------------------------------------------------
    await page.getByTestId("plan-check-button").click();
    await expect(page.getByTestId("plan-check-panel")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
    await shot("10", "check");
    await page.getByTestId("plan-check-panel").getByRole("button", { name: "Close" }).click();

    // ---- 11 Export ----------------------------------------------------------------------------------------------------
    await page.getByRole("button", { name: "Export", exact: true }).first().click();
    const exportButton = page.getByRole("button", { name: "Export Video" }).last();
    await expect(exportButton).toBeVisible({ timeout: 30_000 });
    await shot("11", "export");

    // ---- 12 After export ------------------------------------------------------------------------------------------------
    const downloading = page.waitForEvent("download", { timeout: 540_000 });
    await exportButton.click();
    await page.waitForTimeout(1_500);
    await shot("11b", "exporting");
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/\.(mp4|webm|mov)$/);
    await page.waitForTimeout(2_000);
    await shot("12", "after-export", { note: `download: ${download.suggestedFilename()}` });

    // ---- 13 Home again: the project as it is now ---------------------------------------------------------------------
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.evaluate(async () => {
      await (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().forceSave();
      location.hash = "#/home";
    });
    await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_200);
    await shot("13", "home-at-the-end");
  } finally {
    const out = info.outputPath(`journey-${mode}.json`);
    writeFileSync(out, JSON.stringify({ mode, seen, errors }, null, 2));
    console.log(`[journey ${mode}] ${JSON.stringify({ seen, errors })}`);
    await agent?.close();
    await context.close();
  }
}

test.describe.configure({ mode: "serial" });
// It walks the app as it was before prompt 13 (New project, the step pills); kept to show how the before shots were made.
test.skip(!process.env.COBBLE_JOURNEY_BEFORE, "the app before prompt 13; set COBBLE_JOURNEY_BEFORE=1 on that commit");

test("the journey before: no agent connected", async ({ browser }, info) => {
  test.setTimeout(900_000);
  await journey(browser, "noagent", info);
});

test("the journey before: a fake agent connected", async ({ browser }, info) => {
  test.setTimeout(900_000);
  await journey(browser, "agent", info);
});

test("the journey before: routes typed directly", async ({ browser }, info) => {
  test.setTimeout(240_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await freshContext(browser);
  const seen: Seen[] = [];
  const port = await freePort();
  try {
    // #/editor first, while nothing has been opened in this profile; #/new last, because it makes a project.
    for (const [nn, route] of [["20", "editor"], ["21", "motion"], ["22", "welcome"], ["23", "templates"], ["24", "recent"], ["25", "new"]] as const) {
      const page = await context.newPage();
      await page.goto(`/?bridgePort=${port}#/${route}`);
      await page.waitForTimeout(5_000);
      await shooter(page, "noagent", seen)(nn, `route-${route}`, { note: `typed #/${route}` });
      await page.close();
    }
  } finally {
    const out = info.outputPath("journey-routes.json");
    writeFileSync(out, JSON.stringify(seen, null, 2));
    console.log(`[journey routes] ${JSON.stringify(seen)}`);
    await context.close();
  }
});
