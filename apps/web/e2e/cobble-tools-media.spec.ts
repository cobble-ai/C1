import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG } from "./env";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Media and project tools (prompt 10, part 3c): a part of a file by its source times, a file renamed and marked
 * reference only (refused on the timeline until it is usable again), and the project's frame size, rate and name.
 * Each is one undo step.
 */
const dir = mkdtempSync(join(tmpdir(), "cobble-tools-media-"));
const CLIP = join(dir, "C900 interview.MOV");
test.beforeAll(() => {
  execFileSync(E2E_FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x568:rate=30:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", CLIP]);
  writeFileSync(join(dir, "notes.txt"), "not footage");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Hook { project: { getState(): Record<string, any> } }
declare function E(): Hook;

const state = (page: Page) => page.evaluate(() => {
  const project = E().project.getState().project;
  return {
    name: project.name as string,
    settings: { width: project.settings.width, height: project.settings.height, fps: project.settings.frameRate },
    media: (project.mediaLibrary.items as Array<{ id: string; name: string; binId?: string; metadata: { duration: number } }>).map((item) => ({ id: item.id, name: item.name, binId: item.binId, duration: item.metadata.duration })),
    bins: ((project.bins ?? []) as Array<{ id: string; name: string }>).map((bin) => ({ id: bin.id, name: bin.name })),
    clips: (project.timeline.tracks as Array<{ clips: Array<{ id: string; mediaId: string; inPoint: number; duration: number; startTime: number }> }>).flatMap((track) => track.clips),
  };
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { E: () => unknown }).E = () => (window as unknown as { __openreelE2E: unknown }).__openreelE2E;
  });
});

test("a part of a file by source times; rename and reference only; project size, rate and name", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    const mcp = companion.mcp();
    const start = await state(page);
    const media = start.media[0];
    const end = Math.round(start.clips.reduce((most, clip) => Math.max(most, clip.startTime + clip.duration), 0) * 1000) / 1000;

    // 1. A part of the file: 1.0–2.5 s of the source, after the cut.
    const part = await mcp.call("edit_add_clip", { mediaId: media.id, trackId: "Main", startTime: end, sourceIn: 1, sourceOut: 2.5 });
    expect(part).toMatch(/^Done.*plays 1s–2\.5s of the file/s);
    const added = (await state(page)).clips.find((clip) => Math.abs(clip.startTime - end) < 0.01)!;
    expect(added.inPoint).toBeCloseTo(1, 2);
    expect(added.duration).toBeCloseTo(1.5, 2);
    // Past the end of the file: refused, with the file's length.
    expect(await mcp.call("edit_add_clip", { mediaId: media.id, trackId: "Main", startTime: end + 2, sourceIn: 1, sourceOut: media.duration + 10 })).toMatch(/^Not done\. The file is only/);
    // One undo step takes the clip away.
    await mcp.call("undo");
    expect((await state(page)).clips).toHaveLength(start.clips.length);

    // 2. Rename and reference only: in the Reference folder, refused on the timeline, then usable again.
    expect(await mcp.call("rename_media", { mediaId: media.id, name: "Reference reel", referenceOnly: true })).toMatch(/^Done.*renamed.*reference only/s);
    let now = await state(page);
    const bin = now.bins.find((item) => item.name === "Reference")!;
    expect(now.media[0]).toMatchObject({ name: "Reference reel", binId: bin.id });
    await expect(page.getByText("Reference reel").first()).toBeVisible();
    expect(await mcp.call("edit_add_clip", { mediaId: media.id, trackId: "Main", startTime: end })).toMatch(/^Not done\. Reference reel is marked reference only/);
    await mcp.call("undo");
    now = await state(page);
    expect(now.media[0].name).toBe(media.name);
    expect(now.media[0].binId ?? null).toBeNull();
    await mcp.call("redo");
    expect(await mcp.call("rename_media", { mediaId: media.id, referenceOnly: false })).toMatch(/usable on the timeline again/);
    expect(await mcp.call("edit_add_clip", { mediaId: media.id, trackId: "Main", startTime: end })).toMatch(/^Done/);

    // 4 (first). Import by path: a .MOV with sound comes in once; a second ask is reported, a text file is refused.
    const imported = await mcp.call("import_media", { paths: [CLIP, join(dir, "notes.txt"), join(dir, "missing.mp4")] });
    expect(imported).toMatch(/^Done\. Imported 1 of 3\./);
    expect(imported).toMatch(/C900 interview\.MOV: \S+ \(video, 3[.0-9]*s, 320×568, with sound\)/);
    expect(imported).toMatch(/notes\.txt: not imported\. notes\.txt is not a video, audio or image file/);
    expect(imported).toMatch(/missing\.mp4: not imported\. There is no file/);
    expect((await state(page)).media.map((item) => item.name)).toContain("C900 interview.MOV");
    expect(await mcp.call("import_media", { paths: [CLIP] })).toMatch(/already in the library as/);

    // 3. Project settings: 1440 × 2560 at 25 fps, renamed; bad sizes refused; one undo restores all three.
    expect(await mcp.call("set_project", { width: 1081 })).toMatch(/^Not done\. Width and height must be even/);
    const set = await mcp.call("set_project", { width: 1440, height: 2560, fps: 25, name: "Prelaunch test" });
    expect(set).toMatch(/^Done\. The project is now 1440 × 2560 at 25 fps, named "Prelaunch test"/);
    now = await state(page);
    expect(now.settings).toEqual({ width: 1440, height: 2560, fps: 25 });
    expect(now.name).toBe("Prelaunch test");
    await mcp.call("undo");
    now = await state(page);
    expect(now.settings).toEqual(start.settings);
    expect(now.name).toBe(start.name);

    // 5. A new, empty project at 1440 × 1080, 25 fps, opened; the agent keeps working in it.
    const made = await mcp.call("create_project", { name: "Limit test", width: 1440, height: 1080, fps: 25 });
    expect(made).toMatch(/^Done\. Made and opened project “Limit test” \(\S+\): 1440 × 1080 at 25 fps, empty/);
    now = await state(page);
    expect(now).toMatchObject({ name: "Limit test", settings: { width: 1440, height: 1080, fps: 25 }, media: [], clips: [] });
    expect(await mcp.call("read_project")).toMatch(/Limit test/);
    // A size chosen on purpose stays: the first clip (portrait) does not reshape the canvas, by tool or by hand.
    const id = /C900 interview\.MOV: (\S+) /.exec(await mcp.call("import_media", { paths: [CLIP] }))![1];
    expect(await mcp.call("edit_add_clip", { mediaId: id, trackId: "Main", startTime: 0 })).toMatch(/^Done/);
    await page.evaluate(async (mediaId) => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const state = useProjectStore.getState();
      await state.addClipToNewTrack(mediaId, 0);
    }, id);
    expect((await state(page)).settings).toEqual({ width: 1440, height: 1080, fps: 25 });
  } finally {
    await companion.close();
  }
});
