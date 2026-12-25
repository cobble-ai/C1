import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
import { showAllFindings } from "./check-kit";

/**
 * Prompt 11, part 10.4: the whole plan flow on the person's real footage, in a new project in a throwaway browser
 * profile (deleted after, with the project in it). It never runs in the suite: it needs
 *   COBBLE_REAL_FILES  a file listing absolute footage paths, one per line (read only)
 *   COBBLE_REAL_PLAN   the plan to paste
 *   COBBLE_REAL_WORDS  a JSON file { fileName: [{ text, start, end }] } with each clip's words (whisper.cpp, made
 *                      outside the repo), adopted as the clip's transcript so the run does not wait on in-browser Whisper
 *   COBBLE_REAL_OUT    a folder outside the repo for the counts it prints
 * Optional COBBLE_REAL_EXPORT_DIR: where the export goes (outside the repo). Only counts and timings are written.
 */
const FILES = process.env.COBBLE_REAL_FILES ?? "";
const PLAN = process.env.COBBLE_REAL_PLAN ?? "";
const WORDS = process.env.COBBLE_REAL_WORDS ?? "";
const OUT = process.env.COBBLE_REAL_OUT ?? "";

test.skip(!FILES || !PLAN || !WORDS || !OUT, "needs COBBLE_REAL_FILES, COBBLE_REAL_PLAN, COBBLE_REAL_WORDS and COBBLE_REAL_OUT");

type Hook = { __openreelE2E: { project: { getState: () => any } } };

async function adopt(page: Page, words: Record<string, Array<{ text: string; start: number; end: number }>>) {
  return page.evaluate(async (all) => {
    const { getSourceTranscriptStore } = await import(/* @vite-ignore */ "/src/stores/source-transcript-store.ts" as string);
    const store = (window as unknown as Hook).__openreelE2E.project.getState();
    let adopted = 0;
    for (const item of store.project.mediaLibrary.items) {
      const list = all[item.name];
      if (!list) continue;
      const cues = list.length
        ? [{ id: `cue-${item.id}`, text: list.map((w) => w.text).join(" "), startTime: list[0].start, endTime: list[list.length - 1].end, words: list.map((w) => ({ text: w.text, startTime: w.start, endTime: w.end })) }]
        : [];
      await getSourceTranscriptStore().getState().adopt(item, cues, "whisper.cpp");
      adopted += 1;
    }
    return adopted;
  }, words);
}

const counts = (page: Page) =>
  page.evaluate(() => {
    const project = (window as unknown as Hook).__openreelE2E.project.getState().project;
    const plan = project.videoPlan;
    const matches = Object.values(plan?.matches ?? {}) as Array<{ status: string }>;
    return {
      lines: plan?.plan?.lines?.length ?? 0,
      matched: matches.filter((m) => m.status === "matched").length,
      choose: matches.filter((m) => m.status === "choose").length,
      missing: matches.filter((m) => m.status === "missing").length,
      decisions: (plan?.decisions ?? []).length,
      autoChanges: (plan?.autoChanges ?? []).length,
      tracks: project.timeline.tracks.map((t: { type: string; clips: unknown[] }) => `${t.type}:${t.clips.length}`),
    };
  });

