import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort, readBridgeToken } from "./cobble-bridge";

/**
 * Prompt 31, part 5: a video made from real clips the way a person makes it, with their own signed-in `claude`. Run by
 * hand, never in the suite. Nothing it reads or makes stays in the repo, and nothing on the timeline is set by hand.
 *   COBBLE_REAL_JOB    a JSON file: { name, clips: "list.txt", words: "words.json", plan: "the pasted plan",
 *                      (without words Cobble listens itself, as it does for a person)
 *                      asks?: ["said in the chat after the cut", …], exportTo: "/abs/video.mp4", fps?,
 *                      taste?: ["slower", …] what they told Cobble they always want, reel?: "/abs/reel.mp4" whose pacing they match }
 *   COBBLE_REAL_OUT    a folder outside the repo for the log
 */
const { COBBLE_REAL_JOB: JOB, COBBLE_REAL_OUT: OUT } = process.env;
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("../../../", import.meta.url));
test.skip(!JOB || !OUT, "needs COBBLE_REAL_JOB and COBBLE_REAL_OUT");
interface Job { name: string; clips: string; words?: string; plan: string; asks?: string[]; exportTo?: string; fps?: number; taste?: string[]; reel?: string }
type Heard = Array<{ text: string; start: number; end: number }>;
const outside = (path: string) => { const inside = relative(resolve(REPO), resolve(path)); return inside.startsWith("..") || isAbsolute(inside); };

/** The words were heard outside the repo, so the run doesn't wait on the browser's own listening: asked for a clip's words, the app gets them at once. */
const knowWords = (page: Page, words: Record<string, Heard>) => page.evaluate(async (all) => {
  const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
  const store = getSourceTranscriptStore();
  const give = async (item: { id: string; name: string }) => {
    const list = all[item.name] ?? [];
    return store.getState().adopt(item, list.length ? [{ id: `cue-${item.id}`, text: list.map((w) => w.text).join(" "), startTime: list[0].start, endTime: list[list.length - 1].end, words: list.map((w) => ({ text: w.text, startTime: w.start, endTime: w.end })) }] : [], "whisper.cpp");
  };
  store.setState({ transcribe: give });
}, words);

