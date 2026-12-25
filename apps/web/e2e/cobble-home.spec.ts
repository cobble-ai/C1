import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { AGENT_HEADER, AGENT_PATH, CLIENT_HEADER } from "../../../packages/agent-bridge/src/protocol";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
import { FIXTURE_PATH } from "./global-setup";
import { openEditor, undo } from "./helpers";
import { openBlank } from "./home-doors";

/**
 * The start of the app: the canvas follows the first clip, the ratio menu changes it (and undo puts it back),
 * the setup screen shows only when an agent or the editing skill is really missing, and the old routes go home.
 */

type Hook = { __openreelE2E: { project: { getState(): { project: { settings: { width: number; height: number }; mediaLibrary: { items: unknown[] } }; forceSave(): Promise<void> } } } };
const canvas = (page: Page) => page.evaluate(() => {
  const { width, height } = (window as unknown as Hook).__openreelE2E.project.getState().project.settings;
  return [width, height];
});

/** A vertical clip, 360x640, made once per machine. The shared fixture is horizontal, 640x360. */
function verticalFixture(): string {
  const dir = join(tmpdir(), "openreel-e2e-fixtures-v3");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, "vertical-2s.mp4");
  if (existsSync(out)) return out;
  const partial = `${out}.${process.pid}.partial.mp4`;
  execFileSync("ffmpeg", [
    "-y", "-f", "lavfi", "-i", "testsrc2=size=360x640:rate=30:duration=2", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=2",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", partial,
  ], { stdio: "ignore" });
  execFileSync("mv", [partial, out]);
  return out;
}

test.describe("the canvas follows the first clip", () => {
  test("a horizontal first clip gives a horizontal canvas, a vertical one a vertical canvas", async ({ page, browser }) => {
    test.setTimeout(180_000);
    await openEditor(page, FIXTURE_PATH);
    expect(await canvas(page)).toEqual([640, 360]);

    const second = await browser.newPage();
    try {
      await openEditor(second, verticalFixture());
      expect(await canvas(second)).toEqual([360, 640]);
    } finally {
      await second.close();
    }
  });

  test("a clip that is not the first leaves the canvas alone", async ({ page }) => {
    test.setTimeout(180_000);
    await openEditor(page, FIXTURE_PATH);
    await page.getByTestId("canvas-ratio-menu").click();
    await page.getByTestId("canvas-ratio-1:1").click();
    expect(await canvas(page)).toEqual([360, 360]);
  });
});

test("the ratio menu changes the canvas, every pick is one undo step, Custom takes a size", async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page, FIXTURE_PATH);
  const menu = page.getByTestId("canvas-ratio-menu");
  // 640x360 is 16:9; the short side stays, so each ratio keeps 360.
  await expect(menu).toHaveAttribute("data-ratio", "16:9");

  for (const [id, size] of [["9:16", [360, 640]], ["1:1", [360, 360]], ["4:5", [360, 450]], ["4:3", [480, 360]]] as const) {
    await menu.click();
    await page.getByTestId(`canvas-ratio-${id}`).click();
    expect(await canvas(page), id).toEqual(size);
    await expect(menu).toHaveAttribute("data-ratio", id);
  }

  // Undo puts the one before back, one step at a time.
  await undo(page);
  expect(await canvas(page)).toEqual([360, 450]);
  await undo(page);
  expect(await canvas(page)).toEqual([360, 360]);

  // Original is the first clip's own size, and it is the same shape as 16:9 here.
  await menu.click();
  await page.getByTestId("canvas-ratio-original").click();
  expect(await canvas(page)).toEqual([640, 360]);

  // Custom.
  await menu.click();
  await page.getByTestId("canvas-ratio-custom").click();
  await page.getByLabel("Width").fill("1000");
  await page.getByLabel("Height").fill("600");
  await page.getByTestId("canvas-ratio-apply").click();
  expect(await canvas(page)).toEqual([1000, 600]);
  await expect(menu).toHaveAttribute("data-ratio", "custom");
  await undo(page);
  expect(await canvas(page)).toEqual([640, 360]);
});

