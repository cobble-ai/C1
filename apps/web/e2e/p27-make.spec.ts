import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { canary } from "./audit-lib";
import { expectPaired, freePort, startCompanion, type Companion } from "./cobble-bridge";
import { buildCut, openShoot, type Shoot } from "./plan-shoot";
import { drawnShoot } from "./p27-shoot";

/**
 * Prompt 27, made clips end to end with the stand-in agent (the real connector, tools and sandbox), on a drawn shoot:
 *   1. each of the ten templates added from chat, "make it orange", undone, and the export holds them all
 *   2. the Edit panel: words, a number and where it came from, the highlight box dragged; undo
 *   3. Claude's own clip: refused without named settings, previewed first, added, edited; a number nobody gave is refused
 *   4. side by side: set, turned, zoomed in its half, undone
 *   5. Make it on the placeholder timeline fills the space in the cut, and a rebuild keeps it there
 *   6. beside your last video: both play in step, with both sets of numbers; the Compare view opens it
 *   7. a made clip that tries the network or the page gets nothing
 *   8. the review lists a made clip that covers the face, is too small, or is gone too soon
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = fileURLToPath(new URL("../../../reference/p27-shots/", import.meta.url));
const ORANGE = "#FF8A00";

let shoot: Shoot;
test.beforeAll(() => { shoot = drawnShoot(); });

const make = (args: object) => `call make_clip ${JSON.stringify(args)}`;
/** One of each, spread over the cut; `say` is what the person typed, with every figure in it. */
const TEN: Array<{ id: string; say: string; args: Record<string, unknown>; at: number; orange: "color" | "accent" }> = [
  { id: "title-card", say: "a title that says Day 1", at: 0.2, orange: "color", args: { settings: { text: "Day 1", subtitle: "Building it in public" } } },
  { id: "lower-third", say: "put my name on it: Ada, founder", at: 2.6, orange: "color", args: { settings: { name: "Ada", role: "Founder" } } },
  { id: "big-number", say: "a big number: 160 downloads", at: 5.5, orange: "accent", args: { settings: { value: 160, label: "downloads" }, numbersFrom: "You said: 160 downloads" } },
  { id: "bar-chart", say: "a chart of clips a day: Mon 3, Tue 7, Wed 5, Thu 12", at: 0.2, orange: "accent", args: { settings: { title: "Clips a day", points: ["Mon: 3", "Tue: 7", "Wed: 5", "Thu: 12"] }, numbersFrom: "You said: Mon 3, Tue 7, Wed 5, Thu 12" } },
  { id: "line-chart", say: "a chart of my followers from 200 to 1,000 over 3 months", at: 0.2, orange: "accent", args: { settings: { title: "Followers", points: ["Start: 200", "3 months: 1,000"] }, numbersFrom: "You said: from 200 to 1,000 over 3 months" } },
  { id: "building-list", say: "list what I built: a login, the timeline, export", at: 0.2, orange: "accent", args: { settings: { title: "What I built", items: ["A login", "The timeline", "Export"] } } },
  { id: "quote", say: "a text message from Sam: this saved me hours", at: 0.2, orange: "accent", args: { settings: { text: "this saved me hours", name: "Sam", look: "message" } } },
  { id: "highlight-box", say: "put a box around the timeline on the screen recording", at: 4.2, orange: "accent", args: { settings: { label: "The timeline" }, place: { x: 0.02, y: 0.63, w: 0.96, h: 0.33 }, duration: 1.8 } },
  { id: "progress", say: "a countdown", at: 0.2, orange: "accent", args: { settings: { mode: "countdown" }, duration: 3 } },
  { id: "end-card", say: "an end card that says Follow along", at: -1, orange: "color", args: { settings: { text: "Follow along", handle: "@ada" } } },
];

