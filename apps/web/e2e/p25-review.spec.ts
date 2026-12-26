import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { importInput } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
import { makeCutShoot, openCut } from "./p25-cuts";
import { buildCut, makeShoot, openShoot } from "./plan-shoot";

/**
 * Prompt 25, end to end with the stand-in agent (fake-agent.mjs; the blind run goes through the real bridge):
 *   1. Check the cut → run all → findings as cards and markers → click one → the playhead jumps → Fix → the number
 *      changes → undo → fix again → run again → "fixed" count → Ignore → the all-clear line → Export
 *   2. the first watch is blind: a secret word in the brief, the plan and the chat never reaches it
 *   4. on the flawed cut of the planted-flaws test, each sound fix moves its number to the target: clipping, a
 *      silence, a late start, and music added too loud
 *   5. a bridge from before the review tools: the Restart line, and no run
 *   3. the agent's tools: review_cut, measure_sound, watch_cut, fix_finding
 * Screenshots go to reference/p25-shots/.
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = fileURLToPath(new URL("../../../reference/p25-shots/", import.meta.url));
const SECRET = "PINEAPPLE";

type Hook = { __openreelE2E: { project: { getState(): any } } };

/** What the stand-in viewer says: one repeated point, and nothing else. */
const WATCHED = JSON.stringify({
  about: "Someone built a tool that edits videos.", opening: { keep: true, why: "It says something I didn't know." },
  scroll: [{ at: 4, kind: "slow", why: "It sits on one picture for a while." }, { at: 900, kind: "slow", why: "Not in the video." }],
  unclear: [], payoff: { paid: true, at: 9, why: "It ends on what to do next." },
});

async function studied(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { useInspirationStore } = await import("/src/stores/inspiration-store.ts" as string);
    useInspirationStore.setState({ items: [{
      id: "insp-p25", kind: "video", name: "The hire nobody warns you about", note: "", addedAt: 1, status: "ready", notes: [], edited: [],
      url: "https://www.instagram.com/reel/P25/",
      card: { hook: "bold-claim", hookLine: "Nobody tells you this", lengthSeconds: 12, wordsPerMinute: 190, speechStart: 0.1, broll: 0.4, captions: "Bold white with a shadow, at the bottom, 2 words at a time" },
      source: { platform: "instagram", code: "P25", url: "https://www.instagram.com/reel/P25/", handle: "someone", name: "The hire", views: null, likes: null, comments: null, postedAt: null, thumb: "", cutTimes: [1.5, 3, 4.5, 6, 7.5, 9, 10.5] },
      transcript: "Nobody tells you this. The first hire is the hardest one. Here is why it matters. Hire slow.",
      breakdown: { hook: "a bold claim", format: "talking head", pace: "a cut every 1.5 s", captions: "big words", roll: "screens", length: "12 s", payoff: "Lands at 0:09 with the rule.", numbers: "", whyItWorked: "a guess" },
    }] });
  });
}

async function turnDown(page: Page, angle = "") {
  // The first cut comes out at one level (prompt 29), so this one is turned down as a whole, and one clip far more:
  // two measured things for the sound lens to find and fix.
  return page.evaluate(async (angle) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
    const project = useProjectStore.getState().project;
    const spoken = project.timeline.tracks.flatMap((t: { clips: unknown[] }) => t.clips).filter((c: { metadata?: Record<string, unknown> }) => c.metadata?.planPart === "speech") as Array<{ id: string; volume: number; metadata: Record<string, unknown> }>;
    const clip = spoken.find((c) => c.metadata.planLineId === "L3")!;
    await runPlanActions("Turn it down", [...spoken.map((c) => planAction("audio/setVolume", { clipId: c.id, volume: c.volume * 10 ** ((c.id === clip.id ? -13 : -3) / 20) })), ...(angle ? [planAction("plan/setBrief", { patch: { angle: { text: angle, by: "person" } } })] : [])]);
    return clip.id;
  }, angle);
}

