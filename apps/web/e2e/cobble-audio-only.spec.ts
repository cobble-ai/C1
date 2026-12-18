import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG } from "./env";
import { importInput, openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Sound from a video file, on its own (prompt 10, failure 1): a video file's sound on the Music track plays in the
 * mix; a clip's sound detached to an audio track stays when the picture is deleted; a video with no sound track is
 * refused with that reason; the media menu has "Add audio only to timeline" for the person.
 */
const dir = mkdtempSync(join(tmpdir(), "cobble-audio-only-"));
const SILENT = join(dir, "Screen Recording silent.MOV");
test.beforeAll(() => {
  // A screen recording with no sound track, with an uppercase extension.
  execFileSync(E2E_FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x568:rate=30:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", SILENT]);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Hook { project: { getState(): Record<string, any> }; audio: Record<string, any> }
declare function E(): Hook;

const rms = (page: Page, seconds: number) => page.evaluate(async (len) => {
  const engine = E().audio.getAudioEngine();
  if (!engine.isInitialized()) await engine.initialize();
  const out = await engine.renderAudio(E().project.getState().getFullProject(), 0, len);
  const data = out.buffer.getChannelData(0) as Float32Array;
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / data.length);
}, seconds);

const tracks = (page: Page) => page.evaluate(() => (E().project.getState().project.timeline.tracks as Array<{ id: string; type: string; name: string; clips: Array<{ id: string; mediaId: string; volume: number; startTime: number }> }>)
  .map((track) => ({ id: track.id, type: track.type, name: track.name, clips: track.clips.map((clip) => ({ id: clip.id, mediaId: clip.mediaId, volume: clip.volume, start: clip.startTime })) })));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { E: () => unknown }).E = () => (window as unknown as { __openreelE2E: unknown }).__openreelE2E;
  });
});

test("a video file's sound goes on the Music track and plays; detached sound outlives its picture; no sound is said plainly", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    const mcp = companion.mcp();
    const [main] = await tracks(page);
    const clip = main.clips[0];
    // The picture's own sound off: the mix is silent.
    expect(await mcp.call("edit_volume", { clipId: clip.id, volume: 0 })).toMatch(/^Done/);
    expect(await rms(page, 2)).toBeLessThan(0.001);

    // The video file's sound on Music, as audio only: it plays.
    const added = await mcp.call("edit_add_clip", { mediaId: clip.mediaId, trackId: "Music", startTime: 0 });
    expect(added).toMatch(/^Done/);
    const music = (await tracks(page)).find((track) => track.name === "Music")!;
    expect(music.type).toBe("audio");
    expect(music.clips).toEqual([expect.objectContaining({ mediaId: clip.mediaId, start: 0 })]);
    expect(await rms(page, 2)).toBeGreaterThan(0.05);
    expect(await mcp.call("undo")).toMatch(/Done|Undid|undo/i);
    expect((await tracks(page)).some((track) => track.name === "Music")).toBe(false);

    // Detach: the picture's sound to an audio track, the picture muted, then the picture deleted: the sound stays.
    expect(await mcp.call("edit_volume", { clipId: clip.id, volume: 1 })).toMatch(/^Done/);
    expect(await mcp.call("edit_detach_audio", { clipId: clip.id })).toMatch(/^Done/);
    const afterDetach = await tracks(page);
    const sound = afterDetach.find((track) => track.type === "audio")!;
    expect(sound.clips).toEqual([expect.objectContaining({ mediaId: clip.mediaId, start: clip.start })]);
    expect(afterDetach[0].clips[0].volume).toBe(0);
    const level = await rms(page, 2);
    expect(level).toBeGreaterThan(0.05);
    expect(await mcp.call("edit_delete", { clipIds: [clip.id] })).toMatch(/^Done/);
    const afterDelete = await tracks(page);
    expect(afterDelete.find((track) => track.id === sound.id)!.clips).toHaveLength(1);
    expect(Math.abs((await rms(page, 2)) - level)).toBeLessThan(0.01);

    // A video with no sound track (a screen recording, .MOV): refused, with the reason.
    await importInput(page).setInputFiles(SILENT);
    await page.getByLabel("Select media Screen Recording silent.MOV").waitFor({ timeout: 60_000 });
    const silentId = await page.evaluate(() => (E().project.getState().project.mediaLibrary.items as Array<{ id: string; name: string }>).find((item) => item.name.startsWith("Screen Recording"))!.id);
    const refused = await mcp.call("edit_add_clip", { mediaId: silentId, trackId: "Music", startTime: 0 });
    expect(refused).toMatch(/^Not done\. Music is an audio track, and this video file has no sound track/);

    // The person: the media menu's "Add audio only to timeline", at the playhead, on Music.
    await page.getByRole("button", { name: "Media actions for three-scenes.mp4" }).click();
    await page.getByTestId("media-add-audio-only").click();
    await expect.poll(async () => (await tracks(page)).find((track) => track.name === "Music")?.clips.length ?? 0).toBe(1);
    // The silent recording does not offer it.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Media actions for Screen Recording silent.MOV" }).click();
    await expect(page.getByTestId("media-add-audio-only")).toHaveCount(0);
  } finally {
    await companion.close();
  }
});
