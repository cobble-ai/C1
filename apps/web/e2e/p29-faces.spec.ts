import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { headAt, movingSpeaker, type Path } from "./p29-shoot";
import { buildCut, makeShoot, openShoot } from "./plan-shoot";

/**
 * Prompt 29: faces are found in the footage itself, on this computer, and graphics and captions keep off them. The
 * speaker is drawn (eval/sample-scenes.js) and moves about in the frame, and where the head really is comes from the
 * drawing, not from the detector.
 *   1. a title nobody placed is clear of the head for its whole time, though its own place is not
 *   2. a title placed on the head says so, with the nearest place that is clear
 *   3. the captions of a new cut are all at one height, off the head; a height set by hand stays through a rebuild
 */
type Box = { x: number; y: number; w: number; h: number };
const SECONDS = 6;
/** The head sinks from the middle of the picture to where a title's own place is, the lower third. */
const SINKS: Path = { from: 0.27, to: 0.5, start: 0.5, end: 4 };

const tool = (page: Page, name: string, args: object) => page.evaluate(async ([tool, input]) => {
  const { handleTool } = await import("/src/agent-bridge/session.ts" as string);
  const { text, isError } = await handleTool(tool, input);
  return { text: text as string, isError: Boolean(isError) };
}, [name, args] as const);
/** What each made clip draws, 0 to 1 of the frame. */
const drawn = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const { drawnBox, readMade } = await import("/src/agent-bridge/made-clips.ts" as string);
  const { project } = useProjectStore.getState();
  const { width, height } = project.settings;
  return Promise.all(project.codeOverlays.map(async (item: { start: number; duration: number; params: Record<string, unknown> }) => {
    const box = drawnBox(await readMade(item, project));
    return { start: item.start, end: item.start + item.duration, params: item.params, box: { x: box.x / width, y: box.y / height, w: box.w / width, h: box.h / height } };
  })) as Promise<Array<{ start: number; end: number; params: Record<string, unknown>; box: Box }>>;
});
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** The largest share of the head that is covered at any tenth of a second. */
function worst(path: Path, item: { start: number; end: number; box: Box }): number {
  let most = 0;
  for (let t = item.start; t < item.end; t += 0.1) { const head = headAt(path, t); most = Math.max(most, shared(head, item.box) / (head.w * head.h)); }
  return most;
}
/** Of the pixels a graphic changes in the finished picture, how many are on the head and how many are not. */
const changed = (page: Page, at: number, head: Box) => page.evaluate(async ([time, box]) => {
  const { captureFrames } = await import("/src/agent-bridge/session.ts" as string);
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const read = async () => { const { frames, error } = await captureFrames([time], undefined, 360, true); if (error || !frames[0]) throw new Error(error ?? "no frame"); const { canvas } = frames[0]; return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height) as ImageData; };
  const set = (overlays: unknown[]) => useProjectStore.getState().executeAction({ type: "codeOverlay/setAll", id: crypto.randomUUID(), timestamp: Date.now(), params: { overlays } });
  const { codeOverlays } = useProjectStore.getState().project;
  const withIt = await read();
  await set([]);
  const without = await read();
  await set(codeOverlays);
  let on = 0, off = 0;
  for (let y = 0; y < withIt.height; y += 1) for (let x = 0; x < withIt.width; x += 1) {
    const i = (y * withIt.width + x) * 4;
    if ([0, 1, 2].reduce((sum, c) => sum + Math.abs(withIt.data[i + c] - without.data[i + c]), 0) < 60) continue;
    const [u, v] = [(x + 0.5) / withIt.width, (y + 0.5) / withIt.height];
    if (u > box.x && u < box.x + box.w && v > box.y && v < box.y + box.h) on += 1; else off += 1;
  }
  return { on, off };
}, [at, head] as const);

function outside(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (request) => { if (/^https?:/.test(request.url()) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(request.url())) asked.push(request.url()); });
  return asked;
}

