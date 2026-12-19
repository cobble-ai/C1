import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
// @ts-expect-error plain JS helper shared with the eval
import { listen, decode, againstSource } from "../../../eval/listen.mjs";

/**
 * Listening to an exported cut in code (prompt 8, part 4): cut the sample shoot in the middle of speech, export it
 * through the agent's own export, and check the file: no clicks at the cuts, sound where the timeline says, no
 * doubled sound, audio and video together.
 */
const out = fileURLToPath(new URL("../../../eval/runs/p8/listen/", import.meta.url));

test("an exported cut has no clicks at its cuts, no gaps, no doubled sound, and stays in sync", async ({ page }) => {
  test.setTimeout(300_000);
  mkdirSync(out, { recursive: true });
  const port = await freePort();
  await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
  await page.goto(`/?firstRun=1&bridgePort=${port}`);
  // The sample shoot straight into the editor (Home's "Try the sample shoot" is now the guided tour).
  await page.getByTestId("home-sample").waitFor({ timeout: 60_000 });
  await page.evaluate(async () => {
    const { openSampleShoot } = await import("/src/services/footage.ts" as string);
    await openSampleShoot();
    window.location.hash = "#/editor";
  });
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    const agent = companion.mcp("listen");
    // Three pieces, each starting and ending inside a word, where a hard cut clicks.
    expect(await agent.call("edit_keep", { ranges: [{ start: 1.03, end: 3.11 }, { start: 5.27, end: 7.93 }, { start: 10.41, end: 12.66 }] })).toMatch(/^Done/);
    const clips = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { project } = useProjectStore.getState();
      const media = new Map(project.mediaLibrary.items.map((item: { id: string; name: string }) => [item.id, item.name]));
      return project.timeline.tracks.flatMap((track: { clips: Array<{ mediaId: string; startTime: number; duration: number; inPoint: number; speed?: number }> }) =>
        track.clips.filter((clip) => media.get(clip.mediaId) === "talking-head.mp4").map((clip) => ({ start: clip.startTime, duration: clip.duration, inPoint: clip.inPoint, speed: clip.speed ?? 1 })));
    });
    expect(clips.length).toBe(3);
    const downloads: Array<{ name: string; path: string }> = [];
    page.on("download", (download) => void download.path().then((path) => downloads.push({ name: download.suggestedFilename(), path })));
    expect(await agent.call("export_versions", {})).toMatch(/^Done/);
    await expect.poll(() => downloads.filter((file) => file.name.endsWith(".mp4")).length, { timeout: 180_000 }).toBeGreaterThan(0);
    const file = `${out}cut.mp4`;
    writeFileSync(file, readFileSync(downloads.find((item) => item.name.endsWith(".mp4"))!.path));

    const cuts = clips.slice(1).map((clip) => clip.start);
    const heard = listen(file, { cuts });
    const source = fileURLToPath(new URL("../public/sample/talking-head.mp4", import.meta.url));
    const pieces = againstSource(decode(file), decode(source), clips);
    writeFileSync(`${out}report.json`, JSON.stringify({ clips, cuts, heard, pieces }, null, 2));
    expect(heard.clicks, "clicks at cuts").toEqual([]);
    expect(heard.sync.ok, JSON.stringify(heard.sync)).toBe(true);
    expect(heard.doubled).toBe(false);
    for (const piece of pieces) {
      expect(piece.corr, `sound of the piece at ${piece.start}s`).toBeGreaterThan(0.9);
      expect(Math.abs(piece.lagMs), `sync of the piece at ${piece.start}s`).toBeLessThanOrEqual(25);
      expect(piece.gain, `level of the piece at ${piece.start}s`).toBeLessThan(1.3);
    }
  } finally {
    await companion.close();
  }
});