test("project settings has the same ratios", async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page, FIXTURE_PATH);
  await page.getByRole("menuitem", { name: "Sequence" }).click();
  await page.getByRole("menuitem", { name: "Project settings" }).click();
  const select = page.getByRole("tabpanel", { name: "Project" }).getByRole("combobox", { name: "Aspect ratio" });
  await expect(select).toBeVisible({ timeout: 15_000 });
  await select.click();
  await page.getByRole("option", { name: "9:16" }).click();
  await expect.poll(() => canvas(page)).toEqual([360, 640]);
  await undo(page);
  expect(await canvas(page)).toEqual([640, 360]);
});

test.describe("the setup screen", () => {
  const checkIn = (port: number, token: string) => fetch(`http://127.0.0.1:${port}${AGENT_PATH}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, [CLIENT_HEADER]: "home-spec", [AGENT_HEADER]: "Claude Code" },
  });
  const bridge = (page: Page) => page.evaluate(async () => {
    const { getBridgeSnapshot } = await import("/src/agent-bridge/client.ts" as string);
    const snapshot = getBridgeSnapshot();
    return { status: snapshot.status as string, agents: snapshot.agents as string[], skills: snapshot.skills as string[], token: snapshot.token as string };
  });

  test("with no agent connected it shows, and says what is missing", async ({ page }) => {
    test.setTimeout(90_000);
    const port = await freePort();
    await page.goto(`/?firstRun=1&bridgePort=${port}`);
    const screen = page.getByTestId("setup-screen");
    await expect(screen).toBeVisible({ timeout: 30_000 });
    await expect(screen).toHaveAttribute("data-missing", "agent,skill");
    await expect(page.getByTestId("setup-agent")).toHaveAttribute("data-done", "false");
    await expect(page.getByTestId("setup-skill")).toHaveAttribute("data-done", "false");
    await page.getByRole("button", { name: "Skip for now" }).click();
    await expect(screen).toBeHidden();
    // Skipped: the same missing things are not asked again on the next visit.
    await page.reload();
    await page.waitForTimeout(3_500);
    await expect(page.getByTestId("setup-screen")).toHaveCount(0);
  });

  /** The companion `pnpm cobble` would start, using the token the page minted. */
  async function companionFor(page: Page, port: number) {
    // The page mints its token when it starts looking for a companion.
    await expect.poll(async () => (await bridge(page)).token, { timeout: 15_000 }).not.toBe("");
    const { token } = await bridge(page);
    const gate = new PairingGate();
    gate.arm(token);
    const relay = new EditorRelay(gate);
    const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin] });
    return { token, relay, close: () => Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]) };
  }

  test("with the agent connected and the skill installed it never shows", async ({ page }) => {
    test.setTimeout(90_000);
    const port = await freePort();
    await page.goto(`/?firstRun=1&bridgePort=${port}`);
    const companion = await companionFor(page, port);
    try {
      expect((await checkIn(port, companion.token)).status).toBe(204);
      companion.relay.setSkills(["Claude Code"]);
      await expect.poll(async () => (await bridge(page)).agents, { timeout: 15_000 }).toEqual(["Claude Code"]);
      await expect.poll(async () => (await bridge(page)).skills, { timeout: 15_000 }).toEqual(["Claude Code"]);
      // Well past the time it takes to look: nothing was missing, so nothing was shown, and Home is there.
      await page.waitForTimeout(4_000);
      await expect(page.getByTestId("setup-screen")).toHaveCount(0);
      await expect(page.getByTestId("projects-page")).toBeVisible();
    } finally {
      await companion.close();
    }
  });

  test("with the agent connected but no skill it shows the skill only, and goes when the skill is added", async ({ page }) => {
    test.setTimeout(90_000);
    const port = await freePort();
    await page.goto(`/?firstRun=1&bridgePort=${port}`);
    const companion = await companionFor(page, port);
    try {
      expect((await checkIn(port, companion.token)).status).toBe(204);
      await expect.poll(async () => (await bridge(page)).agents, { timeout: 15_000 }).toEqual(["Claude Code"]);
      const screen = page.getByTestId("setup-screen");
      await expect(screen).toBeVisible({ timeout: 15_000 });
      await expect(screen).toHaveAttribute("data-missing", "skill");
      await expect(page.getByTestId("setup-agent")).toHaveAttribute("data-done", "true");
      companion.relay.setSkills(["Claude Code"]);
      await expect(page.getByTestId("setup-skill")).toHaveAttribute("data-done", "true", { timeout: 15_000 });
      await expect(screen).toBeHidden({ timeout: 15_000 });
    } finally {
      await companion.close();
    }
  });

  test("a page that is not started by pnpm cobble has no setup screen", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(3_500);
    await expect(page.getByTestId("setup-screen")).toHaveCount(0);
  });
});

test("the old welcome, templates and recent routes go home", async ({ page }) => {
  for (const old of ["welcome", "templates", "recent"]) {
    await page.goto(`/#/${old}`);
    await expect(page.getByTestId("projects-page")).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).hash).toBe("#/home");
  }
  await expect(page.getByText("From idea to export")).toHaveCount(0);
  await expect(page.getByText("Start your project")).toHaveCount(0);
});

