import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { openPlan } from "./home-doors";

/**
 * Prompt 22, part A1: on a hosted address, every way a person can start connecting leads to the same hosted setup
 * (download cobble-bridge.mjs, one command, Connect), and none shows `pnpm`, `claude mcp add` or "<your cobble folder>".
 *
 * Needs a hosted build: run with VITE_COBBLE_HOSTED=1 (the dev server then behaves as the hosted site), e.g.
 *   VITE_COBBLE_HOSTED=1 OPENREEL_E2E_PORT=<free port> npx playwright test p22-hosted-connect
 * The out-of-date line (a paired, older bridge) is covered by AgentBridgeChip.hosted.test.tsx.
 */
test.skip(process.env.VITE_COBBLE_HOSTED !== "1", "needs the hosted build (VITE_COBBLE_HOSTED=1)");
test.describe.configure({ mode: "serial" });

const LOCAL_ONLY = /pnpm|claude mcp add|--scope user|your cobble folder|Looking for pnpm cobble/i;

/** The page's whole text, screen-reader-only text included, and the hosted setup's copied command. */
async function expectHostedSetup(page: Page, where: string): Promise<void> {
  const setup = page.getByTestId("hosted-setup").last();
  await expect(setup, `${where}: the hosted setup shows`).toBeVisible({ timeout: 20_000 });
  // One step is open at a time (prompt 28): Claude Code, the download, then the command. None of them says how to run it from the code.
  const words = async () => {
    const text = await page.evaluate(() => document.body.textContent ?? "");
    expect(text, `${where}: nothing for running Cobble from the code`).not.toMatch(LOCAL_ONLY);
    return text;
  };
  // Opened again on the same page, it is at the step that was left open; the first one is a tap back.
  const claude = setup.getByTestId("hosted-step-claude");
  if ((await claude.getAttribute("data-open")) !== "true") await claude.getByRole("button", { name: "Install Claude Code" }).click();
  await expect(setup.getByTestId("hosted-agent-line")).toBeVisible();
  await words();
  await setup.getByTestId("hosted-have-it").click();
  await expect(setup.getByTestId("hosted-download")).toHaveAttribute("href", "/bridge/cobble-bridge.mjs");
  await words();
  await setup.getByTestId("hosted-step-run").getByRole("button", { name: "Run one command" }).click();
  await expect(setup.getByTestId("hosted-connect")).toBeVisible();
  const text = await words();
  // The pairing token is in no text on the page, screen-reader-only text included.
  const token = await page.evaluate(() => (window as unknown as { __openreelE2E: { bridgeToken: () => string } }).__openreelE2E.bridgeToken());
  expect(token).toMatch(/^[0-9a-f]{48}$/);
  expect(text.includes(token), `${where}: the token is not in the page`).toBe(false);
  expect(await page.evaluate((value) => document.documentElement.outerHTML.includes(value), token), `${where}: nor in any attribute`).toBe(false);
  // Copy puts the real command on the clipboard and says so.
  await setup.getByTestId("hosted-command-unix-copy").click();
  await expect(setup.getByRole("status").filter({ hasText: "Command copied" })).toHaveCount(1);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(`cd ~/Downloads && COBBLE_BRIDGE_TOKEN=${token} node cobble-bridge.mjs --editor-origin ${new URL(page.url()).origin}`);
  await expect(setup.getByTestId("hosted-command-unix")).toHaveText(/COBBLE_BRIDGE_TOKEN=•••••• node cobble-bridge\.mjs --editor-origin/);
}

async function closeSetup(page: Page): Promise<void> {
  await page.getByTestId("hosted-setup").getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByTestId("hosted-setup")).toHaveCount(0);
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL!).origin });
});

test("the first run's Connect step is the hosted setup", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto("/?welcome");
  await page.getByTestId("first-run-start").click();
  for (let question = 0; question < 3; question += 1) await page.getByTestId("first-run-skip").click();
  await expect(page.getByTestId("first-run-setup")).toBeVisible();
  await expectHostedSetup(page, "first run");
});

test("Set up Cobble, Home's pill, the agent panel's chip and the Script header all open the hosted setup", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  // Home: the hosted site shows Set up Cobble by itself until an agent is connected.
  await page.goto("/");
  await expectHostedSetup(page, "Set up Cobble (on its own)");
  await closeSetup(page);

  // Home's connection pill.
  await page.getByTestId("home-connect").click();
  await expectHostedSetup(page, "Home pill");
  await closeSetup(page);

  // The Script screen's header chip (the start box points at it: "Connect Claude Code (top right)").
  await openPlan(page);
  const header = page.locator(".cb-s2-conn").getByTestId("agent-connect");
  await expect(header).toBeVisible({ timeout: 30_000 });
  const box = await header.boundingBox();
  expect(box!.height, "the header's Connect is a 44 px target").toBeGreaterThanOrEqual(43.5);
  await header.click();
  await expectHostedSetup(page, "Script header chip");
  await closeSetup(page);

  // The editor: the agent panel's chip, and Help > Set up Cobble.
  await page.evaluate(() => sessionStorage.setItem("cobble-hosted-setup-skipped", "1"));
  await openEditor(page, undefined, "/");
  const chip = page.getByTestId("agent-panel").getByTestId("agent-connect");
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await chip.click();
  await expectHostedSetup(page, "agent panel chip");
  await closeSetup(page);
  await page.getByRole("menubar", { name: "Application menu" }).getByRole("menuitem", { name: "Help", exact: true }).click();
  await page.getByRole("menuitem", { name: "Set up Cobble…" }).click();
  await expectHostedSetup(page, "Help > Set up Cobble");
});

test("with no bridge, it says what's missing after 20 seconds instead of waiting for ever", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto("/?bridgePort=1");
  const status = page.getByTestId("hosted-status");
  // Said beside the command, the step it is about.
  await page.getByTestId("hosted-step-run").getByRole("button", { name: "Run one command" }).click();
  await expect(status).toHaveText("Waiting for the bridge…", { timeout: 20_000 });
  await expect(status).toHaveAttribute("data-stuck", "true", { timeout: 30_000 });
  await expect(status).toHaveText(/No bridge yet\. Copy the command above, paste it in Terminal/);
});
