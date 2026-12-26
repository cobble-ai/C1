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
 *     picture, and in an export of another size. They grew to twice the size in the middle of playing, over the person's face.
 */
for (const kind of ["caption", "title"] as const) test(`a ${kind} keeps its size in the picture when the preview or the export is another size`, async ({ page }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "p29-caption-"));
  const black = join(dir, "black.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=4", "-pix_fmt", "yuv420p", black]);
  try {
    await openEditor(page, black);
    const failed = await page.evaluate(async (what) => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const store = useProjectStore.getState();
      await store.updateSettings({ width: 1080, height: 1920 });
      const cue = { id: "cap", text: "my second app", startTime: 0, endTime: 3, style: { fontSize: 72, fontFamily: "Inter", color: "#ffffff", position: "bottom" } };
      // addSubtitle makes a title clip; the captions of a cut are the timeline's subtitles.
      if (what === "title") await store.addSubtitle(cue);
      else {
        const result = await store.executeAction({ id: "cap", timestamp: Date.now(), type: "subtitle/setAll", params: { subtitles: [cue] } });
        if (!result.success) return JSON.stringify(result);
      }
      useTimelineStore.getState().setPlayheadPosition(1);
      (window as unknown as { boxOf: unknown }).boxOf = (el: CanvasImageSource & { width: number; height: number }) => {
        const copy = document.createElement("canvas");
        copy.width = el.width; copy.height = el.height;
        const ctx = copy.getContext("2d")!;
        ctx.drawImage(el, 0, 0);
        const { data } = ctx.getImageData(0, 0, copy.width, copy.height);
        let left = copy.width, right = -1, top = copy.height, bottom = -1;
        for (let y = 0; y < copy.height; y++) for (let x = 0; x < copy.width; x++) if (data[(y * copy.width + x) * 4 + 1] > 160) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
        return { canvas: copy.width, width: (right - left) / copy.width, top: top / copy.height, height: (bottom - top) / copy.height };
      };
      return "";
    }, kind);
    expect(failed).toBe("");
    type Box = { canvas: number; width: number; top: number; height: number };
    /** The words' box, as shares of the frame. */
    const shown = (quality: string) => page.locator('canvas[aria-label^="Program frame"]').evaluate(async (el: HTMLCanvasElement, wanted) => {
      const { useUIStore } = await import("/src/stores/ui-store.ts" as string);
      useUIStore.getState().setPlaybackQuality(wanted);
      await new Promise((done) => setTimeout(done, 1500));
      return (window as unknown as { boxOf: (el: HTMLCanvasElement) => unknown }).boxOf(el) as Box;
    }, quality);
    const exported = (width: number) => page.evaluate(async (w) => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { useEngineStore } = await import("/src/stores/engine-store.ts" as string);
      const frame = await useEngineStore.getState().getVideoEngine().renderFrame(useProjectStore.getState().project, 1, w, (w * 16) / 9);
      return (window as unknown as { boxOf: (el: ImageBitmap) => unknown }).boxOf(frame.image) as Box;
    }, width);
    await expect.poll(async () => (await shown("full")).width, { timeout: 30_000 }).toBeGreaterThan(0.3);
    const full = await shown("full");
    const others: Array<[string, Box]> = [["half", await shown("half")], ["quarter", await shown("quarter")], ["exported at 540", await exported(540)], ["exported at 1080", await exported(1080)], ["exported at 2160", await exported(2160)]];
    for (const [name, one] of others) {
      if (name !== "exported at 1080") expect(one.canvas).not.toBe(full.canvas);
      expect(Math.abs(one.width - full.width), `${name} width`).toBeLessThan(0.03);
      expect(Math.abs(one.height - full.height), `${name} height`).toBeLessThan(0.02);
      expect(Math.abs(one.top - full.top), `${name} place`).toBeLessThan(0.02);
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

/**
 * A shot over a talking head, both too heavy to play together: the shot on top is what plays, at the cuts too, and no
 * box says a clip is hidden. A stranger saw the clip underneath while it played and the right one when it stopped.
 */
test("B-roll over a clip plays when there is room for one heavy clip only", async ({ page }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "p29-broll-"));
  const files = (["red", "green", "blue"] as const).map((colour) => {
    const path = join(dir, `${colour}.mp4`);
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${colour === "green" ? "0x00ff00" : colour}:s=1080x1920:r=30:d=2`, "-pix_fmt", "yuv420p", path]);
    return path;
  });
  try {
    await openEditor(page, files[0]);
    await importInput(page).setInputFiles(files.slice(1));
    await expect.poll(() => page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      return (useProjectStore.getState().project.mediaLibrary.items as Array<{ name: string; isPending?: boolean }>).filter((item) => !item.isPending).length;
    }), { timeout: 60_000 }).toBe(3);
    const failed = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const { getMemoryGovernor } = await import("/@id/@openreel/core" as string);
      const store = useProjectStore.getState();
      const project = () => useProjectStore.getState().project;
      await store.updateSettings({ width: 1080, height: 1920 });
      for (const track of project().timeline.tracks) for (const clip of track.clips) await store.removeClip(clip.id);
      const id = (name: string) => project().mediaLibrary.items.find((item: { name: string }) => item.name.startsWith(name)).id;
      await store.addTrack("video", 0, { name: "B-roll" });
      const [over, main] = project().timeline.tracks.filter((track: { type: string }) => track.type === "video");
      const results = [await store.addClip(main.id, id("red"), 0), await store.addClip(main.id, id("green"), 2), await store.addClip(over.id, id("blue"), 1)];
      const bad = results.find((result) => !result.success);
      if (bad) return JSON.stringify(bad);
      useTimelineStore.getState().setPlayheadPosition(0);
      // Room for one 1080 decoder and a half.
      const governor = getMemoryGovernor();
      governor.setLimitBytes((governor.reading.decoderBaselineBytes + 1.5 * 1080 * 1920 * 120) / 0.9);
      return "";
    });
    expect(failed).toBe("");
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible();
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(async () => {
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label^="Program frame"]')!;
      const copy = document.createElement("canvas");
      copy.width = copy.height = 1;
      const ctx = copy.getContext("2d", { willReadFrequently: true })!;
      const out: Array<{ at: number; colour: string; box: boolean }> = [];
      useTimelineStore.getState().play();
      const until = performance.now() + 15_000;
      while (performance.now() < until) {
        await new Promise((done) => setTimeout(done, 50));
        const at = useTimelineStore.getState().playheadPosition;
        ctx.drawImage(canvas, canvas.width / 2, canvas.height / 2, 1, 1, 0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        out.push({ at, colour: r > 150 ? "red" : g > 150 ? "green" : b > 150 ? "blue" : "none", box: /too heavy|lighter copy/.test(document.body.innerText) });
        if (at > 3.7) break;
      }
      useTimelineStore.getState().pause();
      return out;
    });
    const between = (from: number, to: number) => new Set(seen.filter(({ at }) => at > from && at < to).map(({ colour }) => colour));
    expect([...between(0.3, 0.95)], "before the shot").toEqual(["red"]);
    // Half a second to open the next clip at a cut; the picture before it stays until then.
    expect([...between(1.5, 2.95)], "the shot over both clips").toEqual(["blue"]);
    expect([...between(3.5, 4)], "after the shot").toEqual(["green"]);
    expect(seen.some(({ box }) => box), "a box over the video").toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Prompt 31, found by a stranger on 4K clips: opening the one decoder a video needs was enough to call memory high, the
 * preview got smaller and started again, closing it called memory fine, and so on, a thousand times a second. The
 * picture was black and the time stood still.
 */
test("a video plays when its own decoder is what makes memory high", async ({ page }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "p31-play-"));
  const clip = join(dir, "red.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=2160x3840:r=30:d=4", "-pix_fmt", "yuv420p", clip]);
  try {
    await openEditor(page, clip);
    const failed = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const store = useProjectStore.getState();
      const project = () => useProjectStore.getState().project;
      await store.updateSettings({ width: 1080, height: 1920 });
      if (!project().timeline.tracks.some((track: { clips: unknown[] }) => track.clips.length)) {
        const added = await store.addClip(project().timeline.tracks.find((track: { type: string }) => track.type === "video").id, project().mediaLibrary.items[0].id, 0);
        if (!added.success) return JSON.stringify(added);
      }
      // B-roll over the end of it, as a cut has: the frame loop draws the layers itself then.
      await store.addTrack("video", 0, { name: "B-roll" });
      const over = await store.addClip(project().timeline.tracks.find((track: { type: string }) => track.type === "video").id, project().mediaLibrary.items[0].id, 3);
      useTimelineStore.getState().setPlayheadPosition(0);
      return over.success ? "" : JSON.stringify(over);
    });
    expect(failed).toBe("");
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(async () => {
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const { getMemoryGovernor } = await import("/@id/@openreel/core" as string);
      const { getPlaybackEvents } = await import("/src/components/editor/preview/playback-watchdog.ts" as string);
      const governor = getMemoryGovernor();
      const alone = governor.reading.usageBytes, one = 2160 * 3840 * 120;
      // Fine without the clip's decoder, high with it.
      governor.setLimitBytes(Math.sqrt((alone / 0.45) * ((alone + one) / 0.7)));
      const levels = [governor.policy.pressure];
      useTimelineStore.getState().play();
      const until = performance.now() + 12_000;
      while (performance.now() < until && useTimelineStore.getState().playheadPosition < 2) await new Promise((done) => setTimeout(done, 50));
      levels.push(governor.policy.pressure);
      const at = useTimelineStore.getState().playheadPosition as number;
      useTimelineStore.getState().pause();
      return { at, levels, starts: (getPlaybackEvents() as Array<{ kind: string }>).filter(({ kind }) => kind === "multi-start").length };
    });
    expect(seen.levels, JSON.stringify(seen)).toEqual(["normal", expect.stringMatching(/elevated|critical/)]);
    expect(seen.at, JSON.stringify(seen)).toBeGreaterThanOrEqual(2);
    expect(seen.starts, JSON.stringify(seen)).toBeLessThanOrEqual(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