test("the plan flow on the real footage", async ({ baseURL }) => {
  test.setTimeout(45 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const files = readFileSync(FILES, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  const plan = readFileSync(PLAN, "utf8");
  const words = JSON.parse(readFileSync(WORDS, "utf8"));
  const result: Record<string, unknown> = { files: files.length };
  const log = () => writeFileSync(join(OUT, "plan-flow.json"), JSON.stringify(result, null, 2));

  const profile = mkdtempSync(join(tmpdir(), "cobble-real-plan-"));
  const context = await chromium.launchPersistentContext(profile, { baseURL, acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 200)));
  const port = await freePort();
  let companion: Awaited<ReturnType<typeof startCompanion>> | null = null;
  try {
    await page.addInitScript(() => {
      localStorage.setItem("openreel-onboarding-complete", "true");
      localStorage.setItem("openreel-mograph-tour-complete", "true");
    });
    await page.goto(`/?bridgePort=${port}`);

    // Home → New video → the clips.
    const t0 = Date.now();
    await page.getByTestId("home-new-video").click();
    await expect(page.getByTestId("new-video-screen")).toBeVisible();
    await page.getByTestId("nv-files").setInputFiles(files);
    await expect(page.getByTestId("nv-clip")).toHaveCount(files.length, { timeout: 10 * 60_000 });
    await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.mediaLibrary.items.length), { timeout: 10 * 60_000 }).toBe(files.length);
    result.importSeconds = (Date.now() - t0) / 1000;
    result.adopted = await adopt(page, words);
    // Every clip settles: transcribed (adopted), no sound, or an error; none still waiting.
    const statuses = () => page.getByTestId("nv-clip-status").allTextContents();
    await expect.poll(async () => (await statuses()).filter((s) => /Transcrib(ing)|Waiting|Getting ready/.test(s)).length, { timeout: 120_000 }).toBe(0);
    result.statuses = (await statuses()).reduce<Record<string, number>>((all, s) => ({ ...all, [s]: (all[s] ?? 0) + 1 }), {});
    result.kinds = await page.getByTestId("nv-clip").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-kind")));
    result.broken = await page.getByTestId("nv-broken").count();

    // Paste the plan; the parser's line.
    const tPaste = Date.now();
    await page.getByTestId("nv-paste").fill(plan);
    result.parsed = await page.getByTestId("nv-parse").getByRole("status").textContent();
    result.unsure = await page.getByTestId("nv-unsure").count();

    // Continue → the plan view.
    const tContinue = Date.now();
    await page.getByTestId("nv-continue").click();
    await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("plan-counts")).toBeVisible({ timeout: 120_000 });
    result.planCounts = await page.getByTestId("plan-counts").textContent();
    result.missingLines = await page.getByTestId("plan-missing").count();
    log();

    // Make the cut; answer each question with the recommended option.
    await page.getByTestId("plan-make-cut").click();
    await expect(page.getByTestId("cut-screen")).toBeVisible();
    const questions: string[] = [];
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      if (await page.getByTestId("cut-open").isVisible().catch(() => false)) break;
      const question = page.getByTestId("cut-question");
      if (await question.isVisible().catch(() => false)) {
        const heading = (await question.getByRole("heading").textContent()) ?? "";
        if (!questions.includes(heading)) questions.push(heading.replace(/[^\s]+\.(mov|wav|mp4)/gi, "<clip>"));
        await question.locator("button[data-primary]").first().click();
        await page.waitForTimeout(300);
        continue;
      }
      if (await page.getByRole("alert").isVisible().catch(() => false)) {
        result.failed = await page.getByRole("alert").textContent();
        break;
      }
      await page.waitForTimeout(250);
    }
    await expect(page.getByTestId("cut-open")).toBeVisible({ timeout: 5_000 });
    result.questions = questions.length;
    result.cutSummary = await page.getByTestId("cut-done").textContent();
    await page.getByTestId("cut-open").click();
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
    result.continueToCutSeconds = (Date.now() - tContinue) / 1000;
    result.pasteToCutSeconds = (Date.now() - tPaste) / 1000;
    result.state = await counts(page);
    log();

    // The plan check.
    await page.getByTestId("plan-check-button").click();
    await expect(page.getByTestId("plan-check-panel")).toBeVisible();
    result.checkSummary = await page.getByTestId("plan-check-summary").textContent();
    await showAllFindings(page);
    result.checkItems = await page.getByTestId("plan-check-panel").getByTestId("check-item").evaluateAll((items) => items.map((item) => item.getAttribute("data-kind")));
    await page.keyboard.press("Escape");
    log();

    // Export, kept only outside the repo.
    const exportDir = process.env.COBBLE_REAL_EXPORT_DIR;
    if (exportDir) {
      companion = await startCompanion(page, port);
      await expectPaired(page);
      const tExport = Date.now();
      const downloading = page.waitForEvent("download", { timeout: 20 * 60_000 });
      const reply = await companion.mcp("real-plan").call("export_project", { width: 1080, height: 1920, fps: 30 }, 20 * 60_000);
      mkdirSync(exportDir, { recursive: true });
      const target = join(exportDir, `plan-flow-${basename(profile)}.mp4`);
      await (await downloading).saveAs(target);
      result.export = { ok: /^Done\./.test(String(reply)), seconds: (Date.now() - tExport) / 1000, file: target };
    }
    result.pageErrors = errors.length;
    log();
  } finally {
    log();
    await companion?.close();
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
