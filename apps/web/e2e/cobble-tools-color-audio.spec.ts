import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG } from "./env";
import { importInput, openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Colour, looking, sound and export tools (prompt 10 follow-up): the agent's hands reach as far as the Color and Audio
 * tabs. Synthetic media only, made with ffmpeg: a click track at 120 BPM, and tones at known levels.
 */
const dir = mkdtempSync(join(tmpdir(), "cobble-color-audio-"));
const CLICKS = join(dir, "clicks-120bpm.wav");
const TONE_A = join(dir, "tone-quiet.wav");
const TONE_B = join(dir, "tone-loud.wav");
const TONE_C = join(dir, "tone-faint.wav");

test.beforeAll(() => {
  const ff = (...args: string[]) => execFileSync(E2E_FFMPEG, ["-v", "error", "-y", ...args]);
  // A 2 kHz click for 30 ms every half second: 120 BPM, on the half seconds.
  ff("-f", "lavfi", "-i", "aevalsrc='0.9*sin(2*PI*2000*t)*lt(mod(t,0.5),0.03)':s=44100:d=12", CLICKS);
  // Stereo sines (ffmpeg's sine source peaks at -18 dBFS) raised by -1, +11 and -19 dB: peaks of -19, -7 and -37 dBFS, about -22.8, -10.8 and -40.8 LUFS.
  for (const [file, level] of [[TONE_A, -1], [TONE_B, 11], [TONE_C, -19]] as const) {
    ff("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6", "-af", `volume=${level}dB,aformat=channel_layouts=stereo`, file);
  }
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Hook { project: { getState(): Record<string, any> } }
declare function E(): Hook;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { E: () => unknown }).E = () => (window as unknown as { __openreelE2E: unknown }).__openreelE2E;
  });
});

const state = (page: Page) => page.evaluate(() => {
  const project = E().project.getState().project;
  return {
    media: (project.mediaLibrary.items as Array<{ id: string; name: string; type: string }>).map((item) => ({ id: item.id, name: item.name, type: item.type })),
    clips: (project.timeline.tracks as Array<{ id: string; name: string; clips: Array<Record<string, any>> }>).flatMap((track) => track.clips.map((clip) => ({
      id: clip.id, track: track.name, mediaId: clip.mediaId, start: clip.startTime, duration: clip.duration, volume: clip.volume, speed: clip.speed ?? 1,
      grading: clip.colorGrading ?? null, audioEffects: (clip.audioEffects ?? []).map((effect: any) => ({ type: effect.type, params: effect.params })),
    }))),
  };
});