async function setup(page: Page, options: { angle?: string; stamp?: string; later?: boolean } = {}) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  const shoot = makeShoot();
  await openShoot(page, shoot, `/?bridgePort=${port}`);
  await buildCut(page);
  await studied(page);
  const quiet = options.later ? "" : await turnDown(page, options.angle);
  const work = mkdtempSync(join(tmpdir(), "cobble-p25-"));
  writeFileSync(join(work, "playbook.json"), JSON.stringify([{ blind: true, match: "The video is", commands: [`say ${WATCHED}`] }, { blind: true, match: "The maker meant", commands: ['say {"same": false}'] }]));
  const env = { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: join(work, "playbook.json"), FAKE_AGENT_LOG: join(work, "agent.log"), FAKE_AGENT_RESULT_LAST_SAY: "1" };
  const companion = await startCompanion(page, port, options.stamp ? { stamp: options.stamp } : {});
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env });
  if (options.stamp) await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-bridge", "paired", { timeout: 15_000 });
  else await expectPaired(page);
  await runs.check();
  return { companion, runs, work, quiet };
}

const shot = async (page: Page, name: string) => { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}${name}.png` }); };
const review = (page: Page) => page.evaluate(async () => {
  const { useReview } = await import("/src/cut-review/review-store.ts" as string);
  const { lenses, sound, watch, ignored, fixed, fixError } = useReview.getState();
  return { lenses, sound, watch, ignored, fixed, fixError };
});
/** The frames come on sheets, several to a picture (prompt 31): how many there are in all. */
const framesOnSheets = (text: string) => Number(/There are (\d+) frames/.exec(text)?.[1] ?? 0);
const panel = (page: Page) => page.getByTestId("plan-check-panel");
async function runAll(page: Page) {
  await page.getByTestId("review-run-all").click();
  await expect(page.getByTestId("review-stop")).toBeVisible();
  await expect(page.getByTestId("review-stop")).toHaveCount(0, { timeout: 180_000 });
}

/** Undo steps, as a person counts them: a fix that sets the volume, a gain and a limiter is one. */
const undoDepth = (page: Page) => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().actionExecutor.getHistory().getDisplayHistory().length);
const playhead = (page: Page) => page.evaluate(async () => (await import("/src/stores/timeline-store.ts" as string)).useTimelineStore.getState().playheadPosition as number);
const finding = (page: Page, id: string | RegExp) => panel(page).locator(typeof id === "string" ? `[data-finding-id="${id}"]` : `[data-testid="finding"]`).first();

test("Check the cut: run all, click a finding, Fix, undo, run again, ignore, all clear, export", async ({ page }) => {
  test.setTimeout(420_000);
  const { companion } = await setup(page, { later: true });
  try {
    // The plan's own items are the person's to answer first, so the end of this test can be "nothing left".
    await page.evaluate(async () => {
      const { recheckPlan } = await import("/src/video-plan/plan-check-store.ts" as string);
      const { markFine, removeFromPlan } = await import("/src/video-plan/plan-check-actions.ts" as string);
      const { answerDecision } = await import("/src/video-plan/plan-build-apply.ts" as string);
      for (let i = 0; i < 12; i += 1) {
        const item = recheckPlan().items.find((entry: { state: string }) => entry.state === "open");
        if (!item) return;
        if (item.kind === "decision") await answerDecision(item.decisionId, item.options.find((o: { recommended?: boolean }) => o.recommended).id);
        else if (item.kind === "auto-change") await markFine(item.autoChangeId);
        else if (item.kind === "missing") await removeFromPlan(item.lineId);
        else throw new Error(`not expected: ${item.kind}`);
      }
    });
    // After the answers: one of them cuts a line again, at the level of the first cut.
    await turnDown(page);
    await page.getByTestId("plan-check-button").click();
    await expect(panel(page).getByRole("heading", { name: "Check the cut" })).toBeVisible();
    // One orange button at a time: the panel's while it is open.
    await expect(page.getByTestId("plan-check-button")).not.toHaveAttribute("data-main", "");
    await page.getByTestId("lens-sound").click();
    await runAll(page);
    // The quiet clip, with its time and its number.
    const card = panel(page).locator('[data-kind="jump"]');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(/The clip at 0:0\d is much quieter than the one before it \(\d+(\.\d)? dB\)/);
    await expect(card.getByTestId("finding-detail")).toContainText("LUFS");
    await expect(page.getByTestId("lens-sound")).toHaveAttribute("data-open", "2");
    // One thing from the watcher. The rest is measured on the cut itself (prompt 31): how long words and shots stay.
    const seen = await review(page);
    const viewer = seen.lenses.viewer.findings as Array<{ kind: string; at: number }>;
    expect(viewer.filter((f) => !f.kind.startsWith("taste-"))).toHaveLength(1);
    await expect(page.getByTestId("lens-viewer")).toHaveAttribute("data-open", String(viewer.length));
    // The one moment outside the video was refused.
    expect(seen.watch.watch.refused).toBe(1);
    expect(seen.lenses.viewer.findings.every((f: { at: number }) => f.at <= seen.sound.seconds)).toBe(true);
    // Markers on the timeline, at the same moments.
    await expect(page.getByTestId("review-marker")).toHaveCount(2 + viewer.length);
    await shot(page, "sound-before");
    const at = Number(await card.getAttribute("data-at"));

    // Click: it jumps to 2 s before and plays to 2 s after, then rests on the moment.
    await card.getByTestId("finding-play").click();
    await expect.poll(() => playhead(page), { timeout: 5_000 }).toBeGreaterThan(at - 2.2);
    await expect.poll(async () => Math.abs((await playhead(page)) - at), { timeout: 15_000 }).toBeLessThan(0.05);

    // Fix: one undo step, the number before and after, and the clip is really louder.
    const depth = await undoDepth(page);
    const before = seen.lenses.sound.findings.find((f: { kind: string }) => f.kind === "jump").number.value as number;
    await card.getByTestId("finding-fix").click();
    await expect(card.getByTestId("finding-fixed")).toBeVisible({ timeout: 60_000 });
    expect(await undoDepth(page)).toBe(depth + 1);
    const fixed = Object.values((await review(page)).fixed)[0] as { before: number; after: number };
    expect(fixed.before).toBe(before);
    expect(before).toBeGreaterThan(8);
    expect(fixed.after).toBeLessThan(1);
    await expect(card.getByTestId("finding-fixed")).toContainText(`Before ${before} dB, now ${fixed.after} dB`);
    await shot(page, "sound-after-fix");
    // Undo takes back exactly that.
    await card.getByTestId("finding-undo").click();
    await expect(card.getByTestId("finding-fix")).toBeVisible();
    expect(await undoDepth(page)).toBe(depth);
    await card.getByTestId("finding-fix").click();
    await expect(card.getByTestId("finding-fixed")).toBeVisible({ timeout: 60_000 });
    // The whole video too.
    const level = panel(page).locator('[data-kind="too-quiet"]');
    await level.getByTestId("finding-fix").click();
    await expect(level.getByTestId("finding-fixed")).toBeVisible({ timeout: 60_000 });
    const lufs = (await review(page)).sound.lufs as number;
    expect(Math.abs(lufs + 14)).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("review-stale")).toBeVisible();

    // Run it again: fixed ones drop off and are counted.
    await page.getByTestId("review-again").click();
    await expect(page.getByTestId("review-counts")).toHaveText("2 fixed, 0 left", { timeout: 60_000 });
    await expect(panel(page).getByTestId("finding")).toHaveCount(0);

    // Ignore: hidden, counted no more, and remembered after a rerun and a reopened panel.
    await page.getByTestId("lens-viewer").click();
    await shot(page, "viewer");
    for (let left = viewer.length; left > 0; left -= 1) {
      await expect(page.getByTestId("lens-viewer")).toHaveAttribute("data-open", String(left));
      await panel(page).getByTestId("finding-ignore").first().click();
    }
    await expect(page.getByTestId("lens-viewer")).toHaveAttribute("data-open", "0");
    await page.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.getByTestId("plan-check-button").click();
    // The sound fixes did not make the first watch old: with it ignored, nothing is left.
    await expect(page.getByTestId("review-clear")).toBeVisible();
    await page.getByTestId("review-again").click();
    await expect(page.getByTestId("review-stop")).toBeVisible();
    await expect(page.getByTestId("review-stop")).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByTestId("lens-viewer")).toHaveAttribute("data-open", "0");
    await expect(page.getByTestId("review-ignored")).toBeVisible();

    // Inspiration: the numbers never move with "How close?", only what counts.
    await page.getByTestId("lens-inspiration").click();
    await expect(page.getByTestId("review-cut-beat").first()).toBeVisible();
    const numbers = await page.getByTestId("review-numbers").innerText();
    await page.getByTestId("closeness-beat").click();
    const strict = Number(await page.getByTestId("lens-inspiration").getAttribute("data-open"));
    expect(strict).toBeGreaterThan(0);
    await shot(page, "inspiration");
    await page.getByTestId("closeness-loose").click();
    expect(Number(await page.getByTestId("lens-inspiration").getAttribute("data-open"))).toBeLessThan(strict);
    expect(await page.getByTestId("review-numbers").innerText()).toBe(numbers);

    // All clear: one calm line and Export.
    await expect(page.getByTestId("review-clear")).toHaveText("Nothing left to fix.");
    await expect(page.getByTestId("review-marker")).toHaveCount(0);
    await page.getByTestId("lens-plan").click();
    await shot(page, "all-clear");
    await page.getByTestId("review-export").click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("export-plan-line")).toHaveCount(0);
  } finally { await companion.close(); }
});

test("the first watch is blind, and a mismatch with the angle comes first", async ({ page }) => {
  test.setTimeout(300_000);
  const { companion, work } = await setup(page, { angle: `Why ${SECRET} saved my company` });
  try {
    await page.getByTestId("plan-check-button").click();
    await page.getByTestId("lens-viewer").click();
    await page.getByTestId("review-run-one").click();
    const top = panel(page).getByTestId("finding").first();
    await expect(top).toHaveAttribute("data-kind", "about", { timeout: 120_000 });
    await expect(top).toContainText(`You meant: Why ${SECRET} saved my company. A first-time viewer got: Someone built a tool that edits videos.`);
    await shot(page, "viewer-mismatch");
    const runs = readFileSync(join(work, "agent.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { blind?: boolean; prompt: string; system: string; argv: string[]; images: number; files: string[] });
    const watch = runs.find((run) => run.blind && run.images > 0 && run.prompt.includes("The video is"))!;
    // Nor does any other look at pictures get it (the clips are described before the first cut since prompt 31).
    expect(runs.filter((run) => run.blind && run.images > 0).some((run) => JSON.stringify(run).includes(SECRET))).toBe(false);
    // Denser at the start, and what is said with its times.
    expect(watch.images).toBeGreaterThanOrEqual(1);
    expect(framesOnSheets(watch.prompt)).toBeGreaterThanOrEqual(9);
    expect(watch.prompt).toMatch(/editing takes/);
    expect(JSON.stringify(watch)).not.toContain(SECRET);
    // Nothing from the plan that is not in the video: the line nobody filmed.
    expect(JSON.stringify(watch)).not.toContain("penguins");
    expect(watch.files).toEqual([]);

    // The Review view: the same findings, on a page to print or send, drawn inside its sandbox.
    await page.getByTestId("review-print").click();
    const view = page.getByTestId("canvas-holder").contentFrame().getByTestId("canvas-frame").contentFrame();
    await expect(view.locator("h1")).toContainText("Review:", { timeout: 60_000 });
    await expect(view.locator("li")).toHaveCount((await review(page)).lenses.viewer.findings.length + (await page.evaluate(async () => (await import("/src/cut-review/review-store.ts" as string)).planFindings().length)));
    await expect(view.locator("body")).toContainText("A first-time viewer got");
    await page.waitForTimeout(500);
    await shot(page, "review-view");
  } finally { await companion.close(); }
});

test("the agent's tools: review_cut, measure_sound, watch_cut, fix_finding", async ({ page }) => {
  test.setTimeout(300_000);
  const { companion } = await setup(page);
  try {
    const mcp = companion.mcp("claude-code");
    const found = await mcp.call("review_cut", {}, 240_000);
    expect(found).toMatch(/^Done\. Checked the cut\. \d+ open\./);
    expect(found).toMatch(/sound:jump:L3 at 0:0\d–0:0\d: The clip at/);
    expect(found).toContain("never predict views or retention");
    const sound = await mcp.call("measure_sound");
    expect(sound).toMatch(/Overall loudness -\d+(\.\d)? LUFS \(target -14/);
    const watch = await mcp.call("watch_cut");
    expect(watch).toContain("What a first-time viewer gets, and nothing else.");
    expect((watch.match(/\[image \d+\]/g) ?? []).length).toBeGreaterThanOrEqual(1);
    expect(framesOnSheets(watch)).toBeGreaterThanOrEqual(9);
    const depth = await undoDepth(page);
    const fixed = await mcp.call("fix_finding", { id: "sound:jump:L3" });
    expect(fixed).toMatch(/^Done\. Fixed .* Before \d+(\.\d)? dB, now 0?(\.\d)?\d? ?dB, measured again\. One undo step\./);
    expect(await undoDepth(page)).toBe(depth + 1);
    expect(await mcp.call("fix_finding", { id: "sound:jump:nothing" })).toMatch(/^Not done\. There is no finding with that id/);
    // Judgement calls change nothing by themselves.
    const asked = await mcp.call("fix_finding", { id: "viewer:slow:4" });
    expect(asked).toMatch(/^Nothing was changed yet/);
    expect(await undoDepth(page)).toBe(depth + 1);
    const again = await mcp.call("review_cut", { lens: "sound" }, 240_000);
    expect(again).toMatch(/1 fixed, 1 left/);
  } finally { await companion.close(); }
});

test("each sound fix moves its number to the target: clipping, a silence, a late start, loud music", async ({ page }) => {
  test.setTimeout(300_000);
  const port = await freePort();
  const shoot = makeCutShoot(true);
  await openCut(page, shoot, `/?bridgePort=${port}`, { flawed: true, angle: "Sixteen days, no backend", secret: SECRET });
  // A bed of music about 5 dB under the voice.
  const music = join(shoot.dir, "bed.wav");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=30", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=30", "-filter_complex", "amix=inputs=2,volume=2dB,aformat=channel_layouts=stereo", "-c:a", "pcm_s16le", music]);
  await importInput(page).setInputFiles([music]);
  await page.getByLabel("Select media bed.wav").waitFor({ timeout: 90_000 });
  const companion = await startCompanion(page, port);
  try {
    await expectPaired(page);
    const mcp = companion.mcp("claude-code");
    const mediaId = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.mediaLibrary.items.find((item: { name: string }) => item.name === "bed.wav").id as string);
    expect(await mcp.call("edit_add_clip", { mediaId, trackId: "Music", startTime: 0, sourceIn: 0, sourceOut: 26 })).toMatch(/^Done/);
    const measured = async () => { await mcp.call("review_cut", { lens: "sound" }, 240_000); return (await review(page)); };
    const before = await measured();
    const kinds = before.lenses.sound.findings.map((f: { kind: string }) => f.kind);
    expect(kinds).toEqual(expect.arrayContaining(["lead", "silence", "clipping-recorded", "jump", "music"]));
    const seconds = before.sound.seconds as number;
    const fix = async (kind: string) => {
      const found = (await review(page)).lenses.sound.findings.find((f: { kind: string }) => f.kind === kind) as { id: string; number: { value: number } };
      const reply = await mcp.call("fix_finding", { id: found.id }, 240_000);
      expect(reply).toMatch(/^Done\. Fixed/);
      const done = (await review(page)).fixed[found.id] as { before: number; after: number };
      console.log(`P25 FIX ${kind}: ${done.before} -> ${done.after}`);
      expect(done.before).toBe(found.number.value);
      return done.after;
    };
    // The music: 15 dB under where it was closest.
    expect(Math.abs((await fix("music")) - 15)).toBeLessThanOrEqual(1.5);
    // The clipping: peaks under -1 dBTP, and the flat tops are gone when it is measured again.
    expect(await fix("clipping-recorded")).toBeLessThanOrEqual(-0.9);
    // The silence: 0.3 s left. The start: 0.1 s left. The music gets a cut too, so the voice stays in time.
    expect(await fix("silence")).toBeCloseTo(0.3, 1);
    expect(await fix("lead")).toBeCloseTo(0.1, 1);
    const after = await measured();
    expect(after.lenses.sound.findings.map((f: { kind: string }) => f.kind).filter((kind: string) => ["lead", "silence", "clipping-recorded", "clipping"].includes(kind))).toEqual([]);
    expect(seconds - after.sound.seconds).toBeGreaterThan(3.5);
  } finally { await companion.close(); }
});

test("a bridge from before the review tools gets the Restart line, not a refused tool", async ({ page }) => {
  test.setTimeout(240_000);
  const { companion, work } = await setup(page, { stamp: "0.1.0+older" });
  try {
    await page.getByTestId("plan-check-button").click();
    await runAll(page);
    // What needs no agent still ran.
    await expect(page.getByTestId("lens-sound")).toHaveAttribute("data-status", "done");
    await page.getByTestId("lens-viewer").click();
    await expect(panel(page).getByTestId("bridge-restart-line")).toBeVisible();
    expect(existsSync(join(work, "agent.log"))).toBe(false);
  } finally { await companion.close(); }
});