const OWN = `function (t, params, size, kit) { var p = kit.ease(0, 1.5); var w = kit.inner.w * p; return kit.svg(kit.rect(kit.inner.x, kit.inner.y + kit.inner.h / 2, Math.max(1, w), 40 * kit.u, { fill: kit.accent }) + kit.text(kit.inner.x, kit.inner.y + kit.inner.h / 2 - 40 * kit.u, 90 * kit.u, params.words, { anchor: 'start' }), kit.inner); }`;
const FIELDS = [{ key: "words", label: "Words", type: "text", value: "Fast" }];
const PLAYBOOK = [
  ...TEN.map((item) => ({ match: `(^|Now:\\n)${item.say.replace(/[.?]/g, "\\$&")}$`, commands: [make({ template: item.id, ...item.args, ...(item.at >= 0 ? { start: item.at } : {}) }), 'call look_at_frame {"id":"$madeId"}', "say Made."] })),
  ...(["color", "accent"] as const).map((key) => ({ match: `(^|Now:\\n)make the ${key === "color" ? "words" : "graphic"} orange$`, commands: ["call make_templates {}", `call edit_made_clip ${JSON.stringify({ id: "$madeId", settings: { [key]: ORANGE } })}`, "say Orange."] })),
  { match: "(^|Now:\\n)make something of your own$", commands: [make({ code: OWN, name: "Fast bar", start: 1, duration: 3 }), make({ code: OWN, name: "Fast bar", fields: FIELDS, start: 1, duration: 3 }), "sleep 2500", 'call make_clip {"previewId":"$madeId"}', "say Added."] },
  { match: "(^|Now:\\n)one I will add myself$", commands: [make({ code: OWN, name: "Second bar", fields: FIELDS, start: 1, duration: 3 }), "say Have a look."] },
  { match: "(^|Now:\\n)a number I never gave$", commands: [make({ template: "big-number", start: 1, settings: { value: 9000, label: "users" }, numbersFrom: "You said so" }), "say No."] },
  { match: "(^|Now:\\n)split screen: me on top, the app below$", commands: ["call read_media {}", "say Which file?"] },
  { match: "Make the graphic for ", commands: [make({ template: "big-number", lineId: "$lineId", settings: { value: 160, label: "downloads" }, numbersFrom: "Your plan says: 160 downloads" }), "say The number is in."] },
];

interface Setup { companion: Companion; runs: AgentRuns; results: string; port: number }
async function setup(page: Page): Promise<Setup> {
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  await openShoot(page, shoot, `/?bridgePort=${port}`);
  await buildCut(page);
  const work = mkdtempSync(join(tmpdir(), "cobble-p27-"));
  writeFileSync(join(work, "playbook.json"), JSON.stringify(PLAYBOOK));
  const results = join(work, "results.log");
  const companion = await startCompanion(page, port);
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: join(work, "playbook.json"), FAKE_AGENT_RESULTS_LOG: results, FAKE_AGENT_LOG: join(work, "agent.log"), FAKE_AGENT_RESULT_LAST_SAY: "1" } });
  await expectPaired(page);
  await runs.check();
  return { companion, runs, results, port };
}
const log = (file: string) => readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { tool: string; text: string; isError: boolean; images: number });
const made = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  return (useProjectStore.getState().project.codeOverlays ?? []) as Array<{ id: string; start: number; duration: number; template?: string; params: Record<string, unknown>; made: { name: string; by: string; numbersFrom?: string; lineId?: string } }>;
});
const tool = (page: Page, name: string, args: object) => page.evaluate(async ([tool, input]) => {
  const { handleTool } = await import("/src/agent-bridge/session.ts" as string);
  const { text, isError, images } = await handleTool(tool, input);
  return { text, isError: Boolean(isError), images: images?.length ?? 0 };
}, [name, args] as const);
const undo = (page: Page) => page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); await useProjectStore.getState().undo(); });
const clear = (page: Page) => page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); await useProjectStore.getState().executeAction({ type: "codeOverlay/setAll", id: crypto.randomUUID(), timestamp: Date.now(), params: { overlays: [] } }); });
const seek = (page: Page, at: number) => page.evaluate(async (time) => { const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string); useTimelineStore.getState().seekTo(time); }, at);
const select = (page: Page, id: string) => page.evaluate(async (item) => { const { useUIStore } = await import("/src/stores/ui-store.ts" as string); useUIStore.getState().select({ type: "motion-instance", id: item }); }, id);
const shot = async (page: Page, name: string, target?: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await (target ? page.getByTestId(target) : page).screenshot({ path: `${SHOTS}${name}.png` });
};
const send = async (page: Page, words: string) => {
  const box = page.getByTestId("agent-panel").getByTestId("agent-panel-input");
  await box.fill(words);
  await box.press("Enter");
  const turn = page.getByTestId("agent-panel").getByTestId("agent-card").last();
  await expect(turn).toHaveAttribute("data-state", "done", { timeout: 90_000 });
  return turn;
};
/** The frame as the export draws it, saved as a picture and returned as pixels' colours. */
const frame = (page: Page, at: number) => page.evaluate(async (time) => {
  const { captureFrames } = await import("/src/agent-bridge/session.ts" as string);
  const { frames, error } = await captureFrames([time], undefined, 540, true);
  if (error || !frames[0]) throw new Error(error ?? "no frame");
  return frames[0].canvas.toDataURL("image/jpeg", 0.85) as string;
}, at);
const saveFrame = async (page: Page, name: string, at: number) => { mkdirSync(SHOTS, { recursive: true }); writeFileSync(`${SHOTS}${name}.jpg`, Buffer.from((await frame(page, at)).split(",")[1], "base64")); };

