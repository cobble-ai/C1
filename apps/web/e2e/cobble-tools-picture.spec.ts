import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_FFMPEG } from "./env";
import { importInput, openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion, type Companion, type Mcp } from "./cobble-bridge";

/**
 * The picture, text and track tools (edit_transform, set_keyframes, edit_freeze_frame, edit_duplicate_clip,
 * apply_effect, add_texts, update_text, manage_tracks, manage_masks, and edit_captions' extras): each call is one undo
 * step (undo puts the project back exactly, redo puts the change back), each reply says Done only after the project
 * was read again, and the numbers are the ones the editor draws with. Media is made here with ffmpeg.
 */
const dir = mkdtempSync(join(tmpdir(), "cobble-tools-picture-"));
const PORTRAIT = join(dir, "portrait.mp4");
test.beforeAll(() => {
  // 9:16 like a phone shoot (2160x3840 scaled down: the shape is what the maths needs).
  execFileSync(E2E_FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=540x960:rate=30:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", PORTRAIT]);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Hook { project: { getState(): Record<string, any> } }
declare function E(): Hook;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { E: () => unknown }).E = () => (window as unknown as { __openreelE2E: unknown }).__openreelE2E;
  });
});

const snap = (page: Page) => page.evaluate(() => {
  const project = E().project.getState().getFullProject();
  return JSON.stringify({ tracks: project.timeline.tracks, subtitles: project.timeline.subtitles ?? [], text: project.textClips ?? [], masks: project.masks ?? [] });
});
const project = <T,>(page: Page, read: string): Promise<T> => page.evaluate((body) => new Function("p", `return (${body})(p)`)(E().project.getState().getFullProject()) as never, read);
const clipOf = <T,>(page: Page, clipId: string, pick = "(c) => c"): Promise<T> => page.evaluate(([id, body]) => {
  const p = E().project.getState().getFullProject();
  const clip = p.timeline.tracks.flatMap((t: { clips: Array<{ id: string }> }) => t.clips).find((c: { id: string }) => c.id === id);
  return new Function("c", `return (${body})(c)`)(clip);
}, [clipId, pick] as const) as Promise<T>;

/** One call: it says Done, then the check, then undo restores the project exactly, and redo brings the change back. */
async function oneStep(page: Page, run: { companion: Companion; mcp: Mcp }, tool: string, args: Record<string, unknown>, check: (reply: string) => Promise<void>): Promise<string> {
  const { mcp, companion } = run;
  // A new request: the bridge groups one agent turn into one undo step, and a new MCP session starts a new turn.
  companion.relay.newTurn();
  const before = await snap(page);
  const reply = await mcp.call(tool, args);
  expect(reply, `${tool}: ${reply}`).toMatch(/^Done\./);
  const after = await snap(page);
  expect(after).not.toBe(before);
  await check(reply);
  expect(await mcp.call("undo")).toMatch(/Done/);
  expect(await snap(page), `${tool}: one undo puts the project back`).toBe(before);
  expect(await mcp.call("redo")).toMatch(/Done/);
  expect(await snap(page), `${tool}: redo brings it back`).toBe(after);
  return reply;
}

async function open(page: Page) {
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  await expectPaired(page);
  // A 4:3 canvas, 1440 x 1080.
  await page.evaluate(async () => { await E().project.getState().updateSettings({ width: 1440, height: 1080 }, { scaleGraphics: false }); });
  expect(await project(page, "(p) => [p.settings.width, p.settings.height]")).toEqual([1440, 1080]);
  await importInput(page).setInputFiles(PORTRAIT);
  await page.getByLabel("Select media portrait.mp4").waitFor({ timeout: 60_000 });
  const mcp = companion.mcp();
  const mediaId = await project<string>(page, `(p) => p.mediaLibrary.items.find((i) => i.name === "portrait.mp4").id`);
  const mainMedia = await project<string>(page, `(p) => p.timeline.tracks.find((t) => t.name === "Main").clips[0].mediaId`);
  const mainClip = await project<string>(page, `(p) => p.timeline.tracks.find((t) => t.name === "Main").clips[0].id`);
  expect(await mcp.call("edit_add_clip", { mediaId, trackId: "B-roll", startTime: 0 })).toMatch(/^Done/);
  const clipId = await project<string>(page, `(p) => p.timeline.tracks.find((t) => t.name === "B-roll").clips[0].id`);
  return { companion, mcp, mediaId, mainMedia, mainClip, clipId };
}

