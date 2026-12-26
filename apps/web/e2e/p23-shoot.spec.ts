import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion, type Companion } from "./cobble-bridge";
import { GPU_ARGS } from "./env";
import { buildCut, makeShoot, openShoot } from "./plan-shoot";

/**
 * Prompt 23, end to end with the stand-in agent (fake-agent.mjs calls the real tools through the real connector):
 *   1. a plan → See it as a video → play → Read it out: 2 lines into Chrome's fake mic → their cards' lengths update
 *   2. a voice (the Mac's own, through the bridge) reads the rest
 *   3. compare with a studied reel → Match its pacing (Claude proposes 3) → accept 1
 *   4. Ready to edit on the generated shoot: clips fill their placeholders, 1 left as Still to film → Check the cut
 *      lists it with the moment → export
 *   5. a draft export before filming: "<title> (draft).mp4"
 * Screenshots go to reference/p23-shots/.
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = fileURLToPath(new URL("../../../reference/p23-shots/", import.meta.url));

// The fake mic: Chrome plays this file (looped) as the microphone. Made with `say`, so it is speech.
const MIC_DIR = mkdtempSync(join(tmpdir(), "cobble-p23-mic-"));
const MIC = join(MIC_DIR, "mic.wav");
execFileSync("say", ["-o", MIC, "--file-format=WAVE", "--data-format=LEI16@48000", "Sixteen days, shipped. [[slnc 1200]]"]);
const pcmOf = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 1 << 26 }).toString("base64");
const MIC_PCM = pcmOf(MIC);

/**
 * On a macOS host whose microphone privacy state for Chrome is unresolved, Chrome's fake audio device never answers
 * (see voiceover-lib.ts). Then, after 3 s, the same `say` speech plays through a generated track instead.
 * window.__p23Mic says which one answered; either way getUserMedia runs only after record is pressed.
 */
async function fakeMicFallback(page: Page, trackOnly = false): Promise<void> {
  await page.addInitScript(({ pcm, trackOnly }: { pcm: string; trackOnly: boolean }) => {
    if (window !== window.top) return;
    const devices = navigator.mediaDevices;
    if (!devices?.getUserMedia) return;
    const original = devices.getUserMedia.bind(devices);
    const w = window as unknown as { __p23Mic: string[] };
    w.__p23Mic = [];
    const samplesOf = (b64: string) => new Float32Array(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
    let speech = samplesOf(pcm);
    // What the speaker says next (the generated track only).
    (window as unknown as { __p23Say: (b64: string) => void }).__p23Say = (b64) => { speech = samplesOf(b64); };
    const speechStream = (): MediaStream => {
      const Generator = (window as unknown as { MediaStreamTrackGenerator: new (init: { kind: "audio" }) => MediaStreamTrack & { writable: WritableStream } }).MediaStreamTrackGenerator;
      const AudioDataCtor = (window as unknown as { AudioData: new (init: Record<string, unknown>) => unknown }).AudioData;
      const track = new Generator({ kind: "audio" });
      const writer = track.writable.getWriter();
      const frames = 960;
      let at = 0;
      const timer = setInterval(() => {
        if (track.readyState === "ended") { clearInterval(timer); return; }
        const samples = new Float32Array(frames);
        for (let i = 0; i < frames; i++) samples[i] = speech[(at + i) % speech.length];
        void writer.write(new AudioDataCtor({ format: "f32-planar", sampleRate: 48000, numberOfFrames: frames, numberOfChannels: 1, timestamp: Math.round((at / 48000) * 1e6), data: samples })).catch(() => undefined);
        at += frames;
      }, 20);
      return new MediaStream([track]);
    };
    devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      if (!constraints?.audio || constraints.video) return original(constraints);
      if (trackOnly) { w.__p23Mic.push("say-speech-track"); return speechStream(); }
      const real = original(constraints).then((s) => ({ s, by: "chrome-fake-device" }));
      const late = new Promise<{ s: MediaStream; by: string }>((resolve) => setTimeout(() => resolve({ s: speechStream(), by: "say-speech-track" }), 3000));
      const { s, by } = await Promise.race([real, late]);
      w.__p23Mic.push(by);
      return s;
    };
  }, { pcm: MIC_PCM, trackOnly });
}

