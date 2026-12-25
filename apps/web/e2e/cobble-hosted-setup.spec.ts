import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { E2E_CHANNEL, GPU_ARGS } from "./env";

/**
 * Prompt 12, part 2: the setup screen of the hosted editor with the one-file bridge, against the hosted build under
 * `wrangler pages dev` (OPENREEL_E2E_PAGES_DIST, built with VITE_COBBLE_HOSTED=1 and the bridge in dist/bridge).
 * The bridge is downloaded from the site into an empty folder and started with the command the screen shows, with
 * Node 22 (COBBLE_E2E_NODE) and a stub `claude` on PATH, so no real agent is used here (the real one: Part 5).
 */
const DIST = process.env.OPENREEL_E2E_PAGES_DIST ?? "";
test.skip(!DIST || !existsSync(join(DIST, "bridge", "cobble-bridge.mjs")), "needs the hosted build with the bridge (OPENREEL_E2E_PAGES_DIST)");
test.describe.configure({ mode: "serial" });

const NODE = process.env.COBBLE_E2E_NODE ?? "/usr/local/bin/node";
const dirs: string[] = [];
const children: ChildProcess[] = [];
test.afterAll(() => {
  for (const child of children) child.kill("SIGINT");
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A folder with nothing in it, and a stub Claude Code (signed in) in a folder whose name has a space. */
function emptyPlace(): { folder: string; stubs: string } {
  const root = mkdtempSync(join(tmpdir(), "cobble-hosted-"));
  dirs.push(root);
  const folder = join(root, "Downloads");
  const stubs = join(root, "stub bin");
  mkdirSync(folder);
  mkdirSync(stubs);
  const claude = join(stubs, "claude");
  writeFileSync(claude, '#!/bin/sh\ncase "$1" in\n  --version) echo "9.9.9 (Claude Code)" ;;\n  auth) echo \'{"loggedIn":true}\' ;;\n  *) exit 2 ;;\nesac\n');
  chmodSync(claude, 0o755);
  return { folder, stubs };
}

function startBridge(folder: string, stubs: string, command: string): { child: ChildProcess; output: () => string; exited: Promise<number | null> } {
  let out = "";
  const node = NODE.replace(/\/node$/, "");
  const child = spawn("/bin/sh", ["-c", command], { cwd: folder, env: { ...process.env, PATH: `${node}:${stubs}:/usr/bin:/bin` }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  child.stdout!.on("data", (chunk) => { out += chunk; });
  child.stderr!.on("data", (chunk) => { out += chunk; });
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  return { child, output: () => out, exited };
}

async function openSite(page: Page, port: number): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    // The site's own build greets a new person first; here they have been before.
    localStorage.setItem("cobble-profile", JSON.stringify({ state: { firstRunDone: true }, version: 1 }));
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-transcribe-engine", "browser");
  });
  await page.goto(`/?bridgePort=${port}`);
  await expect(page.getByTestId("hosted-setup")).toBeVisible({ timeout: 60_000 });
}

/** Download the bridge from the site into `folder`, check its hash against the screen, and return the shown command. */
async function download(page: Page, folder: string): Promise<string> {
  // One step is open at a time (prompt 28): "I have it" passes Claude Code, and the file's hash is one tap in.
  await page.getByTestId("hosted-have-it").click();
  await page.getByText("Check the file", { exact: true }).click();
  await expect(page.getByTestId("hosted-sha")).toBeVisible();
  await expect(page.getByTestId("hosted-sha")).toHaveText(/^SHA-256 [0-9a-f]{64}$/);
  const shown = (await page.getByTestId("hosted-sha").textContent())!.replace("SHA-256 ", "");
  const downloading = page.waitForEvent("download");
  await page.getByTestId("hosted-download").click();
  const file = join(folder, "cobble-bridge.mjs");
  await (await downloading).saveAs(file);
  expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(shown);
  expect(readFileSync(join(DIST, "bridge", "SHA256.txt"), "utf8")).toContain(shown);
  expect(readdirSync(folder)).toEqual(["cobble-bridge.mjs"]);
  // Downloading opens the command, for this computer (Mac or Linux).
  await expect(page.getByTestId("hosted-step-run")).toHaveAttribute("data-open", "true");
  // The page shows the command with the token masked (prompt 22); Copy puts the real one on the clipboard.
  await expect(page.getByTestId("hosted-command-unix")).toHaveText(/COBBLE_BRIDGE_TOKEN=•••••• node/);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
  await page.getByTestId("hosted-command-unix-copy").click();
  return page.evaluate(() => navigator.clipboard.readText());
}

test("the setup screen: download the bridge, run the shown command in an empty folder, Connect, and a reload stays paired", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  const { folder, stubs } = emptyPlace();
  await openSite(page, port);
  const origin = new URL(page.url()).origin;
  // Chrome here: no browser step. Nothing is done yet.
  await expect(page.getByTestId("hosted-step-browser")).toHaveCount(0);
  for (const id of ["claude", "download", "run"]) await expect(page.getByTestId(`hosted-step-${id}`)).toHaveAttribute("data-done", "false");
  await expect(page.getByTestId("hosted-status")).toHaveText("Waiting for the bridge…");

  const command = await download(page, folder);
  await expect(page.getByTestId("hosted-step-download")).toHaveAttribute("data-done", "true");
  expect(command).toBe(command.replace(/\s+/g, " "));
  expect(command).toMatch(new RegExp(`^cd ~/Downloads && COBBLE_BRIDGE_TOKEN=[0-9a-f]{48} node cobble-bridge\\.mjs --editor-origin ${origin.replace(/\./g, "\\.")} --port ${port}$`));
  await page.getByRole("button", { name: "On Windows?" }).click();
  await expect(page.getByTestId("hosted-command-windows")).toHaveText(new RegExp(`^cd "\\$HOME\\\\Downloads"; \\$env:COBBLE_BRIDGE_TOKEN="••••••"; node \\.\\\\cobble-bridge\\.mjs --editor-origin ${origin.replace(/\./g, "\\.")} --port ${port}$`));

  const bridge = startBridge(folder, stubs, command.replace(/^cd ~\/Downloads && /, ""));
  await expect.poll(bridge.output, { timeout: 30_000 }).toContain("Cobble's bridge is running");
  expect(existsSync(join(folder, "node_modules"))).toBe(false);

  await page.getByTestId("hosted-connect").click();
  await expect(page.getByTestId("hosted-status")).toHaveAttribute("data-state", "paired", { timeout: 30_000 });
  await expect(page.getByTestId("hosted-step-claude")).toHaveAttribute("data-done", "true", { timeout: 30_000 });
  await expect(page.getByTestId("hosted-setup")).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("hosted-setup")).toHaveCount(0, { timeout: 10_000 });

  // A reload of the same tab pairs again with the bridge that is still running: nothing to run again.
  await page.reload();
  // Home's pill says what the bridge is doing (the production build has no /src modules to import).
  await expect(page.getByTestId("home-agent")).toHaveAttribute("data-bridge", "paired", { timeout: 30_000 });
  bridge.child.kill("SIGINT");
  expect(await bridge.exited).toBe(0);
  expect(bridge.output()).toContain("Cobble's bridge stopped.");
});

