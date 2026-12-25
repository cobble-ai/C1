import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { connect, home } from "./buddy-kit";
import { importInput, openEditor } from "./helpers";
import { makeShoot, setPlan } from "./plan-shoot";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Prompt 29, part 1: what broke on real footage, held in place with generated clips.
 *
 *  1. The tab closed halfway through New video: the clips and the pasted script are both there again, and "Wake me up"
 *     does not come up over them when Claude is connected.
 *  2. A voice from across the room (16 dB down) comes out of the first cut at a level people can hear.
 */

test("the tab closed halfway: the clips and the pasted script come back, and nothing covers them", async ({ page }) => {
  test.setTimeout(240_000);
  const shoot = makeShoot();
  // The same pairing token before and after, so the companion can be there first, as `pnpm cobble` is.
  await page.addInitScript(() => {
    const real = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = ((into: Uint8Array) => (into instanceof Uint8Array && into.length === 24 ? into.fill(41) : real(into))) as typeof crypto.getRandomValues;
  });
  const port = await home(page);
  let setup = await connect(page, port, [], []);
  try {
    await page.getByTestId("home-files").setInputFiles([shoot.talking, shoot.broll]);
    await expect(page.getByTestId("nv-clip")).toHaveCount(2, { timeout: 120_000 });
    const script = "Nobody tells you how long editing takes.\nI timed my last video at six hours.";
    await page.getByTestId("nv-paste").fill(script);
    // The project is saved a moment after its last change.
    await page.waitForTimeout(3_000);
    const url = new URL(page.url());
    url.searchParams.set("firstRun", "1");
    const { token } = setup.companion;
    // A page of the same address with nothing of Cobble on it.
    await page.goto("/favicon.svg");
    await setup.companion.close();
    setup = await connect(page, port, [], [], undefined, { token, editorUrl: url.href });
    setup.companion.relay.setSkills(["Claude Code"]);
    await page.goto(url.href);
    await expect(page.getByTestId("nv-clip")).toHaveCount(2, { timeout: 60_000 });
    await expect(page.getByTestId("nv-paste")).toHaveValue(script);
    // Longer than setup waits (12 s) before it calls something missing.
    await page.waitForTimeout(13_000);
    await expect(page.getByTestId("setup-screen")).toHaveCount(0);
  } finally {
    await setup.companion.close();
    rmSync(shoot.dir, { recursive: true, force: true });
  }
});

