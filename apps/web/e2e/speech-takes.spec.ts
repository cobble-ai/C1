import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { GPU_ARGS, E2E_CHANNEL } from "./env";
import { importInput, readSource, undo } from "./helpers";
import { makeSpeechFixture } from "./speech-takes-lib";
import { openBlank } from "./home-doors";

/**
 * On-device transcription to takes, for real: the Whisper model runs in the browser on a five-minute clip, then the
 * Takes panel plays, switches and reorders. Opt in with COBBLE_SPEECH_E2E=1 (macOS only; the first run downloads the
 * speech model). COBBLE_SPEECH_PROFILE=<dir> keeps the model cached between runs, so the second run measures a warm
 * start. COBBLE_SPEECH_SECONDS changes the clip length.
 */
const SECONDS = Number(process.env.COBBLE_SPEECH_SECONDS ?? 300);

test("transcribes speech on this device and edits its takes", async ({ baseURL }) => {
  test.skip(process.env.COBBLE_SPEECH_E2E !== "1" || process.platform !== "darwin", "opt-in: set COBBLE_SPEECH_E2E=1 on macOS");
  test.setTimeout(45 * 60_000);

  const work = mkdtempSync(join(tmpdir(), "cobble-speech-"));
  const fixture = makeSpeechFixture(work, SECONDS);
  const name = `speech-${SECONDS}s.wav`;
  const profile = process.env.COBBLE_SPEECH_PROFILE ?? join(work, "profile");
  const context = await chromium.launchPersistentContext(profile, {
    channel: E2E_CHANNEL,
    headless: true,
    args: GPU_ARGS,
    baseURL,
    viewport: { width: 1600, height: 900 },
  });
  const page = context.pages()[0] ?? (await context.newPage());
  // Everything that leaves the page: only model files may be fetched, and nothing may be uploaded.
  const outside: string[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (!["localhost", "127.0.0.1", ""].includes(url.hostname)) outside.push(`${request.method()} ${url.hostname}`);
  });
  const logs: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("[Whisper]")) logs.push(message.text());
    if (message.type() === "error") console.log(`[page error] ${message.text().slice(0, 300)}`);
  });
  page.on("load", () => console.log("[speech] page load"));
  try {
    await page.addInitScript(() => {
      localStorage.setItem("openreel-onboarding-complete", "true");
      localStorage.setItem("openreel-mograph-tour-complete", "true");
    });
    // A kept profile keeps only the model: saved projects would raise the recovery prompt, and a saved transcript
    // would skip the work being measured.
    const session = await context.newCDPSession(page);
    await session.send("Storage.clearDataForOrigin", { origin: baseURL!, storageTypes: "indexeddb,local_storage" });
    await page.goto("/");
    await openBlank(page);
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 120_000 });
    await importInput(page).setInputFiles(fixture);
    await page.getByLabel(`Select media ${name}`).waitFor({ timeout: 120_000 });
    const gpu = await page.evaluate(async () => {
      const adapter = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu?.requestAdapter();
      return !!(await Promise.race([adapter, new Promise((resolve) => setTimeout(resolve, 8_000, null))]));
    });

    await page.getByRole("button", { name: "Footage", exact: true }).click({ timeout: 60_000 });
    const panel = page.getByTestId("takes-panel");
    const transcribe = panel.getByTestId("takes-transcribe");
    await expect(transcribe).toBeEnabled({ timeout: 60_000 });
    const started = Date.now();
    await transcribe.click();
    const lines = panel.getByTestId("take-line");
    // Report progress while the model downloads and runs, and stop at once if the editor is gone.
    for (let reported = 0; ; ) {
      if (await lines.first().or(panel.getByRole("alert").first()).isVisible()) break;
      await expect(panel, "the editor reloaded during transcription").toBeVisible();
      if (Date.now() - reported > 20_000) {
        reported = Date.now();
        const row = (await panel.getByTestId("takes-media").allInnerTexts()).join(" | ").replace(/\s+/g, " ");
        console.log(`[speech] ${((reported - started) / 1000).toFixed(0)}s: ${row}`);
      }
      await page.waitForTimeout(500);
    }
    const elapsed = (Date.now() - started) / 1000;
    await expect(panel.getByRole("alert")).toHaveCount(0);

    const takes = panel.getByTestId("take");
    console.log(
      `[speech] clip ${SECONDS}s, button to takes ${elapsed.toFixed(1)}s (${(SECONDS / elapsed).toFixed(1)}x real time), ` +
        `WebGPU adapter ${gpu}, ${await lines.count()} lines, ${await takes.count()} takes`,
    );
    for (const log of logs) console.log(`[speech] ${log}`);
    console.log(`[speech] first lines:\n${(await lines.allInnerTexts()).slice(0, 4).join("\n---\n")}`);
    console.log(`[speech] requests outside the app: ${JSON.stringify([...new Set(outside)])}`);
    expect(outside.filter((entry) => !entry.startsWith("GET ") && !entry.startsWith("HEAD "))).toEqual([]);

    // The transcript has real word times, and the repeated attempts were grouped.
    await expect(panel.getByText("Word times are estimated.")).toHaveCount(0);
    expect(await lines.count()).toBeGreaterThan(1);
    expect(await takes.count()).toBeGreaterThan(await lines.count());

    // Click to play: the Source monitor plays that stretch and stops at its end.
    const first = lines.first().getByTestId("take").first();
    await first.getByTestId("take-play").click();
    await expect.poll(async () => (await readSource(page)).rate).toBe(1);
    const from = (await readSource(page)).position;
    await expect.poll(async () => (await readSource(page)).rate, { timeout: 30_000 }).toBe(0);
    expect((await readSource(page)).position).toBeGreaterThan(from);
    expect((await readSource(page)).position).toBeLessThan(30);

    // Switch the chosen take, drag the second line above the first, then undo: neither is reverted.
    // Tall enough that both ends of the drag stay on screen with five minutes of attempts in the list.
    await page.setViewportSize({ width: 1600, height: 2400 });
    await first.getByTestId("take-choose").click();
    await expect(first.getByTestId("take-chosen")).toHaveAttribute("data-chosen-by", "manual");
    // Read the id now: `first` follows whichever line is on top after the drag.
    const chosen = await first.getAttribute("data-take-id");
    const idsOf = () => lines.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-line-id")));
    const before = await idsOf();
    await lines.nth(1).getByTestId("take-line-handle").dragTo(lines.nth(0));
    await expect.poll(idsOf).toEqual([before[1], before[0], ...before.slice(2)]);
    await undo(page);
    await expect.poll(idsOf).toEqual([before[1], before[0], ...before.slice(2)]);
    await expect(panel.locator(`[data-take-id="${chosen}"]`)).toHaveAttribute("data-chosen", "true");
    await page.screenshot({ path: join(process.env.COBBLE_SPEECH_SHOTS ?? work, "takes-panel.png") });
  } finally {
    await context.close();
  }
});