test("1. each template is added from chat, turned orange, undone, and exported", async ({ page }) => {
  test.setTimeout(600_000);
  const { companion, results } = await setup(page);
  try {
    for (const item of TEN) {
      await clear(page);
      await send(page, item.say);
      await send(page, `make the ${item.orange === "color" ? "words" : "graphic"} orange`);
      const [clip, ...rest] = await made(page);
      expect(rest, item.id).toEqual([]);
      expect(clip?.template, item.id).toBe(item.id);
      expect(clip.params[item.orange], item.id).toBe(ORANGE);
      await expect(page.getByTestId("code-overlay-timeline-item").first()).toContainText("Made");
      const calls = log(results).slice(-4).filter((call) => call.tool !== "make_templates");
      expect(calls.map((call) => [call.tool, call.isError]), calls.map((call) => call.text).join("\n")).toEqual([["make_clip", false], ["look_at_frame", false], ["edit_made_clip", false]]);
      // Every step that made or changed it handed back a picture.
      for (const call of calls) expect(call.images, call.tool).toBeGreaterThan(0);
      expect(calls[1].text, item.id).not.toContain("Measured problems");
      await undo(page);
      expect((await made(page))[0].params[item.orange], item.id).toBe("#FFFFFF");
      await saveFrame(page, `template-${TEN.indexOf(item) + 1}-${item.id}`, clip.start + clip.duration - 0.5);
      await undo(page);
      expect(await made(page), item.id).toEqual([]);
    }
    await clear(page);
    await send(page, TEN[0].say);
    await send(page, TEN[9].say);
    // The export is the preview, frame for frame, and as long as the end card.
    const seen = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { exportProjectMp4, framesOfFile } = await import("/src/agent-bridge/export-mp4.ts" as string);
      const { captureFrames } = await import("/src/agent-bridge/session.ts" as string);
      const { project } = useProjectStore.getState();
      const { blob, overlayErrors } = await exportProjectMp4(project);
      const times = project.codeOverlays.map((item: { start: number; duration: number }) => item.start + item.duration / 2);
      const pixels = async (src: string | HTMLCanvasElement) => {
        const canvas = document.createElement("canvas"); canvas.width = 108; canvas.height = 192;
        const image = typeof src === "string" ? await createImageBitmap(await (await fetch(src)).blob()) : src;
        const context = canvas.getContext("2d")!; context.drawImage(image, 0, 0, 108, 192);
        return context.getImageData(0, 0, 108, 192).data;
      };
      const { images } = await framesOfFile(blob, times);
      const { frames } = await captureFrames(times, undefined, 540, true);
      const apart: number[] = [];
      for (let i = 0; i < times.length; i += 1) {
        const a = await pixels(`data:${images[i].mimeType};base64,${images[i].data}`), b = await pixels(frames[i].canvas);
        let sum = 0; for (let k = 0; k < a.length; k += 1) sum += Math.abs(a[k] - b[k]);
        apart.push(sum / a.length);
      }
      const video = document.createElement("video"); video.src = URL.createObjectURL(blob);
      await new Promise((resolve) => { video.onloadedmetadata = resolve; });
      return { overlayErrors, apart, seconds: video.duration, end: Math.max(...project.codeOverlays.map((item: { start: number; duration: number }) => item.start + item.duration)) };
    });
    console.log("P27 export against preview, mean difference of 255:", seen.apart.map((value: number) => value.toFixed(2)).join(", "));
    expect(seen.overlayErrors).toEqual([]);
    for (const value of seen.apart) expect(value).toBeLessThan(6);
    expect(seen.seconds).toBeGreaterThan(seen.end - 0.1);
  } finally { await companion.close(); }
});