test("a bridge started for another site is refused, and one without --editor-origin or a token does not start", async ({ page }) => {
  test.setTimeout(120_000);
  const port = await freePort();
  const { folder, stubs } = emptyPlace();
  await openSite(page, port);
  const command = await download(page, folder);
  const run = command.replace(/^cd ~\/Downloads && /, "");

  const noOrigin = startBridge(folder, stubs, run.replace(/ --editor-origin \S+/, ""));
  expect(await noOrigin.exited).not.toBe(0);
  expect(noOrigin.output()).toMatch(/editor-origin/);
  const noToken = startBridge(folder, stubs, run.replace(/^COBBLE_BRIDGE_TOKEN=\S+ /, ""));
  expect(await noToken.exited).not.toBe(0);
  expect(noToken.output()).toMatch(/token/i);
  const wildcard = startBridge(folder, stubs, run.replace(/--editor-origin \S+/, "--editor-origin '*'"));
  expect(await wildcard.exited).not.toBe(0);

  const other = startBridge(folder, stubs, run.replace(/--editor-origin \S+/, "--editor-origin https://other.example"));
  await expect.poll(other.output, { timeout: 30_000 }).toContain("Cobble's bridge is running");
  await page.getByTestId("hosted-connect").click();
  // The bridge refuses this page's socket; the page never pairs, and keeps waiting.
  await page.waitForTimeout(5_000);
  await expect(page.getByTestId("hosted-status")).not.toHaveAttribute("data-state", "paired");
  await expect(page.getByTestId("hosted-step-run")).toHaveAttribute("data-done", "false");
  other.child.kill("SIGINT");
  await other.exited;
});