test("transform, keyframes, freeze frame, duplicate, effects and masks: each is one undo step and says Done after checking", async ({ page }) => {
  test.setTimeout(240_000);
  const run = await open(page);
  const { companion, mcp, mainMedia, mainClip, clipId } = run;
  try {
    // crop top and bottom 0.2891, fill: the 4:3 window fills the canvas exactly.
    await oneStep(page, run, "edit_transform", { clipId, crop: { left: 0, right: 0, top: 0.2891, bottom: 0.2891 }, fit: "fill" }, async (reply) => {
      const t = await clipOf<{ fitMode: string; crop: { x: number; y: number; width: number; height: number }; scale: { x: number }; position: { x: number; y: number } }>(page, clipId, "(c) => c.transform");
      expect(t.fitMode).toBe("cover");
      expect(t.crop).toEqual({ x: 0, y: 0.2891, width: 1, height: 0.4218 });
      expect(t.scale.x).toBe(1);
      expect(t.position).toEqual({ x: 0, y: 0 });
      // Drawn: the cropped part is 540 x 404.9, 4:3 to within a hair, covering 1440 x 1080.
      const aspect = 540 / (960 * t.crop.height);
      expect(Math.abs(aspect - 1440 / 1080)).toBeLessThan(0.001);
      expect(reply).toMatch(/covers the canvas/);
    });

    // The person's window rule, on the whole source: zoom 1.5 centred at (0.5, 0.4).
    await oneStep(page, run, "edit_transform", { clipId, fit: "fill", zoom: 1.5, center: { x: 0.5, y: 0.4 } }, async () => {
      const t = await clipOf<{ crop?: unknown; scale: { x: number }; position: { x: number; y: number }; fitMode: string }>(page, clipId, "(c) => c.transform");
      expect(t.crop).toBeUndefined();
      expect(t.fitMode).toBe("cover");
      expect(t.scale.x).toBeCloseTo(1.5, 4);
      // Fill fits the width: 1440 x 2560. The window's centre y = 0.4 of 2560 x 1.5 above the middle.
      expect(t.position.y).toBeCloseTo(0.1 * 2560 * 1.5, 1);
      expect(t.position.x).toBeCloseTo(0, 1);
    });

    // widthShare + position (an overlay, a share of the canvas width), then rotation and opacity.
    await oneStep(page, run, "edit_transform", { clipId, widthShare: 0.3, position: { x: 0.8, y: 0.2 }, rotation: 4, opacity: 0.8 }, async () => {
      const t = await clipOf<{ scale: { x: number }; position: { x: number; y: number }; rotation: number; opacity: number }>(page, clipId, "(c) => c.transform");
      expect(t.rotation).toBe(4);
      expect(t.opacity).toBe(0.8);
      expect(t.position.x).toBeCloseTo(0.3 * 1440, 0);
      expect(t.position.y).toBeCloseTo(-0.3 * 1080, 0);
    });
    expect(await mcp.call("edit_transform", { clipId, zoom: 1.2, widthShare: 0.3 })).toMatch(/^Not done\./);
    expect(await mcp.call("edit_transform", { clipId: "nope", opacity: 1 })).toMatch(/^Not done\. There is no clip nope/);

    // Back to a full-canvas fill for the keyframes.
    expect(await mcp.call("edit_transform", { clipId, fit: "fill", zoom: 1, center: { x: 0.5, y: 0.5 }, rotation: 0, opacity: 1 })).toMatch(/^Done/);
    await oneStep(page, run, "set_keyframes", { clipId, property: "zoom", points: [{ time: 0, value: 1 }, { time: 2, value: 1.5 }] }, async () => {
      const keys = await clipOf<Array<{ property: string; time: number; value: number }>>(page, clipId, "(c) => c.keyframes");
      expect(keys.filter((k) => k.property === "scale.x").map((k) => [k.time, k.value])).toEqual([[0, 1], [2, 1.5]]);
    });
    await oneStep(page, run, "set_keyframes", { clipId, property: "opacity", points: [{ time: 0, value: 0 }, { time: 1, value: 1 }], easing: "ease" }, async () => {
      const keys = await clipOf<Array<{ property: string; value: number; easing: string }>>(page, clipId, "(c) => c.keyframes");
      expect(keys.filter((k) => k.property === "opacity").map((k) => k.value)).toEqual([0, 1]);
      expect(keys.find((k) => k.property === "opacity")!.easing).toBe("ease-in-out");
    });
    expect(await mcp.call("set_keyframes", { clipId, property: "opacity", points: [{ time: 99, value: 1 }] })).toMatch(/^Not done\. .*past the end/);
    // Volume, on the Main clip, in dB.
    await oneStep(page, run, "set_keyframes", { clipId: mainClip, property: "volume", points: [{ time: 0, value: 0 }, { time: 1, value: -12 }] }, async () => {
      const lane = await clipOf<Array<{ time: number; value: number }>>(page, mainClip, "(c) => c.automation.volume");
      expect(lane.map((p) => p.time)).toEqual([0, 1]);
      expect(lane[1].value).toBeCloseTo(0.25119, 4);
    });

    // A frame held for 30 frames, on B-roll, at 6 s.
    const frozen = await oneStep(page, run, "edit_freeze_frame", { mediaId: mainMedia, sourceTime: 1, frames: 30, trackId: "B-roll", startTime: 6 }, async () => {
      const held = await project<Array<{ start: number; duration: number; inPoint: number; freeze: number }>>(page, `(p) => p.timeline.tracks.find((t) => t.name === "B-roll").clips.filter((c) => c.startTime === 6).map((c) => ({ start: c.startTime, duration: c.duration, inPoint: c.inPoint, freeze: (c.freezeFrames ?? []).length }))`);
      expect(held).toHaveLength(1);
      expect(held[0].duration).toBeCloseTo(1, 4);
      expect(held[0].inPoint).toBe(1);
      expect(held[0].freeze).toBe(1);
    });
    expect(frozen).toMatch(/30 frames at 30 fps/);
    expect(await mcp.call("edit_freeze_frame", { mediaId: mainMedia, sourceTime: 900, frames: 30, trackId: "B-roll", startTime: 6 })).toMatch(/^Not done\. .*no frame at/);

    // A copy on a new track just above, with the same look and masks.
    expect(await mcp.call("manage_masks", { action: "add", clipId, shape: "ellipse", ellipse: { cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.2 }, feather: 10 })).toMatch(/^Done/);
    const tracksBefore = await project<number>(page, "(p) => p.timeline.tracks.length");
    await oneStep(page, run, "edit_duplicate_clip", { clipId, startTime: 1 }, async (reply) => {
      expect(await project<number>(page, "(p) => p.timeline.tracks.length")).toBe(tracksBefore + 1);
      const info = await project<{ copyTrack: number; origTrack: number; same: boolean; masks: number }>(page, `(p) => {
        const idx = (id) => p.timeline.tracks.findIndex((t) => t.clips.some((c) => c.id === id));
        const orig = p.timeline.tracks.flatMap((t) => t.clips).find((c) => c.id === "${clipId}");
        const copy = p.timeline.tracks.flatMap((t) => t.clips).find((c) => c.id !== orig.id && c.mediaId === orig.mediaId && c.startTime === 1);
        return { copyTrack: idx(copy.id), origTrack: idx(orig.id), same: JSON.stringify(copy.transform) === JSON.stringify(orig.transform), masks: (p.masks ?? []).filter((m) => m.clipId === copy.id).length };
      }`);
      expect(info.same).toBe(true);
      expect(info.masks).toBe(1);
      expect(info.copyTrack).toBeLessThan(info.origTrack);
      expect(reply).toMatch(/1 mask/);
    });

    // Effects: blur with a radius at the canvas size (the footage is 540 wide, drawn at 1440: scaled), drop shadow.
    await oneStep(page, run, "apply_effect", { clipId, effect: "blur", params: { radius: 20 } }, async (reply) => {
      const effects = await clipOf<Array<{ type: string; params: { radius: number } }>>(page, clipId, "(c) => c.effects");
      const blur = effects.find((e) => e.type === "blur")!;
      expect(blur.params.radius).toBeGreaterThan(0);
      expect(blur.params.radius).toBeLessThan(20);
      expect(reply).toMatch(/canvas size/);
    });
    await oneStep(page, run, "apply_effect", { clipId, effect: "drop-shadow", params: { blur: 16, opacity: 0.6, offsetX: 0, offsetY: 8, color: "#000000" } }, async () => {
      const effects = await clipOf<Array<{ type: string; enabled: boolean; params: Record<string, number | string> }>>(page, clipId, "(c) => c.effects");
      const shadow = effects.find((e) => e.type === "shadow")!;
      expect(shadow.enabled).toBe(true);
      expect(shadow.params.opacity).toBe(0.6);
      expect(shadow.params.color).toBe("#000000");
    });
    await oneStep(page, run, "apply_effect", { clipId, effect: "blur", remove: true }, async () => {
      expect((await clipOf<Array<{ type: string }>>(page, clipId, "(c) => c.effects")).some((e) => e.type === "blur")).toBe(false);
    });
    expect(await mcp.call("apply_effect", { clipId, effect: "wobble" })).toMatch(/^Not done\. The editor has no effect called wobble\. It offers: .*drop-shadow/);

    // Masks: update and remove.
    const maskId = await project<string>(page, `(p) => p.masks.find((m) => m.clipId === "${clipId}").id`);
    await oneStep(page, run, "manage_masks", { action: "update", clipId, maskId, feather: 40, inverted: true, appliesTo: "effects" }, async () => {
      const mask = await project<{ feathering: number; inverted: boolean; appliesTo: string }>(page, `(p) => p.masks.find((m) => m.id === "${maskId}")`);
      expect(mask).toMatchObject({ feathering: 40, inverted: true, appliesTo: "effects" });
    });
    expect(await mcp.call("manage_masks", { action: "list", clipId })).toMatch(/has 1 mask/);
    await oneStep(page, run, "manage_masks", { action: "remove", clipId, maskId }, async () => {
      expect(await project<number>(page, `(p) => (p.masks ?? []).filter((m) => m.clipId === "${clipId}").length`)).toBe(0);
    });
  } finally {
    await companion.close();
  }
});