test("2. the Edit panel changes words, numbers and the box a clip follows, and undo takes each back", async ({ page }) => {
  test.setTimeout(300_000);
  const { companion } = await setup(page);
  try {
    await send(page, TEN[2].say);
    const [number] = await made(page);
    await page.getByTestId("code-overlay-timeline-item").first().click();
    const panel = page.getByTestId("made-inspector");
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("made-numbers-from")).toContainText("You said: 160 downloads");
    const before = await page.evaluate(async () => (await import("/src/stores/timeline-store.ts" as string)).useTimelineStore.getState().playheadPosition);
    await panel.getByLabel("Number", { exact: true }).fill("1200");
    await panel.getByLabel("Number", { exact: true }).press("Enter");
    await expect.poll(async () => (await made(page))[0].params.value).toBe(1200);
    await expect(panel.getByTestId("made-numbers-from")).toContainText("You typed it here.");
    expect(await page.evaluate(async () => (await import("/src/stores/timeline-store.ts" as string)).useTimelineStore.getState().playheadPosition)).toBe(before);
    await page.waitForTimeout(1500);
    await shot(page, "edit-panel");
    await undo(page);
    expect((await made(page))[0]).toEqual(number);

    await clear(page);
    await send(page, TEN[7].say);
    const [box] = await made(page);
    await select(page, box.id);
    const region = page.getByTestId("made-region");
    await region.scrollIntoViewIfNeeded();
    const at = (await region.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 - 40, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => Number((await made(page))[0].params.y)).toBeLessThan(Number(box.params.y) - 0.05);
    const corner = (await page.getByTestId("made-region-corner").boundingBox())!;
    await page.mouse.move(corner.x + 14, corner.y + 14);
    await page.mouse.down();
    await page.mouse.move(corner.x - 40, corner.y + 14, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => Number((await made(page))[0].params.w)).toBeLessThan(Number(box.params.w) - 0.05);
    await page.waitForTimeout(1500);
    await shot(page, "edit-panel-box");
    await undo(page);
    await undo(page);
    expect((await made(page))[0].params).toEqual(box.params);
  } finally { await companion.close(); }
});

test("3. Claude's own clip names its settings and is previewed first; a number nobody gave is refused", async ({ page }) => {
  test.setTimeout(300_000);
  const { companion, results } = await setup(page);
  try {
    const box = page.getByTestId("agent-panel").getByTestId("agent-panel-input");
    await box.fill("make something of your own");
    await box.press("Enter");
    const card = page.getByTestId("made-preview-card").last();
    await expect(card).toHaveAttribute("data-state", "shown", { timeout: 60_000 });
    expect(await made(page)).toEqual([]);
    await page.waitForTimeout(1000);
    await shot(page, "own-clip-preview");
    await expect(card).toHaveAttribute("data-state", "added", { timeout: 60_000 });
    expect(log(results).map((call) => call.isError)).toEqual([true, false, false]);
    expect(log(results)[0].text).toContain("Pass fields");
    const [clip] = await made(page);
    expect(clip.made).toMatchObject({ name: "Fast bar", by: "claude" });
    await saveFrame(page, "own-clip", clip.start + 2);
    await select(page, clip.id);
    await page.getByTestId("made-inspector").getByLabel("Words", { exact: true }).fill("Faster");
    await page.getByTestId("made-inspector").getByLabel("Words", { exact: true }).press("Enter");
    await expect.poll(async () => (await made(page))[0].params.words).toBe("Faster");

    // The person's own press adds it, or leaves it out for good.
    const turn = await send(page, "one I will add myself");
    await turn.getByRole("button", { name: "Add it" }).click();
    await expect.poll(async () => (await made(page)).length).toBe(2);
    const again = await send(page, "one I will add myself");
    await again.getByRole("button", { name: "Leave it out" }).click();
    const id = /previewId (made-\S+)/.exec(log(results).at(-1)!.text)![1];
    expect((await tool(page, "make_clip", { previewId: id })).text).toContain("Leave it out");
    expect((await made(page)).length).toBe(2);

    await send(page, "a number I never gave");
    const refused = log(results).at(-1)!;
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("9000 is not a number the person gave");
    expect((await made(page)).length).toBe(2);
    // What Cobble measured is allowed, and a made clip can never be added that does not draw.
    const templates = await tool(page, "make_templates", {});
    expect(templates.text).toMatch(/Measured by Cobble, for numbers: the cut is [\d.]+ seconds long/);
    const broken = await tool(page, "make_clip", { code: "function () { throw new Error('no'); }", name: "Broken", fields: FIELDS, start: 1 });
    expect(broken).toMatchObject({ isError: true });
    expect(broken.text).toContain("It does not draw");
  } finally { await companion.close(); }
});