test.describe("Home", () => {
  test("shows a saved project with its picture, length and when it was edited, and opens it", async ({ page }) => {
    test.setTimeout(180_000);
    await openEditor(page, FIXTURE_PATH);
    await page.waitForTimeout(1_500);
    await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().forceSave());
    await page.getByTestId("toggle-projects-nav").click();
    await page.getByTestId("open-projects").click();
    const card = page.getByTestId("project-card").first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card.locator("time")).toHaveText("Today");
    await expect(card.locator("time")).toHaveAttribute("title", /^(Edited|Opened) just now$/);
    await expect(card.getByTestId("project-length")).toHaveText(/^\d+:\d\d$/);
    await expect(card.locator("img")).toBeVisible();
    await expect(page.getByTestId("home-agent")).toBeVisible();
    // One project: no search box. And a way back to the editor.
    await expect(page.getByTestId("home-search")).toHaveCount(0);
    await page.getByRole("button", { name: "Close videos" }).click();
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 30_000 });
  });

  test("New project opens the editor straight away", async ({ page }) => {
    await page.goto("/");
    await openBlank(page);
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
    expect(new URL(page.url()).hash).toBe("#/editor");
    // Nothing asks about a format.
    await expect(page.getByText("Start your project")).toHaveCount(0);
    expect(await canvas(page)).toEqual([1920, 1080]);
  });

  test("dropping footage on Home opens New video with it added; Skip to editor starts a project with a canvas that follows it", async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto("/");
    await page.getByTestId("home-files").setInputFiles(verticalFixture());
    // The clip arrives already added on the New video screen; nothing has gone to the editor yet.
    await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("nv-clip")).toHaveCount(1, { timeout: 90_000 });
    await page.getByTestId("nv-skip").click();
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 90_000 });
    await expect.poll(() => canvas(page), { timeout: 30_000 }).toEqual([360, 640]);
  });
});

test("an agent can set the canvas, and the person can undo it", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, FIXTURE_PATH, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    const agent = companion.mcp("home-spec");
    expect(await agent.call("edit_canvas", { ratio: "9:16" })).toMatch(/^Done\. The canvas is now 360×640/);
    expect(await canvas(page)).toEqual([360, 640]);
    expect(await agent.call("edit_canvas", { width: 1000, height: 500 })).toMatch(/^Done\. The canvas is now 1000×500/);
    expect(await agent.call("edit_canvas", { ratio: "1:1" })).toMatch(/^Done\. The canvas is now 500×500/);
    expect(await agent.call("edit_canvas", { ratio: "bogus" })).toMatch(/validation error/i);
    expect(await agent.call("edit_canvas", { width: 1000 })).toMatch(/^Not done\. Pass both width and height/);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    // Everything the agent does in one request is one undo step, so Undo puts the canvas back to what it was.
    await expect.poll(() => canvas(page)).toEqual([640, 360]);
  } finally {
    await companion.close();
  }
});