test("1 and 2. a title keeps off a head that moves, and says so when it was put on it", async ({ page }) => {
  test.setTimeout(240_000);
  const asked = outside(page);
  await openEditor(page, movingSpeaker("speaker", SECONDS, SINKS));

  const title = { template: "title-card", settings: { text: "Day 1" }, start: 0.2, duration: 5 };
  const made = await tool(page, "make_clip", title);
  expect(made.isError, made.text).toBe(false);
  expect(made.text).toContain("(measured)");
  expect(made.text).not.toContain("guess");
  const [clip] = await drawn(page);
  expect(clip.end - clip.start).toBeCloseTo(5, 1);
  expect(worst(SINKS, clip), JSON.stringify(clip)).toBe(0);
  // And in the finished picture: the title is drawn, and never on the head.
  for (const at of [1, 2, 3, 4, 4.8]) {
    const { on, off } = await changed(page, at, headAt(SINKS, at));
    expect(off, `the title is drawn at ${at} s`).toBeGreaterThan(200);
    expect(on, `pixels of the title on the head at ${at} s`).toBe(0);
  }

  // The same title in the template's own place, where the head is only at the end of its time.
  const id = await page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); return useProjectStore.getState().project.codeOverlays[0].id as string; });
  const moved = await tool(page, "edit_made_clip", { id, place: "lower third" });
  expect(moved.isError, moved.text).toBe(false);
  const [there] = await drawn(page);
  expect(worst(SINKS, there), "this place really is on the head").toBeGreaterThan(0.05);
  expect(worst(SINKS, { ...there, end: 1 }), "and is clear at the start").toBe(0);
  expect(moved.text).toMatch(/nearest clear place is/i);
  // The place it names is one it takes, and it is clear.
  const named = /nearest clear place is (?:\{ x: ([\d.]+), y: ([\d.]+), w: ([\d.]+), h: ([\d.]+) \}|“([^”]+)”)/.exec(moved.text)!;
  const place = named[5] ?? { x: Number(named[1]), y: Number(named[2]), w: Number(named[3]), h: Number(named[4]) };
  const again = await tool(page, "edit_made_clip", { id, place });
  expect(again.isError, again.text).toBe(false);
  expect(again.text).not.toMatch(/nearest clear place/i);
  expect(worst(SINKS, (await drawn(page))[0])).toBe(0);
  expect(asked, "nothing is asked of another site").toEqual([]);
});

/** The captions, and how much of a found face any of them covers. */
const captions = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const { captionBox } = await import("/src/services/faces/caption-clear.ts" as string);
  const { covered } = await import("/src/services/faces/face-boxes.ts" as string);
  const { facesOver } = await import("/src/services/faces/faces-over.ts" as string);
  const { project } = useProjectStore.getState();
  const cues = project.timeline.subtitles as Array<{ startTime: number; endTime: number; cueSettings?: { line?: number } }>;
  const share = async (list: typeof cues) => {
    let most = 0, faces = 0;
    for (const cue of list) for (const moment of await facesOver(project, cue.startTime, cue.endTime)) for (const face of moment.faces) { faces += 1; most = Math.max(most, covered(face, captionBox(cue, project.settings))); }
    return { most, faces };
  };
  return { lines: [...new Set(cues.map((cue) => cue.cueSettings?.line ?? null))], count: cues.length, now: await share(cues), usual: await share(cues.map(({ cueSettings: _, ...cue }) => cue)) };
});

test("3. the captions of a cut keep off a low head, at one height, until somebody places them", async ({ page }) => {
  test.setTimeout(300_000);
  const shoot = makeShoot();
  const seconds = Math.ceil(shoot.words[shoot.words.length - 1].end) + 2;
  await openShoot(page, { ...shoot, talking: movingSpeaker("talking", seconds, { from: 0.5, to: 0.56, start: 0, end: seconds }, `${shoot.dir}/talking.wav`) });
  await buildCut(page);
  const first = await captions(page);
  expect(first.count).toBeGreaterThan(3);
  expect(first.now.faces, "faces were found in the cut").toBeGreaterThan(5);
  expect(first.usual.most, "in their usual place they would be on the face").toBeGreaterThan(0.03);
  expect(first.lines, "one height for all").toHaveLength(1);
  expect(first.lines[0]).not.toBeNull();
  expect(first.now.most).toBeLessThan(0.03);

  const byHand = await tool(page, "edit_captions", { y: 0.2 });
  expect(byHand.isError, byHand.text).toBe(false);
  const set = (await captions(page)).lines;
  expect(set).toHaveLength(1);
  await buildCut(page);
  expect((await captions(page)).lines, "the person's height is kept").toEqual(set);
});