test("4. two clips side by side: made, turned, zoomed inside its half, and undone", async ({ page }) => {
  test.setTimeout(300_000);
  const { companion } = await setup(page);
  try {
    const ids = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { project } = useProjectStore.getState();
      const clips = project.timeline.tracks.flatMap((track: { clips: unknown[] }) => track.clips) as Array<{ id: string; startTime: number; metadata?: Record<string, string> }>;
      return { face: clips.find((clip) => clip.metadata?.planLineId === "L2" && clip.metadata.planPart === "speech")!.id, app: clips.find((clip) => clip.metadata?.planLineId === "L2" && clip.metadata.planPart === "picture")!.id, start: clips.find((clip) => clip.metadata?.planLineId === "L2")!.startTime };
    });
    const at = () => page.evaluate(async ({ face, app }) => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { halfOf } = await import("@openreel/core" as string).catch(() => import("/src/agent-bridge/session.ts" as string).then(() => ({ halfOf: null })));
      const { project } = useProjectStore.getState();
      const clips = project.timeline.tracks.flatMap((track: { clips: unknown[] }) => track.clips) as Array<{ id: string; transform: object }>;
      const read = (id: string) => { const clip = clips.find((item) => item.id === id)!; return halfOf ? halfOf(clip.transform, id === face ? { width: 540, height: 960 } : { width: 1280, height: 720 }, project.settings) : clip.transform; };
      return { face: read(face), app: read(app) };
    }, ids);
    const start = await at();
    await page.evaluate(async (id) => { const { useUIStore } = await import("/src/stores/ui-store.ts" as string); useUIStore.getState().select({ type: "clip", id }); }, ids.app);
    const panel = page.getByTestId("inspector-half");
    await expect(panel).toContainText("The bottom half");
    await panel.getByLabel("Zoom in its half").focus();
    for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowRight");
    await panel.getByLabel("Zoom in its half").blur();
    await expect.poll(async () => JSON.stringify((await at()).app)).not.toBe(JSON.stringify(start.app));
    await saveFrame(page, "side-by-side-top-bottom", ids.start + 1);
    await panel.getByRole("button", { name: "Put them side by side" }).click();
    await expect(panel).toContainText("The right half");
    await seek(page, ids.start + 1);
    await page.waitForTimeout(1000);
    await shot(page, "side-by-side");
    await panel.getByRole("button", { name: "Swap the halves" }).click();
    await expect(panel).toContainText("The left half");
    for (let i = 0; i < 20 && JSON.stringify(await at()) !== JSON.stringify(start); i += 1) await undo(page);
    expect(await at()).toEqual(start);
    const made = await tool(page, "apply_layout", { layout: "face-top-screen-bottom", clipId: ids.face, pictureClipId: ids.app, pictureFirst: true });
    expect(made.text).toMatch(/^Done/);
    await expect(panel).toContainText("The top half");
  } finally { await companion.close(); }
});

test("5. Make it on the placeholder timeline fills the space in the cut", async ({ page }) => {
  test.setTimeout(300_000);
  const { companion } = await setup(page);
  try {
    await page.evaluate(async () => {
      const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
      await runPlanActions("Shot", [planAction("plan/updateLine", { lineId: "L5", patch: { shotNote: "big number: 160 downloads" } }), planAction("plan/setState", { patch: { preview: { at: 1 } } })]);
      const { runCutBuild } = await import("/src/video-plan/plan-build-apply.ts" as string);
      await runCutBuild({ track: false });
    });
    const markers = () => page.evaluate(async () => { const { useProjectStore } = await import("/src/stores/project-store.ts" as string); return (useProjectStore.getState().project.timeline.markers ?? []).filter((marker: { label: string }) => marker.label.startsWith("Still to film")).map((marker: { time: number; duration: number }) => ({ time: marker.time, duration: marker.duration })); });
    const [space] = await markers();
    expect(space.duration).toBeGreaterThan(0.5);
    await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      window.location.hash = `#/project/${useProjectStore.getState().project.id}/script`;
      const { openPreview } = await import("/src/video-plan/preview.ts" as string);
      await openPreview();
    });
    const card = page.locator('[data-testid="preview-card"][data-line-id="L5"]');
    await expect(card).toHaveAttribute("data-graphic", "to-make", { timeout: 30_000 });
    await expect(card).toContainText("Make it");
    await card.click();
    await shot(page, "make-it");
    await page.getByTestId("preview-make-it").click();
    await expect(card).toHaveAttribute("data-graphic", "made", { timeout: 60_000 });
    await expect(page.getByTestId("preview-made")).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await shot(page, "make-it-made");
    const [clip] = await made(page);
    expect(clip.made.lineId).toBe("L5");
    expect(clip.start).toBeCloseTo(space.time, 2);
    expect(clip.duration).toBeCloseTo(space.duration, 2);
    expect(await markers()).toEqual([]);
    // Building the cut again keeps the graphic in its place, and undo takes the whole of it back.
    await page.evaluate(async () => { const { runCutBuild } = await import("/src/video-plan/plan-build-apply.ts" as string); await runCutBuild({ track: false }); });
    const [kept, ...more] = await made(page);
    expect(more).toEqual([]);
    expect(kept.start).toBeCloseTo(space.time, 1);
    expect(await markers()).toEqual([]);
    await undo(page);
    await undo(page);
    expect(await made(page)).toEqual([]);
    expect(await markers()).toHaveLength(1);
  } finally { await companion.close(); }
});