test("a voice from across the room comes out loud enough, without a button", async ({ page }) => {
  test.setTimeout(400_000);
  const shoot = makeShoot();
  const quiet = join(shoot.dir, "quiet.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", shoot.talking, "-c:v", "copy", "-af", "volume=-16dB", "-c:a", "aac", "-b:a", "128k", quiet]);
  renameSync(quiet, shoot.talking);
  const port = await freePort();
  await openEditor(page, shoot.talking, `/?bridgePort=${port}`);
  await importInput(page).setInputFiles([shoot.screen, shoot.broll]);
  await page.getByLabel("Select media screen.mp4").waitFor({ timeout: 90_000 });
  await page.getByLabel("Select media broll.mp4").waitFor({ timeout: 90_000 });
  await page.evaluate(async (words) => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items.find((item: { name: string }) => item.name === "talking.mp4");
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
  }, shoot.words);
  const projectId = await setPlan(page, shoot);
  await page.evaluate((id) => { location.hash = `#/project/${id}/cut`; }, projectId);
  await page.getByTestId("cut-option-middle").click({ timeout: 90_000 });
  await expect(page.getByTestId("cut-done")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("cut-open").click();
  await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 30_000 });
  const companion = await startCompanion(page, port);
  await expectPaired(page);
  try {
    const downloading = page.waitForEvent("download", { timeout: 300_000 });
    expect(await companion.mcp("export").call("export_project", { width: 540, height: 960, fps: 30 }, 300_000)).toMatch(/^Done\. Saved /);
    const file = join(shoot.dir, "export.mp4");
    await (await downloading).saveAs(file);
    const loudness = (path: string) => {
      const said = execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -i "$0" -af ebur128 -f null - 2>&1`, path]).toString();
      return Number(/Integrated loudness:\s*I:\s*(-?[\d.]+) LUFS/.exec(said)?.[1]);
    };
    const before = loudness(shoot.talking), after = loudness(file);
    test.info().annotations.push({ type: "measured", description: `${before} LUFS filmed, ${after} LUFS exported` });
    console.log(`filmed ${before} LUFS, exported ${after} LUFS`);
    expect(before).toBeLessThan(-32);
    expect(after).toBeGreaterThan(-17);
    expect(after).toBeLessThan(-12);
  } finally {
    await companion.close();
    rmSync(shoot.dir, { recursive: true, force: true });
  }
});

/**
 *  4. With a smaller preview (the computer short of memory, or a big project) captions and titles keep their size in the
 *     picture. They grew to twice the size in the middle of playing, over the person's face.
 */
test("captions keep their size in the picture when the preview gets smaller", async ({ page }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "p29-caption-"));
  const black = join(dir, "black.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=4", "-pix_fmt", "yuv420p", black]);
  try {
    await openEditor(page, black);
    await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const store = useProjectStore.getState();
      await store.updateSettings({ width: 1080, height: 1920 });
      await store.addSubtitle({ id: "cap", text: "my second app", startTime: 0, endTime: 3, style: { fontSize: 72, fontFamily: "Inter", color: "#ffffff", position: "bottom" } });
      useTimelineStore.getState().setPlayheadPosition(1);
    });
    const canvas = page.locator('canvas[aria-label^="Program frame"]');
    /** The caption's box, as shares of the frame. */
    const box = (quality: string) => canvas.evaluate(async (el: HTMLCanvasElement, wanted) => {
      const { useUIStore } = await import("/src/stores/ui-store.ts" as string);
      useUIStore.getState().setPlaybackQuality(wanted);
      await new Promise((done) => setTimeout(done, 1500));
      const copy = document.createElement("canvas");
      copy.width = el.width; copy.height = el.height;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(el, 0, 0);
      const { data } = ctx.getImageData(0, 0, copy.width, copy.height);
      let left = copy.width, right = -1, top = copy.height, bottom = -1;
      for (let y = 0; y < copy.height; y++) for (let x = 0; x < copy.width; x++) if (data[(y * copy.width + x) * 4 + 1] > 160) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
      return { canvas: copy.width, width: (right - left) / copy.width, top: top / copy.height, height: (bottom - top) / copy.height };
    }, quality);
    await expect.poll(async () => (await box("full")).width, { timeout: 30_000 }).toBeGreaterThan(0.3);
    const full = await box("full");
    for (const quality of ["half", "quarter"]) {
      const small = await box(quality);
      expect(small.canvas).toBeLessThan(full.canvas);
      expect(Math.abs(small.width - full.width), quality).toBeLessThan(0.03);
      expect(Math.abs(small.height - full.height), quality).toBeLessThan(0.02);
      expect(Math.abs(small.top - full.top), quality).toBeLessThan(0.02);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 *  3. No script: the first draft is what was said, in filming order. The person's own Claude puts it in order once, by
 *     itself; a line nobody said does not survive it; a line comes out with one press, and Undo brings it back.
 */
test("no script: the draft is put in order once, nothing nobody said stays, and a line comes out with one press", async ({ page }) => {
  test.setTimeout(240_000);
  const shoot = makeShoot();
  const port = await home(page);
  const lines = ["I timed my last video at six hours.", "Nobody tells you how long editing takes.", "Everyone in Lisbon already pays me for this.", "Follow along for part two."];
  const setup = await connect(page, port, [], [
    { match: "Put what I said in a good order", commands: [
      "sleep 3000",
      `call plan_set ${JSON.stringify({ lines: lines.map((text, i) => ({ role: i === 0 ? "hook" : i === 3 ? "end" : "line", text, layout: "face-close" })) })}`,
      "say It opens on the six hours.",
    ] },
  ]);
  try {
    // The words are given, not transcribed: this is about the draft.
    await page.evaluate(async (words) => {
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const give = () => {
        const { entries } = getSourceTranscriptStore().getState();
        for (const media of useProjectStore.getState().project.mediaLibrary.items as Array<{ id: string; name: string }>) {
          if (media.name === "talking.mp4" && entries[media.id]?.mediaHash !== "test") getSourceTranscriptStore().setState({ entries: { ...entries, [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
        }
      };
      useProjectStore.subscribe(give);
      getSourceTranscriptStore().subscribe(give);
    }, shoot.words);
    await page.getByTestId("home-files").setInputFiles([shoot.talking, shoot.broll]);
    await expect(page.getByTestId("nv-clip")).toHaveCount(2, { timeout: 120_000 });
    await expect(page.getByTestId("nv-continue")).toBeEnabled({ timeout: 60_000 });
    await page.getByTestId("nv-continue").click();
    await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 60_000 });
    // While the lines move, the cut can be made but isn't what to press.
    const make = page.getByTestId("plan-make-cut");
    await expect(make).toHaveAttribute("data-quiet", "true", { timeout: 60_000 });
    await expect(make).toHaveText("Make it now");
    await expect(page.getByTestId("plan-tidied")).toContainText("It opens on the six hours.", { timeout: 60_000 });
    const texts = () => page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      return (useProjectStore.getState().project.videoPlan?.plan.lines ?? []).map((line: { text: string }) => line.text) as string[];
    });
    expect(await texts()).toEqual([lines[0], lines[1], lines[3]]);
    await expect(make).toHaveText("Make the cut");
    await page.getByTestId("plan-remove-line").nth(1).click();
    await expect(page.getByTestId("plan-taken")).toContainText(lines[1]);
    expect(await texts()).toEqual([lines[0], lines[3]]);
    await page.getByTestId("plan-taken-undo").click();
    await expect.poll(texts).toEqual([lines[0], lines[1], lines[3]]);
    // As it was filmed, again.
    await page.getByTestId("plan-tidy-undo").click();
    await expect.poll(async () => (await texts())[0]).toBe(lines[1]);
  } finally {
    await setup.companion.close();
    rmSync(shoot.dir, { recursive: true, force: true });
  }
});