test.use({ launchOptions: { args: [...GPU_ARGS, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${MIC}`, "--autoplay-policy=no-user-gesture-required"] } });
test.describe.configure({ mode: "serial" });

type Hook = { __openreelE2E: { project: { getState(): any } } };
const planNow = (page: Page) => page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan);

const LINES = [
  { role: "hook", text: "Sixteen days, shipped.", layout: "face-close", shotNote: "close on my face" },
  { text: "I cut accounts and pricing and every setting nobody used.", layout: "face-close" },
  { text: "Then I deleted the whole settings folder.", layout: "screen-only", shotNote: "deleting the folder" },
  { text: "The app got faster the same afternoon.", layout: "broll-over-voice", shotNote: "the app opening fast" },
  { role: "end", text: "What would you cut?", layout: "face-close" },
];

const PROPOSE = (ids: string[]) => `call compare_pacing ${JSON.stringify({
  reelId: "insp-p23",
  proposals: [
    { title: "Put the end line before Line 3", why: "Their payoff lands at 0:09 of 0:12; yours lands at the very end.", change: { kind: "reorder", lineIds: [ids[0], ids[1], ids[4], ids[2], ids[3]] } },
    { title: "Cut to B-roll over Line 1", why: "Theirs cuts every 1.5 s, yours every 3.6 s.", change: { kind: "layout", lineId: ids[1], layout: "broll-over-voice", shotNote: "B-roll of the settings screen" } },
    { title: "Shorten Line 1", why: "Their hook ends at 1.5 s, yours at 2.5 s.", change: { kind: "text", lineId: ids[1], text: "I cut accounts, pricing, and settings." } },
  ],
})}`;

interface Setup { companion: Companion; runs: AgentRuns; work: string }

async function connect(page: Page, port: number, playbook: unknown[]): Promise<Setup> {
  const work = mkdtempSync(join(tmpdir(), "cobble-p23-"));
  writeFileSync(join(work, "playbook.json"), JSON.stringify(playbook));
  const sessionFile = join(work, "session.json");
  const env = { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: join(work, "playbook.json"), FAKE_AGENT_STREAM_MS: "40", FAKE_AGENT_RESULT_LAST_SAY: "1" };
  const companion = await startCompanion(page, port, { voice: true });
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env });
  await expectPaired(page);
  await runs.check();
  return { companion, runs, work };
}

async function planned(page: Page, playbook: unknown[] = [], trackOnly = false): Promise<Setup & { ids: string[] }> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeMicFallback(page, trackOnly);
  const port = await freePort();
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
  const setup = await connect(page, port, playbook);
  const mcp = setup.companion.mcp("claude-code");
  expect(await mcp.call("set_brief", { story: "I shipped in sixteen days by cutting features", angle: "What I cut", format: "Storytime", hook: "Sixteen days, shipped." })).toMatch(/^Done|Set|Saved|brief/i);
  expect(await mcp.call("plan_set", { lines: LINES })).toMatch(/^Done/);
  expect(await mcp.call("set_brief", { stage: "shots" })).toBeTruthy();
  const plan = await planNow(page);
  return { ...setup, ids: plan.plan.lines.map((l: { id: string }) => l.id) };
}

const shot = async (target: Page | Locator, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await (target as Page).waitForTimeout?.(300);
  await target.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const pane = (page: Page) => page.getByTestId("preview-pane");
const card = (page: Page, lineId: string) => pane(page).locator(`[data-testid="preview-card"][data-line-id="${lineId}"]`);

test("1 and 2: See it as a video, play, read 2 lines into the mic, then a voice reads the rest", async ({ page }) => {
  test.setTimeout(240_000);
  const setup = await planned(page);
  try {
    // Every sound the page hears goes through the stand-in: the first take of line 1 "sounds different".
    await page.evaluate(() => {
      let first = true;
      (globalThis as { __cobbleE2EHear?: (script: string) => string }).__cobbleE2EHear = (script: string) => {
        if (script.startsWith("I cut") && first) { first = false; return "the weather is nice today"; }
        return script;
      };
    });
    await page.getByTestId("see-it-as-a-video").click();
    await expect(pane(page)).toBeVisible();
    await expect(page.getByTestId("script-tab-video")).toHaveAttribute("aria-selected", "true");
    const cards = pane(page).getByTestId("preview-card");
    await expect(cards).toHaveCount(5);
    await expect(pane(page).locator('[data-roll="a"] [data-testid="preview-card"]')).toHaveCount(3);
    await expect(pane(page).locator('[data-roll="b"] [data-testid="preview-card"]')).toHaveCount(2);
    for (const id of setup.ids) await expect(card(page, id)).toHaveAttribute("data-timing", "estimate");
    const vertical = await page.getByTestId("preview-screen").boundingBox();
    expect(vertical!.height).toBeGreaterThan(vertical!.width * 1.6);
    await expect(page.getByTestId("preview-screen").getByTestId("preview-shot-note")).toHaveText("close on my face");

    // Play: the time moves and the caption follows the words.
    await page.getByTestId("preview-play").click();
    await expect(page.getByTestId("preview-caption")).toBeVisible();
    await page.waitForTimeout(1300);
    await page.getByTestId("preview-play").click();
    const time = (await page.getByTestId("preview-time").textContent()) ?? "";
    expect(time.startsWith("0:01") || time.startsWith("0:02")).toBe(true);
    await shot(page, "see-it-as-a-video");

    // Read it out: one line at a time; the mic only after record is pressed.
    const before1 = Number(await card(page, setup.ids[0]).getAttribute("data-seconds"));
    await page.getByTestId("preview-read-it-out").click();
    await expect(page.getByTestId("preview-prompter")).toHaveText("Sixteen days, shipped.");
    expect(await page.evaluate(() => (window as unknown as { __p23Mic: string[] }).__p23Mic.length)).toBe(0);
    await page.getByTestId("preview-record").click();
    await expect(page.getByTestId("preview-stop")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(2600);
    await page.getByTestId("preview-stop").click();
    await expect(card(page, setup.ids[0])).toHaveAttribute("data-timing", "spoken", { timeout: 20_000 });
    const after1 = Number(await card(page, setup.ids[0]).getAttribute("data-seconds"));
    expect(after1).not.toBe(before1);
    // Line 1: the check hears something else → Keep it, or redo? → Redo → record again.
    await expect(page.getByTestId("preview-prompter")).toContainText("I cut accounts");
    await page.getByTestId("preview-record").click();
    await expect(page.getByTestId("preview-stop")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(2600);
    await page.getByTestId("preview-stop").click();
    await expect(page.getByTestId("preview-different")).toContainText("That sounded different from the script. Keep it, or redo?");
    await shot(page, "read-it-out-different");
    await page.getByTestId("preview-redo").click();
    await page.getByTestId("preview-record").click();
    await expect(page.getByTestId("preview-stop")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(2600);
    await page.getByTestId("preview-stop").click();
    await expect(card(page, setup.ids[1])).toHaveAttribute("data-timing", "spoken", { timeout: 20_000 });
    await page.getByTestId("preview-read-close").click();
    console.log("p23 mic answered by:", await page.evaluate(() => (window as unknown as { __p23Mic: string[] }).__p23Mic.join(", ")));
    const plan = await planNow(page);
    expect(Object.keys(plan.radio)).toEqual([setup.ids[0], setup.ids[1]]);
    expect(plan.radio[setup.ids[0]].by).toBe("person");
    expect(plan.voiceOver).toBeUndefined();
    await expect(page.getByTestId("preview-length")).toHaveAttribute("data-spoken", "2");
    // The script header counts the real lengths now.
    const header = Number(await page.getByTestId("preview-length").getAttribute("data-seconds"));
    await expect(page.getByTestId("script-length")).toContainText(String(Math.round(header)));

    // 2: a voice reads the rest (the Mac's own, through the bridge; no network).
    await page.getByTestId("preview-more").click();
    await expect(page.getByTestId("preview-voice")).toHaveCount(3, { timeout: 15_000 });
    await page.getByTestId("preview-voice").nth(1).click();
    await expect(page.getByTestId("preview-read-rest")).toHaveText(/Read the rest \(3\)/);
    await page.getByTestId("preview-read-rest").click();
    for (const id of setup.ids.slice(2)) await expect(card(page, id)).toHaveAttribute("data-timing", "spoken", { timeout: 30_000 });
    const voiced = await planNow(page);
    expect(voiced.radio[setup.ids[4]].by).toBe("voice");
    await expect(page.getByTestId("preview-length")).toHaveAttribute("data-spoken", "5");
    await expect(page.getByTestId("preview-voice-over")).not.toBeChecked();
    // The radio edit never went into the library.
    const media = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.mediaLibrary.items.length);
    expect(media).toBe(0);
    await shot(page, "voice-read-the-rest");
  } finally {
    await setup.companion.close();
  }
});

/**
 * Prompt 25, part 0: the same with no stand-in. The app's own in-browser Whisper hears the recordings (it downloads its
 * model, so this runs only with COBBLE_REAL_WHISPER=1). The speech is the Mac's `say` through the generated track.
 */
test("real Whisper: a line read right is kept, other words ask Keep it, or redo?, and the redo is heard right", async ({ page }) => {
  test.skip(!process.env.COBBLE_REAL_WHISPER, "needs COBBLE_REAL_WHISPER=1 (downloads the speech model)");
  test.setTimeout(900_000);
  const line2 = join(MIC_DIR, "line2.wav");
  execFileSync("say", ["-o", line2, "--file-format=WAVE", "--data-format=LEI16@48000", `${LINES[1].text} [[slnc 1200]]`]);
  const setup = await planned(page, [], true);
  const record = async (ms: number) => {
    await page.getByTestId("preview-record").click();
    await expect(page.getByTestId("preview-stop")).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(ms);
    await page.getByTestId("preview-stop").click();
  };
  try {
    await page.getByTestId("see-it-as-a-video").click();
    await page.getByTestId("preview-read-it-out").click();
    await expect(page.getByTestId("preview-prompter")).toHaveText("Sixteen days, shipped.");
    const from = Date.now();
    await record(2400);
    await expect(card(page, setup.ids[0])).toHaveAttribute("data-timing", "spoken", { timeout: 600_000 });
    const first = (await planNow(page)).radio[setup.ids[0]];
    console.log(`WHISPER line 1 heard "${first.heard}" (${((Date.now() - from) / 1000).toFixed(1)} s with the model's download)`);
    expect(first.heard, "Whisper ran").toBeTruthy();
    expect(first.kept).toBeFalsy();
    // Line 2: the speaker says line 1 again. Whisper hears it, and it is not the script.
    await expect(page.getByTestId("preview-prompter")).toContainText("I cut accounts");
    await record(2400);
    await expect(page.getByTestId("preview-different")).toContainText("Keep it, or redo?", { timeout: 60_000 });
    console.log("WHISPER wrong words:", (await page.getByTestId("preview-different").innerText()).replace(/\n+/g, " | "));
    await expect(card(page, setup.ids[1])).toHaveAttribute("data-timing", "estimate");
    // Redo, with the right words.
    await page.evaluate((b64) => (window as unknown as { __p23Say: (b: string) => void }).__p23Say(b64), pcmOf(line2));
    await page.getByTestId("preview-redo").click();
    await record(4600);
    await expect.poll(async () => (await page.getByTestId("preview-different").count()) || (await card(page, setup.ids[1]).getAttribute("data-timing")) === "spoken", { timeout: 60_000 }).toBeTruthy();
    if (await page.getByTestId("preview-different").count()) console.log("WHISPER redo:", await page.getByTestId("preview-different").innerText());
    await expect(card(page, setup.ids[1])).toHaveAttribute("data-timing", "spoken", { timeout: 60_000 });
    const second = (await planNow(page)).radio[setup.ids[1]];
    console.log(`WHISPER line 2 heard "${second.heard}", ${second.seconds} s; mic: ${await page.evaluate(() => (window as unknown as { __p23Mic: string[] }).__p23Mic.join(", "))}`);
    expect(second.kept).toBeFalsy();
  } finally {
    await setup.companion.close();
  }
});

test("3: compare with a studied reel, Match its pacing, accept 1 of 3", async ({ page }) => {
  test.setTimeout(180_000);
  let ids: string[] = [];
  const playbook: unknown[] = [];
  const setup = await planned(page, playbook);
  ids = setup.ids;
  // The stand-in's reply to "Match its pacing", now the line ids are known.
  writeFileSync(join(setup.work, "playbook.json"), JSON.stringify([{ match: "Match the pacing of the studied reel", commands: ['call compare_pacing {"reelId":"insp-p23"}', PROPOSE(ids), "say Three changes are up. Accept the ones you want."] }]));
  try {
    await page.evaluate(async () => {
      const { useInspirationStore } = await import("/src/stores/inspiration-store.ts" as string);
      useInspirationStore.setState({ items: [{
        id: "insp-p23", kind: "video", name: "The hire nobody warns you about", note: "", addedAt: 1, status: "ready", notes: [], edited: [],
        url: "https://www.instagram.com/reel/P23/",
        card: { hook: "bold-claim", hookLine: "Nobody tells you this", lengthSeconds: 12 },
        source: { platform: "instagram", code: "P23", url: "https://www.instagram.com/reel/P23/", handle: "someone", name: "The hire", views: null, likes: null, comments: null, postedAt: null, thumb: "", cutTimes: [1.5, 3, 4.5, 6, 7.5, 9, 10.5] },
        transcript: "Nobody tells you this. The first hire is the hardest one. Here is why it matters. Hire slow.",
        breakdown: { hook: "a bold claim", format: "talking head", pace: "a cut every 1.5 s", captions: "big words", roll: "screens", length: "12 s", payoff: "Lands at 0:09 with the rule.", numbers: "", whyItWorked: "a guess" },
      }] });
    });
    // From the reel card: Compare with my plan.
    await page.getByTestId("script-tab-inspiration").click();
    await page.getByTestId("insp-compare").click();
    await expect(pane(page)).toBeVisible();
    await expect(page.getByTestId("preview-reel")).toBeVisible();
    await expect(page.getByTestId("preview-reel-beat")).toHaveCount(8);
    await expect(page.getByTestId("preview-reel-beat").first()).toHaveAttribute("data-kind", "hook");
    await expect(page.getByTestId("preview-pacing-numbers")).toContainText("cuts every 1.5 s, yours ");
    await expect(page.getByTestId("preview-pacing-numbers")).toContainText("Payoff at 0:09, yours ");
    expect(await page.getByTestId("preview-pacing-links").locator("line").count()).toBeGreaterThanOrEqual(3);
    await shot(page, "compare-with-reel");

    await page.getByTestId("preview-match-pacing").click();
    const proposals = page.getByTestId("preview-proposal");
    await expect(proposals).toHaveCount(3, { timeout: 60_000 });
    for (const p of await proposals.all()) await expect(p).toHaveAttribute("data-status", "open");
    const order = (await planNow(page)).plan.lines.map((l: { id: string }) => l.id);
    expect(order).toEqual(ids);
    await proposals.nth(1).getByTestId("preview-accept").click();
    await expect(proposals.nth(1)).toHaveAttribute("data-status", "accepted");
    const after = await planNow(page);
    expect(after.plan.lines.find((l: { id: string }) => l.id === ids[1]).layout).toBe("broll-over-voice");
    expect(after.plan.lines.map((l: { id: string }) => l.id)).toEqual(ids);
    expect(after.plan.lines.find((l: { id: string }) => l.id === ids[1]).text).toBe(LINES[1].text);
    await expect(proposals.nth(0)).toHaveAttribute("data-status", "open");
    await expect(proposals.nth(2)).toHaveAttribute("data-status", "open");
    await shot(page, "match-its-pacing");
  } finally {
    await setup.companion.close();
  }
});

test("4: Ready to edit on the generated shoot: clips fill their placeholders, 1 Still to film, Check the cut lists it, export", async ({ page }) => {
  test.setTimeout(300_000);
  const shoot = makeShoot();
  await openShoot(page, shoot);
  // The plan was seen as a video before filming.
  const timeline = await page.evaluate(async () => {
    const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
    await runPlanActions("See it as a video", [planAction("plan/setState", { patch: { preview: { at: Date.now() } } })]);
    const { currentPlaceholderTimeline } = await import("/src/video-plan/preview.ts" as string);
    return currentPlaceholderTimeline();
  });
  await buildCut(page);
  const cut = await page.evaluate(() => {
    const project = (window as unknown as Hook).__openreelE2E.project.getState().project;
    const clips = project.timeline.tracks.flatMap((t: { clips: unknown[] }) => t.clips) as Array<{ startTime: number; duration: number; metadata?: Record<string, unknown> }>;
    const speech = clips.filter((c) => c.metadata?.planPart === "speech").map((c) => ({ id: c.metadata?.planLineId as string, start: c.startTime, end: c.startTime + c.duration, layout: c.metadata?.planLayout }));
    const markers = (project.timeline.markers ?? []).map((m: { time: number; duration?: number; label: string }) => ({ time: m.time, duration: m.duration ?? 0, label: m.label }));
    return { speech, markers };
  });
  // The filmed lines, in plan order, trimmed to their words; line 5 (label 4) kept as a placeholder.
  const order = [...new Set(cut.speech.sort((a: { start: number }, b: { start: number }) => a.start - b.start).map((s: { id: string }) => s.id))];
  expect(order).toEqual(["L1", "L2", "L3", "L4", "L6"]);
  const still = cut.markers.filter((m: { label: string }) => m.label.startsWith("Still to film"));
  expect(still).toHaveLength(1);
  expect(still[0].label).toBe("Still to film · Line 4");
  const card = timeline.cards.find((c: { lineId: string }) => c.lineId === "L5");
  expect(still[0].duration).toBeCloseTo(card.seconds, 1);
  const l4 = cut.speech.filter((s: { id: string }) => s.id === "L4").sort((a: { end: number }, b: { end: number }) => b.end - a.end)[0];
  const l6 = cut.speech.filter((s: { id: string }) => s.id === "L6").sort((a: { start: number }, b: { start: number }) => a.start - b.start)[0];
  expect(still[0].time).toBeGreaterThanOrEqual(l4.end - 0.05);
  expect(l6.start).toBeGreaterThanOrEqual(still[0].time + still[0].duration - 0.05);

  // Check the cut: the missing line, with the moment.
  await page.getByTestId("plan-check-button").click();
  const panel = page.getByTestId("plan-check-panel");
  await expect(panel).toContainText(/Still to film, at 0:\d\d\./);
  await shot(page, "check-the-cut-still-to-film");

  // Export: the cut, as an MP4, with the hole kept.
  const exported = await page.evaluate(async () => {
    const { exportProjectMp4 } = await import("/src/agent-bridge/export-mp4.ts" as string);
    const project = (window as unknown as Hook).__openreelE2E.project.getState().project;
    const { blob } = await exportProjectMp4(project, { width: 540, height: 960 });
    return blob.size;
  });
  expect(exported).toBeGreaterThan(20_000);
});

test("5: a draft export before filming", async ({ page }) => {
  test.setTimeout(240_000);
  const setup = await planned(page);
  try {
    await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      useProjectStore.getState().renameProject?.("Sixteen days");
      if (useProjectStore.getState().project.name !== "Sixteen days") useProjectStore.setState((s: { project: object }) => ({ project: { ...s.project, name: "Sixteen days" } }));
    });
    await page.getByTestId("see-it-as-a-video").click();
    // One line read by a voice, so the draft has a voice under it.
    await page.getByTestId("preview-more").click();
    await expect(page.getByTestId("preview-voice")).toHaveCount(3, { timeout: 15_000 });
    await page.getByTestId("preview-read-rest").click();
    await expect(page.getByTestId("preview-length")).toHaveAttribute("data-spoken", "5", { timeout: 60_000 });
    const seconds = Number(await page.getByTestId("preview-length").getAttribute("data-seconds"));
    const download = page.waitForEvent("download", { timeout: 120_000 });
    await page.getByTestId("preview-export-draft").click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("Sixteen days (draft).mp4");
    const path = join(setup.work, "draft.mp4");
    await file.saveAs(path);
    expect(statSync(path).size).toBeGreaterThan(20_000);
    const probe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type:format=duration", "-of", "json", path]).toString();
    const info = JSON.parse(probe) as { streams: Array<{ codec_type: string }>; format: { duration: string } };
    expect(info.streams.map((s) => s.codec_type).sort()).toEqual(["audio", "video"]);
    expect(Math.abs(Number(info.format.duration) - seconds)).toBeLessThan(0.6);
    await expect(page.getByTestId("preview-draft-done")).toContainText("Sixteen days (draft).mp4");
    // Nothing went into the project.
    const media = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.mediaLibrary.items.length);
    expect(media).toBe(0);
  } finally {
    await setup.companion.close();
  }
});