test("make a video from real clips", async ({ baseURL }) => {
  test.setTimeout(60 * 60_000);
  const job = JSON.parse(readFileSync(JOB!, "utf8")) as Job;
  expect(outside(OUT!) && (!job.exportTo || outside(job.exportTo)), "everything goes outside the repo").toBe(true);
  mkdirSync(OUT!, { recursive: true });
  const files = readFileSync(job.clips, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  const words = job.words ? JSON.parse(readFileSync(job.words, "utf8")) as Record<string, Heard> : null;
  const result: Record<string, unknown> = { name: job.name, clips: files.length };
  const log = () => writeFileSync(join(OUT!, `${job.name}.json`), JSON.stringify(result, null, 2));
  const work = mkdtempSync(join(tmpdir(), "cobble-real-make-"));
  // The browser keeps a copy of every clip in here, so it goes as soon as the run ends. Only the shot log, which is text,
  // stays for the next run: it is made once, as it is for a person.
  const profile = join(OUT!, "profile"), shotsFile = join(OUT!, "shots-kept.json");
  rmSync(profile, { recursive: true, force: true });
  const context = await chromium.launchPersistentContext(profile, { baseURL, acceptDownloads: true, viewport: { width: 1440, height: 900 }, channel: test.info().project.use.channel, args: test.info().project.use.launchOptions?.args });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log("page error:", error.message.slice(0, 200)));
  page.on("console", (message) => { if (/^\[(p31|cobble)\]/.test(message.text())) console.log(message.text()); });
  const port = await freePort();
  if (existsSync(shotsFile)) await page.addInitScript((shots) => { for (const [key, value] of Object.entries(shots)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value); }, JSON.parse(readFileSync(shotsFile, "utf8")) as Record<string, string>);
  await page.addInitScript(() => { localStorage.setItem("openreel-onboarding-complete", "true"); localStorage.setItem("openreel-mograph-tour-complete", "true"); });
  await page.goto(`/?bridgePort=${port}`);
  const token = await readBridgeToken(page, 60_000);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], voice: true });
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(work, "agent"), env: { ...process.env } });
  let blind = 0;
  const start = runs.startBlind.bind(runs);
  const tasks = new Map<string, string>();
  runs.startBlind = async (request) => {
    blind += 1;
    const name = `${job.name}-${String(blind).padStart(2, "0")}-${request.task}`;
    tasks.set(request.runId, name);
    writeFileSync(join(OUT!, `${name}-given.txt`), request.text);
    (request.images ?? []).forEach((image, i) => writeFileSync(join(OUT!, `${name}-${i + 1}.jpg`), Buffer.from(image.data, "base64")));
    console.log(`blind ${request.task}: ${request.text.length} characters, ${request.images?.length ?? 0} pictures`);
    return start(request);
  };
  const heard = runs as unknown as { emit: (runId: string, event: { kind: string; text?: string; name?: string }) => void };
  const emit = heard.emit.bind(runs);
  const chat: string[] = [];
  heard.emit = (runId, event) => {
    const name = tasks.get(runId);
    if (event.kind === "end" && name) { writeFileSync(join(OUT!, `${name}-answer.txt`), event.text ?? ""); console.log(`${name}: answered`); }
    else if (!name) { chat.push(JSON.stringify(event).slice(0, 1200)); writeFileSync(join(OUT!, `${job.name}-chat.jsonl`), chat.join("\n")); }
    emit(runId, event);
  };
  try {
    await expect.poll(() => page.evaluate(async () => (await import("/src/agent-bridge/client.ts" as string)).getBridgeSnapshot().status), { timeout: 20_000 }).toBe("paired");
    await runs.check();
    await page.evaluate(async (model) => { const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string); usePanel.getState().setModel(model); }, MODEL);

    console.log("blocked:", await page.evaluate(async () => (await import("/src/cut-review/first-watch-run.ts" as string)).watchBlocked()));
    if (words) await knowWords(page, words);
    // What they said about an earlier video, kept for every one.
    await page.evaluate(async (keys) => { const { keepTaste } = await import("/src/services/style/taste-lines.ts" as string); for (const key of keys) keepTaste(key, "an earlier video"); }, job.taste ?? []);
    let reelId = "";
    if (job.reel) {
      // A reel on their board, read on this computer.
      await page.evaluate(() => { const input = document.createElement("input"); input.type = "file"; input.id = "p31-reel"; document.body.append(input); });
      await page.locator("#p31-reel").setInputFiles(job.reel);
      const read = await page.evaluate(async () => {
        const { addInspirationVideo } = await import("/src/services/inspiration/read-inspiration.ts" as string);
        const { useInspirationStore } = await import("/src/stores/inspiration-store.ts" as string);
        const id = await addInspirationVideo((document.getElementById("p31-reel") as HTMLInputElement).files![0]);
        const item = useInspirationStore.getState().items.find((one: { id: string }) => one.id === id);
        return { id, status: item.status as string, card: item.card && { cutsPerMinute: item.card.cutsPerMinute, broll: item.card.broll, lengthSeconds: item.card.lengthSeconds } };
      });
      console.log("the reel:", JSON.stringify(read));
      result.reel = read;
      reelId = read.id;
    }
    const t0 = Date.now();
    await page.getByTestId("home-new-video").click();
    await page.getByTestId("nv-files").setInputFiles(files);
    await expect.poll(async () => page.evaluate(async () => (await import("/src/stores/project-store.ts" as string)).useProjectStore.getState().project.mediaLibrary.items.length), { timeout: 10 * 60_000, intervals: [400] }).toBe(files.length);
    result.importSeconds = (Date.now() - t0) / 1000;
    await expect.poll(async () => (await page.getByTestId("nv-clip-status").allTextContents()).filter((s) => /Transcrib(ing)|Waiting|Getting ready/.test(s)).length, { timeout: words ? 120_000 : 45 * 60_000, intervals: [500] }).toBe(0);
    result.heardSeconds = (Date.now() - t0) / 1000;
    if (!words) writeFileSync(join(OUT!, "words-heard.json"), JSON.stringify(await page.evaluate(async () => {
      const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { entries } = getSourceTranscriptStore().getState();
      return Object.fromEntries(useProjectStore.getState().project.mediaLibrary.items.map((item: { id: string; name: string }) => [item.name, (entries[item.id]?.transcript?.words ?? []).map((word: Heard[number]) => ({ text: word.text, start: word.start, end: word.end }))]));
    })));
    await page.getByTestId("nv-paste").fill(job.plan);
    const t1 = Date.now();
    await page.getByTestId("nv-continue").click();
    await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("plan-counts")).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(3_000);
    if (reelId) console.log("its pacing:", JSON.stringify(result.pacing = await page.evaluate(async (id) => {
      // "Match its pacing", and yes to what doesn't change their words or their order.
      const { proposePacing, acceptProposal } = await import("/src/video-plan/pacing.ts" as string);
      const made = await proposePacing(id);
      if (!made.ok) return made.error;
      const done = [];
      for (const one of made.proposals) if (one.change.kind === "layout") done.push([one.title, await acceptProposal(one.id)]);
      return { proposed: made.proposals.map((one: { title: string }) => one.title), done };
    }, reelId)));
    await page.getByTestId("plan-make-cut").click();
    await expect(page.getByTestId("cut-screen")).toBeVisible();
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      if (await page.getByTestId("cut-open").isVisible().catch(() => false)) break;
      const question = page.getByTestId("cut-question");
      if (await question.isVisible().catch(() => false)) { await question.locator("button[data-primary]").first().click(); await page.waitForTimeout(300); continue; }
      if (await page.getByRole("alert").isVisible().catch(() => false)) throw new Error(`the build stopped: ${await page.getByRole("alert").textContent()}`);
      await page.waitForTimeout(250);
    }
    result.cutSeconds = (Date.now() - t1) / 1000;
    result.clipsToCutSeconds = (Date.now() - t0) / 1000;
    await page.getByTestId("cut-open").click();
    await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => page.evaluate(async () => Boolean((await import("/src/stores/engine-store.ts" as string)).useEngineStore.getState().getVideoEngine())), { timeout: 60_000 }).toBe(true);
    result.shots = await page.evaluate(async () => {
      const { useShots, shotLogs } = await import("/src/services/shots/shot-log.ts" as string);
      const { useVisualRun } = await import("/src/services/shots/visual-plan.ts" as string);
     
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { project } = useProjectStore.getState();
      const { watchBlocked } = await import("/src/cut-review/first-watch-run.ts" as string);
      const { visualFacts } = await import("/src/services/shots/visual-plan.ts" as string);
      return { blocked: watchBlocked(), facts: Object.keys(visualFacts(project)?.shots ?? {}).length, spent: useShots.getState().spent, visual: useVisualRun.getState(), log: Object.values(shotLogs(project)) };
    });
    log();
    console.log("shots:", JSON.stringify({ ...(result.shots as object), log: undefined }));
    // Whatever Cobble does by itself after the cut, and then what the person says.
    const quiet = async () => {
      let still = 0;
      const until = Date.now() + 15 * 60_000;
      while (Date.now() < until && still < 8) {
        const busy = await page.evaluate(async () => {
          const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
          const auto = await import("/src/cut-review/auto-look.ts" as string).catch(() => null);
          return Boolean(usePanel.getState().running() || auto?.looking?.());
        });
        still = busy ? 0 : still + 1;
        await page.waitForTimeout(1_000);
      }
    };
    await quiet();
    for (const ask of job.asks ?? []) {
      const sent = await page.evaluate(async (text) => (await import("/src/agent-bridge/agent-panel.ts" as string)).usePanel.getState().send(text), ask);
      console.log(`asked: ${ask} (${sent})`);
      await quiet();
    }
    const state = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { measureLook } = await import("/src/cut-review/look.ts" as string);
      const { project } = useProjectStore.getState();
      const names = new Map(project.mediaLibrary.items.map((item: { id: string; name: string }) => [item.id, item.name]));
      const { numbers, findings, input } = await measureLook(project);
      const { facesOver } = await import("/src/services/faces/faces-over.ts" as string);
      return {
        words: input.words, captions: input.captions, cues: project.timeline.subtitles?.map((cue: { cueSettings?: unknown }) => cue.cueSettings), faces: await facesOver(project, 0, input.seconds),
        numbers, findings: findings.map((item: { at: number; end?: number; text: string }) => `${item.at}-${item.end ?? ""} ${item.text}`), shots: input.shots, texts: input.texts,
        visuals: project.videoPlan?.visuals, matches: project.videoPlan?.matches, autoChanges: project.videoPlan?.autoChanges.map((item: { text: string }) => item.text), settings: project.settings,
        clips: project.timeline.tracks.flatMap((track: { name: string; clips: Array<Record<string, never>> }) => track.clips.map((clip) => ({ track: track.name, file: names.get(clip.mediaId), at: clip.startTime, seconds: clip.duration, from: clip.inPoint, transform: clip.transform, keys: (clip.keyframes as unknown[])?.length, grade: Boolean(clip.colorGrading), part: (clip.metadata as Record<string, unknown> | undefined)?.planPart }))),
        overlays: project.codeOverlays, texts2: project.textClips,
      };
    });
    result.cut = state;
    console.log(JSON.stringify(state.numbers));
    for (const finding of state.findings) console.log(`  ${finding}`);
    log();
    if (job.exportTo) {
      const from = Date.now();
      const downloading = page.waitForEvent("download", { timeout: 20 * 60_000 });
      await page.evaluate(async (fps) => {
        const { exportProjectMp4 } = await import("/src/agent-bridge/export-mp4.ts" as string);
        const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
        const { blob, overlayErrors } = await exportProjectMp4(useProjectStore.getState().project, { frameRate: fps, bitrate: 14_000 });
        if (overlayErrors.length) console.log("[p31]", overlayErrors.join("; "));
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "video.mp4";
        link.click();
      }, job.fps ?? 30);
      const saved = await downloading;
      mkdirSync(dirname(job.exportTo), { recursive: true });
      copyFileSync(await saved.path(), job.exportTo);
      result.exportSeconds = (Date.now() - from) / 1000;
      console.log(`exported ${basename(job.exportTo)} in ${Math.round((Date.now() - from) / 1000)} s`);
    }
  } finally {
    log();
    runs.stopAll();
    const shots = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith("cobble-shots-")))).catch(() => null);
    if (shots) writeFileSync(shotsFile, JSON.stringify(shots));
    await context.close().catch(() => undefined);
    rmSync(profile, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
    await Promise.race([http.close(), new Promise((done) => setTimeout(done, 1_000))]);
  }
});