test("grade, copy, measure, look, listen, match, clean, export: each is one undo step and says what it did", async ({ page }) => {
  test.setTimeout(600_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    // Every call a person's one request makes is one undo step. Each call here is its own request: its own client.
    let requests = 0;
    const call = (name: string, args: Record<string, unknown> = {}) => companion.mcp(`request-${++requests}`).call(name, args, 300_000);

    await importInput(page).setInputFiles([CLICKS, TONE_A, TONE_B, TONE_C]);
    for (const name of ["clicks-120bpm.wav", "tone-quiet.wav", "tone-loud.wav", "tone-faint.wav"]) await page.getByLabel(`Select media ${name}`).waitFor({ timeout: 90_000 });
    const initial = await state(page);
    const idOf = (name: string) => initial.media.find((item) => item.name === name)!.id;
    const main = initial.clips[0];

    // ---- looking ----------------------------------------------------------------------------------------------
    const whole = await call("read_frames", { times: [1] });
    const zoomed = await call("read_frames", { times: [1], region: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } });
    expect(whole).toMatch(/\[image \d+\]/);
    expect(zoomed).toMatch(/\[image \d+\]/);
    expect(zoomed).toMatch(/the part at x 0.25, y 0.25, 0.5 wide, 0.5 tall/);
    expect(await call("read_frames", { times: [1], region: { x: 0.8, y: 0.8, width: 0.5, height: 0.5 } })).toMatch(/must lie inside the frame/);

    expect(await call("inspect_media", { mediaId: main.mediaId, times: [0.5, 2.5], region: { x: 0, y: 0, width: 0.5, height: 0.5 } })).toMatch(/at 0.5s in the file.*\[image \d+\]/s);
    expect(await call("inspect_media", { mediaId: idOf("clicks-120bpm.wav"), times: [1] })).toMatch(/audio file: it has no picture/);

    // ---- inspect_color: numbers that move with the grade ------------------------------------------------------
    const before = await call("inspect_color", { time: 1 });
    expect(before).toMatch(/Luma: mean [\d.]+%, black level/);
    expect(before).toMatch(/Mean RGB: [\d.]+, [\d.]+, [\d.]+/);
    const channels = (text: string) => (text.match(/Mean RGB: ([\d.]+), ([\d.]+), ([\d.]+)/) ?? []).slice(1).map(Number);
    const [r0, , b0] = channels(before);
    const byClip = await call("inspect_color", { clipId: main.id, clipTime: 1 });
    expect(byClip).toMatch(/Picture at /);
    expect(await call("inspect_color", { clipId: main.id, clipTime: 9999 })).toMatch(/^Not done\. clipTime must be from 0 to/);

    // ---- apply_color: the units asked for, read back; one undo step -------------------------------------------
    const none = await call("apply_color", { clipIds: [main.id] });
    expect(none).toMatch(/^Not done\. Pass at least one grade field/);
    const graded = await call("apply_color", { clipIds: [main.id], temperature: 3000, tint: 4, exposure: 0.1, contrast: 1.1, highlights: -0.4, shadows: -0.1, whites: -0.2, blacks: -0.1, saturation: 0.85, hueSaturation: [{ hue: 210, satScale: 0.65 }], shadowsTint: { hue: 210, amount: 0.3 } });
    expect(graded).toMatch(/^Done\. Graded 1 clip/);
    let clip = (await state(page)).clips[0];
    expect(clip.grading).toMatchObject({ temperature: 50, tint: 4, pipelineVersion: 2 });
    expect(clip.grading.tone).toMatchObject({ exposure: 0.05, highlights: -0.4, shadows: -0.1, whites: -0.2, blacks: -0.1 });
    expect(clip.grading.tone.contrast).toBeCloseTo(0.0916, 3);
    expect(clip.grading.hueCurves.lumaVsSat[0].y).toBeCloseTo(0.425, 3);
    expect(clip.grading.hueCurves.hueVsSat.length).toBeGreaterThan(2);
    expect(clip.grading.colorWheels.shadows.b).toBeGreaterThan(0);
    // The warm shift is in the picture: red up against blue.
    const [r1, , b1] = channels(await call("inspect_color", { time: 1 }));
    expect(r1 - b1).toBeGreaterThan(r0 - b0 + 5);
    // A second call keeps what it leaves out.
    expect(await call("apply_color", { clipIds: [main.id], blacks: 0.1 })).toMatch(/^Done/);
    clip = (await state(page)).clips[0];
    expect(clip.grading).toMatchObject({ temperature: 50 });
    expect(clip.grading.tone).toMatchObject({ blacks: 0.1, highlights: -0.4 });
    expect(await call("undo")).toMatch(/^Done/);
    expect((await state(page)).clips[0].grading.tone.blacks).toBe(-0.1);
    expect(await call("undo")).toMatch(/^Done/);
    expect((await state(page)).clips[0].grading).toBeNull();
    expect(await call("apply_color", { clipIds: ["nope"], tint: 1 })).toMatch(/^Not done\. These ids are not clips/);
    expect(await call("apply_color", { clipIds: [main.id], hueSaturation: [{ hue: 400, satScale: 1 }] }).catch((error) => String(error))).toMatch(/Not done|error|too big|<=360/i);

    // ---- copy_clip_settings: one undo step --------------------------------------------------------------------
    expect(await call("edit_add_clip", { mediaId: main.mediaId, trackId: "B-roll", startTime: 0 })).toMatch(/^Done/);
    const second = (await state(page)).clips.find((item) => item.id !== main.id)!;
    expect(await call("apply_color", { clipIds: [main.id], exposure: 0.4, saturation: 1.2 })).toMatch(/^Done/);
    expect(await call("edit_volume", { clipId: main.id, volume: 0.5 })).toMatch(/^Done/);
    const copied = await call("copy_clip_settings", { fromClipId: main.id, toClipIds: [second.id], what: ["color", "volume"] });
    expect(copied).toMatch(/^Done\. Copied color, volume/);
    let after = (await state(page)).clips.find((item) => item.id === second.id)!;
    expect(after.grading.tone.exposure).toBe(0.2);
    expect(after.volume).toBe(0.5);
    expect(await call("undo")).toMatch(/^Done/);
    after = (await state(page)).clips.find((item) => item.id === second.id)!;
    expect(after.grading).toBeNull();
    expect(after.volume).toBe(1);
    expect(await call("copy_clip_settings", { fromClipId: main.id, toClipIds: [main.id], what: ["color"] })).toMatch(/^Not done/);

    // ---- detect_beats on a click track at 120 BPM -------------------------------------------------------------
    const beats = await call("detect_beats", { mediaId: idOf("clicks-120bpm.wav") });
    const tempo = Number(beats.match(/tempo about (\d+) BPM/)?.[1]);
    if (Number.isNaN(tempo)) console.log("detect_beats said:", beats.slice(0, 600));
    expect(Math.abs(tempo - 120)).toBeLessThanOrEqual(3);
    const strong = JSON.parse(beats.match(/Strongest hits \(strength 0\.7 or more\): (\[.*?\])\./)![1]) as number[];
    expect(strong.length).toBeGreaterThan(10);
    for (const time of strong) expect(Math.abs(time / 0.5 - Math.round(time / 0.5))).toBeLessThan(0.2);
    const window = await call("detect_beats", { mediaId: idOf("clicks-120bpm.wav"), start: 4, end: 8 });
    const inWindow = JSON.parse(window.match(/Strongest hits \(strength 0\.7 or more\): (\[.*?\])\./)![1]) as number[];
    expect(Math.min(...inWindow)).toBeGreaterThanOrEqual(4);
    expect(Math.max(...inWindow)).toBeLessThanOrEqual(8);
    expect(await call("detect_beats", { mediaId: main.mediaId })).toMatch(/Strongest hits|has no sound/);

    // ---- detect_scenes on the three-scenes footage ------------------------------------------------------------
    const scenes = await call("detect_scenes", { mediaId: main.mediaId });
    expect(scenes).toMatch(/(\d+) hard cuts?/);
    expect(Number(scenes.match(/(\d+) hard cuts?/)![1])).toBeGreaterThanOrEqual(2);
    expect(await call("detect_scenes", { mediaId: idOf("clicks-120bpm.wav") })).toMatch(/^Not done/);

    // ---- denoise_audio: the editor's own effect, added then changed, one undo each ----------------------------
    expect(await call("denoise_audio", { clipId: main.id, amount: 0.3 })).toMatch(/^Done\. Added noise reduction/);
    let effects = (await state(page)).clips.find((item) => item.id === main.id)!.audioEffects.filter((effect) => effect.type === "noiseReduction");
    expect(effects).toHaveLength(1);
    expect(effects[0].params.reduction).toBe(0.3);
    expect(await call("denoise_audio", { clipId: main.id, amount: 0.6 })).toMatch(/^Done\. Changed noise reduction/);
    effects = (await state(page)).clips.find((item) => item.id === main.id)!.audioEffects.filter((effect) => effect.type === "noiseReduction");
    expect(effects).toHaveLength(1);
    expect(effects[0].params.reduction).toBe(0.6);
    expect(await call("undo")).toMatch(/^Done/);
    expect((await state(page)).clips.find((item) => item.id === main.id)!.audioEffects.find((effect) => effect.type === "noiseReduction")!.params.reduction).toBe(0.3);
    expect(await call("undo")).toMatch(/^Done/);
    expect((await state(page)).clips.find((item) => item.id === main.id)!.audioEffects.some((effect) => effect.type === "noiseReduction")).toBe(false);
    expect(await call("denoise_audio", { clipId: main.id, amount: 1.5 })).toMatch(/Not done|Too big/);

    // ---- apply_audio_effect -----------------------------------------------------------------------------------
    expect(await call("apply_audio_effect", { clipId: main.id, effect: "eq", preset: "voice-clarity" })).toMatch(/^Done\. Added eq/);
    expect((await state(page)).clips.find((item) => item.id === main.id)!.audioEffects.find((effect) => effect.type === "eq")!.params.bands).toHaveLength(4);
    expect(await call("apply_audio_effect", { clipId: main.id, effect: "compressor", preset: "voice", params: { ratio: 4 } })).toMatch(/^Done/);
    expect(await call("apply_audio_effect", { clipId: main.id, effect: "limiter", preset: "streaming" })).toMatch(/^Done/);
    const kinds = (await state(page)).clips.find((item) => item.id === main.id)!.audioEffects.map((effect) => effect.type);
    expect(kinds).toEqual(expect.arrayContaining(["eq", "compressor", "brickwallLimiter"]));
    expect(await call("apply_audio_effect", { clipId: main.id, effect: "eq" })).toMatch(/^Not done\. eq needs a preset/);
    expect(await call("apply_audio_effect", { clipId: main.id, effect: "compressor", params: { ratio: 99 } })).toMatch(/^Not done\. ratio must be from 1 to 20/);
    for (let i = 0; i < 3; i += 1) expect(await call("undo")).toMatch(/^Done/);

    // ---- match_loudness: raise the quiet one past volume 1, lower the loud one; faint one hits the +12 dB limit --
    expect(await call("edit_add_clip", { mediaId: idOf("tone-quiet.wav"), trackId: "Music", startTime: 20 })).toMatch(/^Done/);
    expect(await call("edit_add_clip", { mediaId: idOf("tone-loud.wav"), trackId: "Music", startTime: 30 })).toMatch(/^Done/);
    expect(await call("edit_add_clip", { mediaId: idOf("tone-faint.wav"), trackId: "Music", startTime: 40 })).toMatch(/^Done/);
    const tones = (await state(page)).clips.filter((item) => item.track === "Music");
    const clipOf = (mediaId: string) => tones.find((item) => item.mediaId === mediaId)!;
    const quiet = clipOf(idOf("tone-quiet.wav"));
    const loud = clipOf(idOf("tone-loud.wav"));
    const faint = clipOf(idOf("tone-faint.wav"));
    const matched = await call("match_loudness", { clipIds: [quiet.id, loud.id, faint.id], targetLufs: -16 });
    expect(matched).toMatch(/^Done/);
    expect(matched).toMatch(/held at the \+12 dB volume limit/);
    const levels = (await state(page)).clips.filter((item) => item.track === "Music");
    const volume = (id: string) => levels.find((item) => item.id === id)!.volume;
    expect(volume(quiet.id)).toBeGreaterThan(1.9);
    expect(volume(quiet.id)).toBeLessThan(2.5);
    expect(volume(loud.id)).toBeGreaterThan(0.45);
    expect(volume(loud.id)).toBeLessThan(0.65);
    expect(volume(faint.id)).toBe(4);
    // The two that reached the target are within a unit of it when measured again, and say so.
    for (const id of [quiet.id, loud.id]) {
      const line = matched.split("\n").find((entry) => entry.startsWith(`${id}:`) && entry.includes("->"))!;
      const finalLufs = Number(line.match(/-> (-?[\d.]+) LUFS/)![1]);
      expect(Math.abs(finalLufs - -16)).toBeLessThan(1);
    }
    expect(await call("undo")).toMatch(/^Done/);
    const restored = (await state(page)).clips.filter((item) => item.track === "Music");
    expect(restored.map((item) => item.volume)).toEqual([1, 1, 1]);

    // ---- export_project: a dry run changes nothing; a real one writes a file with the settings --------------
    const dry = await call("export_project", { width: 640, height: 360, fps: 15, videoBitrateMbps: 1, audioBitrateKbps: 128, loudnessLufs: -14, peakDb: -1, dryRun: true });
    expect(dry).toMatch(/^Done \(dry run\)\. It would export MP4 \(H\.264 video, AAC sound\), 640x360 at 15 fps, video 1 Mbps \(variable\), sound 128 kbps AAC, normalised to -14 LUFS integrated, true peaks held under -1 dBTP/);
    expect(dry).toMatch(/Nothing was exported/);
    expect(await call("export_project", { width: 640, dryRun: true })).toMatch(/^Not done\. Pass width and height together/);
    expect(await call("export_project", { peakDb: -1, dryRun: true })).toMatch(/^Not done\. peakDb limits peaks/);
    const downloading = page.waitForEvent("download", { timeout: 240_000 });
    const exported = await call("export_project", { width: 640, height: 360, fps: 15, videoBitrateMbps: 1, audioBitrateKbps: 128, loudnessLufs: -14, peakDb: -1 });
    expect(exported).toMatch(/^Done\. Saved .*-export\.mp4 .* as a download: MP4 .*640x360 at 15 fps/);
    expect(exported).toMatch(/Loudness: -?[\d.]+ LUFS before, gain/);
    expect((await downloading).suggestedFilename()).toMatch(/-export\.mp4$/);
    expect(await call("read_export_frames", { times: [0.5] })).toMatch(/640×360/);
  } finally {
    await companion.close();
  }
});