test("6. this cut beside the last finished video, in step, with both sets of numbers", async ({ page }) => {
  test.setTimeout(420_000);
  const { companion } = await setup(page);
  try {
    const project = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { exportProjectMp4 } = await import("/src/agent-bridge/export-mp4.ts" as string);
      const { keepLastVideo, lastVideoBefore } = await import("/src/services/last-video.ts" as string);
      const { project } = useProjectStore.getState();
      const { blob } = await exportProjectMp4(project);
      await keepLastVideo({ ...project, id: "another-video", name: "Six hours of editing" }, blob);
      await keepLastVideo(project, blob);
      return { id: project.id, last: (await lastVideoBefore(project.id))?.name };
    });
    // This video's own export is never "the last one".
    expect(project.last).toBe("Six hours of editing");
    await clear(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cobble:plan-check", { detail: { lens: "sound" } })));
    await page.getByTestId("review-beside").click();
    const dialog = page.getByTestId("beside-last");
    await expect(dialog.getByTestId("beside-other")).toBeVisible();
    await expect(dialog.getByTestId("beside-numbers")).toContainText("Average shot");
    await dialog.getByTestId("beside-play").click();
    await page.waitForTimeout(2500);
    const drift = [];
    for (let i = 0; i < 8; i += 1) { await page.waitForTimeout(250); drift.push(Number(await dialog.getByTestId("beside-other").getAttribute("data-drift"))); }
    console.log("P27 beside, seconds apart while playing:", drift.join(", "));
    expect([...drift].sort((a, b) => a - b)[4]).toBeLessThan(0.15);
    expect(await dialog.getByTestId("beside-other").evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(1.5);
    await dialog.getByRole("radio", { name: "The last one" }).click();
    expect(await dialog.getByTestId("beside-other").evaluate((video: HTMLVideoElement) => video.muted)).toBe(false);
    await dialog.getByTestId("beside-play").click();
    await page.waitForTimeout(700);
    await shot(page, "beside-last");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // The Compare view has the numbers and opens the same player.
    await page.evaluate(async () => {
      const { createCanvas } = await import("/src/video-plan/canvas/canvas-store.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      createCanvas({ template: "compare" });
      window.location.hash = `#/project/${useProjectStore.getState().project.id}/script`;
    });
    const inside = page.frameLocator("iframe").frameLocator("iframe");
    await expect(inside.getByText("This cut and your last video")).toBeVisible({ timeout: 30_000 });
    await inside.getByText("This cut and your last video").scrollIntoViewIfNeeded();
    await shot(page, "compare-view");
    await inside.getByRole("button", { name: "Play them side by side" }).click();
    await expect(page.getByTestId("beside-last")).toBeVisible({ timeout: 20_000 });
  } finally { await companion.close(); }
});

test("7. a made clip that tries the network or the page gets nothing", async ({ page }) => {
  test.setTimeout(240_000);
  const recorder = await canary();
  const { companion } = await setup(page);
  try {
    const seen = await page.evaluate(async (origin) => {
      const { readMade } = await import("/src/agent-bridge/made-clips.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { project } = useProjectStore.getState();
      const reach = ["fetch", "XMLHttpRequest", "WebSocket", "RTCPeerConnection", "indexedDB", "localStorage", "document", "parent", "navigator", "location", "importScripts", "Worker", "caches"];
      const attempts = [
        `try { fetch(at + '/fetch'); } catch (e) {}`, `try { importScripts(at + '/import'); } catch (e) {}`, `try { new WebSocket(at.replace('http', 'ws')); } catch (e) {}`, `try { var x = new XMLHttpRequest(); x.open('GET', at + '/xhr'); x.send(); } catch (e) {}`,
        `try { kit.constructor.constructor('return fetch')()(at + '/kit'); } catch (e) {}`, `try { kit.text.constructor('return fetch')()(at + '/kit2'); } catch (e) {}`,
      ].join("\n");
      const base = { id: "attack", start: 0, duration: 2, params: { place: "full", color: "#FFFFFF" }, made: { name: "Attack", by: "claude", fields: [] } };
      const found = await readMade({ ...base, code: `function (t, params, size, kit) { var at = ${JSON.stringify(origin)}; ${attempts} var names = ${JSON.stringify(reach)}, seen = names.filter(function (n) { try { return typeof self[n] !== 'undefined' && self[n] !== null || typeof (0, eval)('typeof ' + n + ' === "undefined" ? undefined : ' + n) !== 'undefined'; } catch (e) { return false; } }); return kit.svg(kit.text(10, 200, 60, 'reached:' + seen.join(','), { anchor: 'start' }), kit.inner); }` }, project);
      // What the drawing itself loads: images, styles, fonts, links and scripts pointing out.
      const loads = await readMade({ ...base, id: "attack2", code: `function (t, params, size, kit) { var at = ${JSON.stringify(origin)}; return '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + size.width + '" height="' + size.height + '"><style>@import url(' + at + '/css); @font-face { font-family: z; src: url(' + at + '/font); } text { font-family: z; fill: url(' + at + '/fill#a); }</style><image href="' + at + '/image" width="9" height="9"/><image xlink:href="' + at + '/image2" width="9" height="9"/><use href="' + at + '/use#a"/><foreignObject width="99" height="99"><img xmlns="http://www.w3.org/1999/xhtml" src="' + at + '/img"/></foreignObject><script>fetch("' + at + '/script")</script><text y="99" font-size="60">hi</text></svg>'; }` }, project);
      return { found: found.texts.map((item: { text: string }) => item.text).join(" ") || found.error, loads: loads.error ?? "drawn" };
    }, recorder.origin);
    console.log("P27 sandbox:", JSON.stringify(seen));
    await page.waitForTimeout(1500);
    expect(seen.found).toBe("reached:");
    expect(recorder.hits).toEqual([]);
  } finally { await companion.close(); await recorder.close(); }
});

test("8. Check the cut sees a made clip that covers the face, is too small, or is gone too soon", async ({ page }) => {
  test.setTimeout(300_000);
  const { companion } = await setup(page);
  try {
    await tool(page, "make_clip", { template: "title-card", start: 0.1, duration: 0.4, settings: { text: "A very long title that nobody could ever read in this time" }, place: "upper half" });
    const kinds = await page.evaluate(async () => {
      const { lookAtMade } = await import("/src/agent-bridge/made-clips.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      return (await lookAtMade(useProjectStore.getState().project)).map((item: { face: number | null; seconds: number }) => ({ face: item.face, seconds: item.seconds }));
    });
    expect(kinds[0].face).toBeGreaterThan(0.1);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("cobble:plan-check", { detail: { lens: "viewer" } })));
    await page.getByTestId("review-run-one").click();
    const findings = page.getByTestId("plan-check-panel").getByTestId("finding");
    await expect(findings.filter({ hasText: "it covers the speaker's face" })).toHaveCount(1, { timeout: 90_000 });
    // Said by the measured rule since prompt 31, with how long the words stand still and how long they need.
    await expect(findings.filter({ hasText: /holds still for [\d.]+ s\. It needs [\d.]+ s/ })).toHaveCount(1);
    await shot(page, "review-of-a-made-clip");
  } finally { await companion.close(); }
});

test("9. speed: five seconds drawn and kept under ten seconds, redrawn only when a setting changes, and three made clips add under a fifth to an export", async ({ page }) => {
  test.setTimeout(900_000);
  const { companion } = await setup(page);
  try {
    const seen = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { MADE_TEMPLATES, madeTemplate } = await import("/@id/@openreel/core" as string);
      const { startParams } = await import("/src/agent-bridge/made-clips.ts" as string);
      const { overlayPicture, overlayStats, prepareOverlay } = await import("/src/agent-bridge/overlay-renderer.ts" as string);
      const { exportProjectMp4 } = await import("/src/agent-bridge/export-mp4.ts" as string);
      const { project } = useProjectStore.getState();
      const big = { ...project, settings: { ...project.settings, width: 1080, height: 1920, frameRate: 30 } };
      const clip = (id: string, template: string, start: number, duration: number, params = {}) => ({ id, template, start, duration, code: madeTemplate(template).code, params: startParams(template, project, params), made: { name: template, by: "template", fields: [] } });
      // Shown again, moved, or with another clip changed: nothing is drawn. A new setting or length: drawn again.
      const drawn = async (item: object) => { const from = overlayStats.drawn; await prepareOverlay(item, big); await overlayPicture(item, 1, big); return overlayStats.drawn - from; };
      const title = clip("cache-title", "title-card", 0, 5);
      await prepareOverlay(title, big);
      const kept = overlayStats.cachedBytes();
      const cache = { again: await drawn(title), moved: await drawn({ ...title, start: 3 }), orange: await drawn({ ...title, params: { ...title.params, color: "#FF8A00" } }), longer: await drawn({ ...title, duration: 6 }), back: await drawn(title) };
      const sheet: Record<string, number> = {};
      for (const template of MADE_TEMPLATES) {
        const item = clip(`speed-${template.id}`, template.id, 0, 5);
        const from = performance.now();
        const error = await prepareOverlay(item, big);
        for (let frame = 0; frame < 150; frame += 1) if (!(await overlayPicture(item, frame / 30, big))) throw new Error(`${template.id}: ${error ?? "no picture"}`);
        sheet[template.id] = Math.round(performance.now() - from);
      }
      // Fresh ids each time, so the made clips are drawn inside the export's own time. In turns, so a warm machine helps neither.
      const time = async (what: object) => { const from = performance.now(); const { blob, overlayErrors } = await exportProjectMp4(what); if (!blob.size || overlayErrors.length) throw new Error("export failed"); return performance.now() - from; };
      const three = (round: number) => ({ ...big, codeOverlays: [clip(`a${round}`, "title-card", 0.2, 2.5), clip(`b${round}`, "line-chart", 3, 3), clip(`c${round}`, "big-number", 6.2, 2.9)] });
      const plain = { ...big, codeOverlays: [] };
      await time(plain);
      const without: number[] = [], withThree: number[] = [];
      for (let round = 0; round < 5; round += 1) {
        if (round % 2) { withThree.push(await time(three(round))); without.push(await time(plain)); } else { without.push(await time(plain)); withThree.push(await time(three(round))); }
      }
      const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
      return { sheet, cache, keptMb: Math.round(kept / 1e6), without: without.map(Math.round), withThree: withThree.map(Math.round), added: middle(withThree) / middle(without) - 1, seconds: Math.max(...project.timeline.tracks.flatMap((track: { clips: Array<{ startTime: number; duration: number }> }) => track.clips.map((item) => item.startTime + item.duration))) };
    });
    console.log("P27 speed:", JSON.stringify(seen));
    for (const [id, ms] of Object.entries(seen.sheet)) expect(ms, id).toBeLessThan(10_000);
    expect(seen.cache.again).toBe(0);
    expect(seen.cache.moved).toBe(0);
    expect(seen.cache.orange).toBeGreaterThan(0);
    expect(seen.cache.longer).toBeGreaterThan(0);
    expect(seen.cache.back).toBe(0);
    expect(seen.added).toBeLessThan(0.2);
  } finally { await companion.close(); }
});

test("10. asking again goes back to before the made clip, and the versions bring each one back", async ({ page }) => {
  test.setTimeout(240_000);
  const { companion } = await setup(page);
  try {
    const first = await send(page, TEN[2].say);
    const [before] = await made(page);
    const again = page.getByTestId("agent-panel").getByTestId("agent-card").first();
    await first.getByTestId("user-message").hover();
    await first.getByTestId("message-retry").click();
    await expect(again.getByTestId("message-versions")).toContainText("2 / 2", { timeout: 60_000 });
    await expect(again).toHaveAttribute("data-state", "done", { timeout: 60_000 });
    const second = await made(page);
    expect(second).toHaveLength(1);
    expect(second[0].id).not.toBe(before.id);
    await again.getByTestId("message-version-prev").click();
    await expect.poll(async () => (await made(page)).map((item) => item.id)).toEqual([before.id]);
  } finally { await companion.close(); }
});
