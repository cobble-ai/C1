import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Timeline tools from the Palmier comparison (prompt 10, part 3c): search what is said, remove silences, a ripple
 * insert, swap a clip's footage, and track changes. Each is one undo step, checked in the project.
 */
interface Hook { __openreelE2E: { project: { getState(): Record<string, any> } } }

const clips = (page: Page) => page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.timeline.tracks as Array<{ id: string; name: string; muted?: boolean; clips: Array<{ id: string; mediaId: string; startTime: number; duration: number; inPoint: number }> }>)
  .map((track) => ({ id: track.id, name: track.name, muted: !!track.muted, clips: track.clips.map((clip) => ({ id: clip.id, mediaId: clip.mediaId, start: clip.startTime, duration: clip.duration, inPoint: clip.inPoint })) })));
const end = (tracks: Awaited<ReturnType<typeof clips>>) => Math.max(0, ...tracks.flatMap((track) => track.clips.map((clip) => clip.start + clip.duration)));

test("search, remove silence, insert, swap and tracks, each one undo step", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  // Words with a long pause in the middle and dead air at both ends, in source seconds of the clip on the timeline.
  await page.evaluate(async () => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items[0];
    const said: Array<[string, number]> = [["Caravan", 1.0], ["helps", 1.4], ["founders.", 1.8], ["Then", 4.6], ["ship", 5.0], ["it.", 5.4]];
    const words = said.map(([text, start]) => ({ text, start, end: start + 0.35 }));
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words } } } });
  });
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    const mcp = companion.mcp("edit-tools");
    const start = await clips(page);
    const main = start[0].clips[0];

    // Search: where "helps founders" is said, with the sentence.
    const found = await mcp.call("search_media", { query: "helps FOUNDERS" });
    expect(found).toMatch(new RegExp(`Said 1 time:\\n- ${main.mediaId} \\S+, 1\\.4s–2\\.15s: “Caravan helps founders\\.”`));
    expect(await mcp.call("search_media", { query: "banana" })).toMatch(/is not said in any transcribed file/);

    // Remove silences: the 2.45 s pause and the ends, one undo.
    const removed = await mcp.call("remove_silence", { maxPause: 0.4, edges: 0.15 });
    expect(removed).toMatch(/^Done/);
    expect(removed).toMatch(/1 pause shortened to 0\.4 s, dead air cut at both ends/);
    const tight = await clips(page);
    expect(end(tight)).toBeLessThan(end(start) - 2.5);
    await mcp.call("undo");
    expect(end(await clips(page))).toBeCloseTo(end(start), 2);

    // Insert 1 s of the file at 2 s: the clip is split there and the rest moves 1 s later.
    const inserted = await mcp.call("insert_clips", { mediaId: main.mediaId, at: 2, sourceIn: 0, sourceOut: 1 });
    expect(inserted).toMatch(/^Done\. Inserted .* at 2s–3s; \d+ clips? after it moved 1s later/);
    const afterInsert = await clips(page);
    expect(end(afterInsert)).toBeCloseTo(end(start) + 1, 2);
    expect(afterInsert[0].clips.map((clip) => clip.start)).toEqual(expect.arrayContaining([0, 2, 3]));
    await mcp.call("undo");
    expect(await clips(page)).toEqual(start);

    // Swap: the same place and length, footage from 0.5 s of the file (the clip trimmed to 3 s first).
    expect(await mcp.call("edit_trim", { clipId: main.id, inPoint: 0, outPoint: 3 })).toMatch(/^Done/);
    const swapped = await mcp.call("swap_clip_media", { clipId: main.id, mediaId: main.mediaId, sourceIn: 0.5 });
    expect(swapped).toMatch(/^Done\. Clip \S+ is now clip \S+/);
    const afterSwap = (await clips(page))[0].clips[0];
    expect(afterSwap.start).toBeCloseTo(main.start, 3);
    expect(afterSwap.duration).toBeCloseTo(3, 2);
    expect(afterSwap.inPoint).toBeCloseTo(0.5, 2);
    expect(await mcp.call("swap_clip_media", { clipId: afterSwap.id, mediaId: main.mediaId, sourceIn: 500 })).toMatch(/^Not done\. The clip needs/);
    await mcp.call("undo");

    // Tracks: add, rename, mute, move, remove.
    const added = await mcp.call("manage_tracks", { action: "add", type: "audio", name: "VO" });
    expect(added).toMatch(/^Done\. Added track (\S+)\./);
    const vo = /Added track (\S+)\./.exec(added)![1];
    expect(await mcp.call("manage_tracks", { action: "rename", trackId: vo, name: "Voice-over" })).toMatch(/“Voice-over”/);
    expect(await mcp.call("manage_tracks", { action: "mute", trackId: vo })).toMatch(/“Voice-over” \(audio, muted/);
    expect((await clips(page)).find((track) => track.id === vo)).toMatchObject({ name: "Voice-over", muted: true });
    expect(await mcp.call("manage_tracks", { action: "move", trackId: vo, position: 0 })).toMatch(new RegExp(`0\\. ${vo}`));
    expect(await mcp.call("manage_tracks", { action: "remove", trackId: vo })).toMatch(/^Done/);
    expect((await clips(page)).some((track) => track.id === vo)).toBe(false);
    expect(await mcp.call("manage_tracks", { action: "rename", trackId: "nope", name: "x" })).toMatch(/^Not done\. Pass trackId, one of/);

    // Transition: split the clip at 2 s, a crossfade at the join, then a hard cut again.
    const first = (await clips(page))[0].clips[0];
    expect(await mcp.call("edit_split", { clipId: first.id, time: 2 })).toMatch(/^Done/);
    const halves = (await clips(page))[0].clips.sort((a, b) => a.start - b.start);
    expect(await mcp.call("edit_transition", { clipAId: halves[0].id, duration: 0.4 })).toMatch(new RegExp(`^Done\\. A crossfade of 0\\.4s at 2s, between clips ${halves[0].id} and ${halves[1].id}`));
    const transitions = () => page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.timeline.tracks[0].transitions ?? []).length as number);
    expect(await transitions()).toBe(1);
    expect(await mcp.call("edit_transition", { clipAId: halves[0].id, remove: true })).toMatch(/hard cut/);
    expect(await transitions()).toBe(0);

    // Markers: add two, list, remove one.
    expect(await mcp.call("edit_markers", { action: "add", time: 1.5, label: "music drop" })).toMatch(/^Done\. Marker \S+ at 1\.5s: music drop/);
    const second = await mcp.call("edit_markers", { action: "add", time: 3, label: "check face" });
    const markerId = /Marker (\S+) at 3s/.exec(second)![1];
    expect(await mcp.call("edit_markers", { action: "list" })).toMatch(/at 1\.5s: music drop\n- \S+ at 3s: check face/);
    expect(await mcp.call("edit_markers", { action: "remove", markerId })).toMatch(/^Done/);
    expect(await mcp.call("edit_markers", { action: "list" })).not.toMatch(/check face/);

    // Ducking: the file's sound on Music dips under speech, then stops.
    const music = await mcp.call("edit_add_clip", { mediaId: main.mediaId, trackId: "Music", startTime: 0 });
    expect(music).toMatch(/^Done/);
    const musicClip = (await clips(page)).find((track) => track.name === "Music")!.clips[0];
    expect(await mcp.call("edit_ducking", { clipId: musicClip.id, amountDb: 10 })).toMatch(/^Done\. Clip \S+ dips 10 dB while someone speaks/);
    const duck = () => page.evaluate((id) => ((window as unknown as Hook).__openreelE2E.project.getState().project.timeline.tracks as Array<{ clips: Array<{ id: string; metadata?: { liveDucking?: { enabled: boolean; amountDb: number } } }> }>).flatMap((track) => track.clips).find((clip) => clip.id === id)?.metadata?.liveDucking ?? null, musicClip.id);
    expect(await duck()).toMatchObject({ enabled: true, amountDb: 10 });
    expect(await mcp.call("edit_ducking", { clipId: musicClip.id, off: true })).toMatch(/no longer ducks/);
    expect(await duck()).toBeNull();
  } finally {
    await companion.close();
  }
});