test("text on exact frames, fonts with fallbacks, tracks, and captions that step aside for text", async ({ page }) => {
  test.setTimeout(240_000);
  const run = await open(page);
  const { companion, mcp, clipId } = run;
  try {
    // Two texts: one on frames already, one that has to round. A font that is not there falls back, and the reply says so.
    const reply = await oneStep(page, run, "add_texts", {
      texts: [
        { text: "Hello there", start: 1, end: 2.5, font: "Zzyzx Not A Font", fallbackFonts: ["Inter"], bold: true, color: "#F4DE43", widthShare: 0.5, center: { x: 0.5, y: 0.2 }, shadow: { blur: 6, opacity: 0.5 }, outline: { width: 2, color: "#000000" } },
        { text: "Second", start: 1.01, end: 2.52, uppercase: true, size: 80 },
      ],
    }, async (text) => {
      const texts = await project<Array<{ text: string; startTime: number; duration: number; style: Record<string, any>; transform: { position: { x: number; y: number } }; trackId: string }>>(page, "(p) => p.textClips");
      expect(texts).toHaveLength(2);
      expect(texts[0]).toMatchObject({ text: "Hello there", startTime: 1, duration: 1.5 });
      expect(texts[0].style.fontFamily).toBe("Inter");
      expect(texts[0].style.color).toBe("#F4DE43");
      expect(texts[0].style.strokeWidth).toBe(2);
      expect(texts[0].style.shadowBlur).toBe(6);
      expect(texts[0].transform.position).toEqual({ x: 0.5, y: 0.2 });
      expect(texts[1].text).toBe("SECOND");
      expect(texts[1].startTime).toBeCloseTo(30 / 30, 6);
      expect(texts[1].duration).toBeCloseTo(46 / 30, 6);
      expect(texts[1].style.fontSize).toBe(80);
      const track = await project<{ type: string }>(page, `(p) => p.timeline.tracks.find((t) => t.id === "${texts[0].trackId}")`);
      expect(track.type).toBe("text");
      expect(text).toMatch(/Zzyzx Not A Font is not installed, so the fallback Inter was used/);
      expect(text).toMatch(/rounded to frames 30–76/);
    });
    expect(reply).toMatch(/Added 2 texts/);
    expect(await mcp.call("add_texts", { texts: [{ text: "x", start: 3, end: 2 }] })).toMatch(/^Not done\. Text 1: end must be after start/);
    expect(await mcp.call("add_texts", { texts: [{ text: "x", start: 3, end: 4, animation: "slide" }] })).toMatch(/expected "none"/);

    const first = await project<string>(page, `(p) => p.textClips.find((t) => t.text === "Hello there").id`);
    await oneStep(page, run, "update_text", { clipId: first, text: "Hi again", color: "#FFFFFF", start: 2, end: 3, center: { x: 0.5, y: 0.8 }, bold: false }, async () => {
      const now = await project<{ text: string; startTime: number; duration: number; style: Record<string, any>; transform: { position: { y: number } } }>(page, `(p) => p.textClips.find((t) => t.id === "${first}")`);
      expect(now).toMatchObject({ text: "Hi again", startTime: 2, duration: 1 });
      expect(now.style.color).toBe("#FFFFFF");
      expect(now.style.fontWeight).not.toBe("bold");
      expect(now.transform.position.y).toBe(0.8);
    });
    // A text can be copied with edit_duplicate_clip.
    await oneStep(page, run, "edit_duplicate_clip", { clipId: first, startTime: 5 }, async () => {
      expect(await project<number>(page, "(p) => p.textClips.length")).toBe(3);
    });

    // Tracks.
    const trackCount = await project<number>(page, "(p) => p.timeline.tracks.length");
    await oneStep(page, run, "manage_tracks", { action: "add", type: "text", name: "Lower thirds", position: 0 }, async () => {
      const tracks = await project<Array<{ name: string; type: string }>>(page, "(p) => p.timeline.tracks.map((t) => ({ name: t.name, type: t.type }))");
      expect(tracks).toHaveLength(trackCount + 1);
      expect(tracks[0]).toEqual({ name: "Lower thirds", type: "text" });
    });
    const id = await project<string>(page, `(p) => p.timeline.tracks.find((t) => t.name === "Lower thirds").id`);
    await oneStep(page, run, "manage_tracks", { action: "rename", trackId: id, name: "Names" }, async () => {
      expect(await project<string>(page, `(p) => p.timeline.tracks.find((t) => t.id === "${id}").name`)).toBe("Names");
    });
    await oneStep(page, run, "manage_tracks", { action: "reorder", trackId: id, position: 2 }, async () => {
      expect(await project<number>(page, `(p) => p.timeline.tracks.findIndex((t) => t.id === "${id}")`)).toBe(2);
    });
    for (const [on, off, field] of [["mute", "unmute", "muted"], ["lock", "unlock", "locked"], ["hide", "show", "hidden"]] as const) {
      await oneStep(page, run, "manage_tracks", { action: on, trackId: id }, async () => {
        expect(await project<boolean>(page, `(p) => p.timeline.tracks.find((t) => t.id === "${id}").${field}`)).toBe(true);
      });
      expect(await mcp.call("manage_tracks", { action: off, trackId: id })).toMatch(/^Done/);
      expect(await project<boolean>(page, `(p) => Boolean(p.timeline.tracks.find((t) => t.id === "${id}").${field})`)).toBe(false);
    }
    // A locked track refuses an edit and says why.
    expect(await mcp.call("manage_tracks", { action: "lock", trackId: clipId ? await project<string>(page, `(p) => p.timeline.tracks.find((t) => t.name === "B-roll").id`) : id })).toMatch(/^Done/);
    expect(await mcp.call("edit_transform", { clipId, opacity: 0.5 })).toMatch(/^Not done\. B-roll is locked/);
    expect(await mcp.call("undo")).toMatch(/Done/);
    await oneStep(page, run, "manage_tracks", { action: "remove", trackId: id }, async () => {
      expect(await project<boolean>(page, `(p) => p.timeline.tracks.some((t) => t.id === "${id}")`)).toBe(false);
    });
    expect(await mcp.call("manage_tracks", { action: "reorder", trackId: "nope", position: 1 })).toMatch(/^Not done\. There is no track nope/);

    // Captions: seeded with words, then restyled, and they step aside for the text (1 to 2.5 s, "SECOND" and the copy at 5 s).
    await page.evaluate(() => {
      const word = (text: string, startTime: number, endTime: number) => ({ text, startTime, endTime });
      const cue = (id: string, text: string, startTime: number, endTime: number) => ({ id, text, startTime, endTime, words: text.split(" ").map((w, i, all) => word(w, startTime + ((endTime - startTime) * i) / all.length, startTime + ((endTime - startTime) * (i + 1)) / all.length)) });
      return E().project.getState().executeAction({ type: "subtitle/setAll", id: "seed", timestamp: Date.now(), params: { subtitles: [cue("c1", "one two three four", 0.2, 3.2), cue("c2", "five six", 3.4, 4.4)] } });
    });
    const look = await oneStep(page, run, "edit_captions", { font: "Zzyzx Not A Font", bold: true, color: "#FFE066", shadow: { blur: 8, opacity: 0.6 }, y: 0.8 }, async () => {
      const cues = await project<Array<{ style: Record<string, any>; cueSettings: { line: number; snapToLines: boolean } }>>(page, "(p) => p.timeline.subtitles");
      for (const cue of cues) {
        expect(cue.style.color).toBe("#FFE066");
        expect(cue.style.fontWeight).toBe("bold");
        expect(cue.style.shadowBlur).toBe(8);
        expect(cue.cueSettings.line).toBeCloseTo(80, 4);
        expect(cue.cueSettings.snapToLines).toBe(false);
      }
    });
    expect(look).toMatch(/Done/);
    await oneStep(page, run, "edit_captions", { hideUnderText: true }, async () => {
      const cues = await project<Array<{ text: string; startTime: number; endTime: number; hidden?: boolean }>>(page, "(p) => p.timeline.subtitles");
      // The cue ran 0.2 to 3.2 s; the text is on screen from 1 to 3 s (the first text moved to 2 to 3): words under it are hidden.
      expect(cues.some((c) => c.hidden)).toBe(true);
      expect(cues.some((c) => !c.hidden && c.startTime < 1)).toBe(true);
      const texts = await project<Array<{ startTime: number; duration: number }>>(page, "(p) => p.textClips");
      for (const cue of cues.filter((c) => !c.hidden)) {
        const mid = (cue.startTime + cue.endTime) / 2;
        expect(texts.some((t) => mid >= t.startTime && mid < t.startTime + t.duration), `${cue.text} is shown at ${mid}`).toBe(false);
      }
    });
    expect(await mcp.call("edit_captions", { y: 2 })).toMatch(/y: Too big/);
    // And they come back.
    expect(await mcp.call("edit_captions", { hideUnderText: true })).toMatch(/^Done/);
    expect(await mcp.call("edit_captions", { hideUnderText: false })).toMatch(/^Done/);
    expect(await project<number>(page, "(p) => p.timeline.subtitles.filter((c) => c.hidden).length")).toBe(0);
  } finally {
    await companion.close();
  }
});