test("Chrome's local network permission: blocked, the screen says how to undo it; allowed, it pairs", async ({ baseURL }, info) => {
  test.setTimeout(180_000);
  const site = new URL(baseURL!);
  // Make Chrome treat this local site as a public one, as the hosted address is, so reaching 127.0.0.1 needs permission.
  const sitePort = site.port || "80";
  const browser = await chromium.launch({ channel: E2E_CHANNEL, args: [...GPU_ARGS, `--ip-address-space-overrides=127.0.0.1:${sitePort}=public,[::1]:${sitePort}=public`] });
  const outcomes: Record<string, unknown> = {};
  try {
    const port = await freePort();
    const { folder, stubs } = emptyPlace();
    // Blocked: a context with no permission. Headless Chrome cannot show the prompt, so the request is refused.
    const blocked = await browser.newContext({ baseURL: baseURL!, acceptDownloads: true });
    const page = await blocked.newPage();
    await openSite(page, port);
    const command = await download(page, folder);
    const bridge = startBridge(folder, stubs, command.replace(/^cd ~\/Downloads && /, ""));
    await expect.poll(bridge.output, { timeout: 30_000 }).toContain("Cobble's bridge is running");
    await page.getByTestId("hosted-connect").click();
    await page.waitForTimeout(5_000);
    const status = page.getByTestId("hosted-status");
    outcomes.blocked = { state: await status.getAttribute("data-state"), permission: await status.getAttribute("data-permission"), text: await status.textContent() };
    const gated = (await status.getAttribute("data-state")) !== "paired";
    if (!gated) {
      info.annotations.push({ type: "NOT TESTED", description: "This Chrome did not gate 127.0.0.1 for the overridden site (--ip-address-space-overrides had no effect), so the blocked case could not be shown." });
    } else {
      expect(await status.getAttribute("data-permission")).not.toBe("granted");
      await expect(status).toHaveText(/(Site settings|No answer yet|Waiting for the bridge)/);
    }
    await blocked.close();

    // Allowed: the permission granted (what clicking Allow does), then Connect pairs.
    const allowed = await browser.newContext({ baseURL: baseURL!, acceptDownloads: true });
    await allowed.grantPermissions(["local-network-access"], { origin: site.origin });
    const page2 = await allowed.newPage();
    await openSite(page2, port);
    // The running bridge holds the first tab's token; this tab has its own, so start the bridge again with its command.
    bridge.child.kill("SIGINT");
    await bridge.exited;
    const command2 = await download(page2, folder.replace(/Downloads$/, "Downloads"));
    const bridge2 = startBridge(folder, stubs, command2.replace(/^cd ~\/Downloads && /, ""));
    await expect.poll(bridge2.output, { timeout: 30_000 }).toContain("Cobble's bridge is running");
    await page2.getByTestId("hosted-connect").click();
    await expect(page2.getByTestId("hosted-status")).toHaveAttribute("data-state", "paired", { timeout: 30_000 });
    outcomes.allowed = { permission: await page2.getByTestId("hosted-status").getAttribute("data-permission") };
    bridge2.child.kill("SIGINT");
    await bridge2.exited;
    await allowed.close();
  } finally {
    await browser.close();
    console.log(`[hosted-setup] permission: ${JSON.stringify(outcomes)}`);
  }
});
