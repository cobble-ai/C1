import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { SpeechEngine } from "../../../packages/agent-bridge/src/speech-engine";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort } from "./cobble-bridge";
import { checkHosts, recordHosts } from "./host-audit";
import { adoptManifestWords, checkLayout, frameShares, HEARD_KEYS, placedLines, planShoot, REPO, transcriptStates, type PlanShoot } from "./plan-flow-lib";
import { openFinding, showAllFindings } from "./check-kit";
import { openBlank } from "./home-doors";

/**
 * Prompt 11, part 10: the whole thing, end to end, in a real browser, on the generated plan shoot
 * (eval/make-plan-shoot.mjs, answer key eval/plan-shoot/key.json).
 *
 *  1. Home → New video → drop the clips → paste the plan → the plan view (statuses as the key) → Pick one → Make the
 *     cut → answer the question → the editor (Plan tab and plan row) → the plan check (expected items) → Use the plan
 *     on one item → export → Part 6's export check (a frame per line by its pixels, and the export heard in order).
 *  2. The same, started from scripting: the plan written in the script doc → the shot checklist → Home's Add clips →
 *     New video with My script → the rest as above.
 *
 * Words: by default each talking clip's words come from the shoot's manifest through the transcript store's own path
 * (`adopt`), as the other plan specs do, because the speech model is heavy. COBBLE_PLAN_FLOW_WHISPER=1 runs flow 1 once
 * more with real on-device transcription instead: a companion started here with the whisper.cpp speech engine at
 * COBBLE_SPEECH_ROOT (else the repo), the page's own transcription going through it. The export is always listened to
 * with that engine when it is ready; without it that check is marked NOT TESTED.
 *
 * Timing (item 5): from pressing Continue to "Open the cut" showing, once transcripts are done; printed and attached.
 */

const SPEECH_ROOT = (process.env.COBBLE_SPEECH_ROOT ?? REPO).replace(/\/$/, "");

type Words = "manifest" | "whisper";
interface Timing { continueToPlan: number; planToMakeCut: number; buildToQuestion: number; answerToOpen: number; continueToOpen: number; transcribeSeconds?: number }

const rowStatuses = (page: Page) => page.getByTestId("plan-row").evaluateAll((rows) => rows.map((r) => [r.getAttribute("data-line-id"), r.getAttribute("data-status")]));
const planRow = (page: Page, lineId: string) => page.locator(`[data-testid="plan-row"][data-line-id="${lineId}"]`);

async function home(page: Page, port: number): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    // The page's own transcription goes to the companion only: in "manifest" runs there is none on the port, so it
    // ends at once (no browser model download); in "whisper" runs it is the test's companion with whisper.cpp.
    localStorage.setItem("cobble-transcribe-engine", "companion");
  });
  await page.goto(`/?bridgePort=${port}`);
}

/** A companion on `port` with the page's token and the speech engine: what `pnpm cobble` would run. */
async function speechCompanion(page: Page, port: number) {
  const token = await page.evaluate(async () => {
    const { getBridgeSnapshot } = await import("/src/agent-bridge/client.ts" as string);
    return getBridgeSnapshot().token as string;
  });
  expect(token.length).toBeGreaterThan(10);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const speech = new SpeechEngine({ root: SPEECH_ROOT });
  const status = speech.status();
  if (!status.ready) throw new Error(`The speech engine is not ready at ${SPEECH_ROOT}: ${status.problem ?? "no model"}`);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], speech });
  return { close: async () => { speech.download.stop(); await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]); } };
}

/** Drop the shoot on the New video screen and wait for its words (adopted, or transcribed here). Returns seconds spent transcribing. */
async function addClips(page: Page, shoot: PlanShoot, words: Words): Promise<number | undefined> {
  const started = Date.now();
  await page.getByTestId("nv-files").setInputFiles(shoot.files);
  await expect(page.getByTestId("nv-clip")).toHaveCount(shoot.files.length, { timeout: 180_000 });
  if (words === "manifest") {
    await adoptManifestWords(page, shoot);
    return undefined;
  }
  const talking = Object.entries(shoot.manifest.clips).filter(([, c]) => c.kind === "talking").map(([file]) => file);
  await expect.poll(async () => {
    const states = await transcriptStates(page);
    return talking.filter((name) => states[name] !== "ready").map((name) => `${name}:${states[name]}`);
  }, { timeout: 15 * 60_000, intervals: [2_000] }).toEqual([]);
  const seconds = (Date.now() - started) / 1000;
  // The words came from whisper.cpp on this computer (the browser's model is switched off by the engine setting).
  const done = await page.evaluate(async () => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    return Object.values(getSourceTranscriptStore().getState().entries as Record<string, { status: string; done?: string }>).filter((e) => e.status === "ready").map((e) => e.done ?? "");
  });
  expect(done.length).toBe(talking.length);
  for (const line of done) expect(line).toMatch(/on this computer/);
  console.log(`[plan-flow] transcribed ${talking.length} clips in ${seconds.toFixed(1)} s: ${done[0]}`);
  return seconds;
}

/**
 * Every clip's kind as Cobble tagged it, once each is decided; a tag that differs from the key is changed with the
 * clip's own kind menu, as a person would. Returns Cobble's tags and the re-tags.
 */
async function settleKinds(page: Page, shoot: PlanShoot): Promise<{ cobble: Record<string, string>; retagged: string[] }> {
  const read = () => page.getByTestId("nv-clip").evaluateAll((rows) => rows.map((row) => [row.querySelector("strong")?.textContent ?? "", row.getAttribute("data-kind") ?? ""] as [string, string]));
  await expect.poll(async () => (await read()).filter(([, kind]) => !["talking", "screen", "broll"].includes(kind)).length, { timeout: 30_000 }).toBe(0);
  const cobble = Object.fromEntries(await read());
  const retagged: string[] = [];
  for (const clip of shoot.key.clips) {
    if (cobble[clip.file] === clip.kind) continue;
    retagged.push(`${clip.file}: ${cobble[clip.file]} → ${clip.kind}`);
    const row = page.getByTestId("nv-clip").filter({ hasText: clip.file });
    await row.getByTestId("nv-kind").selectOption(clip.kind);
    await expect(row.getByTestId("nv-kind")).toHaveAttribute("data-person", "true");
  }
  await expect.poll(read).toEqual(shoot.key.clips.map((c) => [c.file, c.kind]));
  if (retagged.length) console.log(`[plan-flow] re-tagged by hand: ${retagged.join("; ")}`);
  return { cobble, retagged };
}

/** Continue → plan view → Pick one → Make the cut → the question → Open the cut → the editor's plan → the check → Use the plan → export → its check. */
async function fromContinue(page: Page, shoot: PlanShoot, info: TestInfo, label: string, kinds: Awaited<ReturnType<typeof settleKinds>>, transcribeSeconds?: number): Promise<void> {
  const { key } = shoot;
  const results: Record<string, unknown> = { label, kinds };
  const t0 = Date.now();

  // ---- The plan view: the key's statuses, pictures and unused clip ------------------------------------------------
  await page.getByTestId("nv-continue").click();
  await expect(page.getByTestId("plan-screen")).toBeVisible({ timeout: 30_000 });
  if (label === "sid" && process.env.COBBLE_SID_SHOTS) {
    await expect.poll(() => rowStatuses(page), { timeout: 60_000 }).toHaveLength(key.plan.length);
    await page.screenshot({ path: join(process.env.COBBLE_SID_SHOTS, "plan.png") });
  }
  // The plan's own line ids (made when it was pasted or written), by the key's: the lines are in the key's order.
  const actual = await page.evaluate(() => (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.videoPlan.plan.lines.map((l: { id: string; text: string }) => ({ id: l.id, text: l.text })) as Array<{ id: string; text: string }>);
  expect(actual.map((l) => l.text)).toEqual(key.plan.map((l) => l.text));
  const ids: Record<string, string> = Object.fromEntries(key.plan.map((l, i) => [l.id, actual[i].id]));
  const idOf = (keyId: string) => ids[keyId];
  await expect.poll(() => rowStatuses(page), { timeout: 60_000 }).toEqual(key.expected.map((e) => [idOf(e.line), e.status]));
  const tPlan = Date.now();
  for (const e of key.expected.filter((x) => x.pictureStatus)) {
    await expect(planRow(page, idOf(e.line)).getByTestId("plan-picture")).toHaveAttribute("data-status", e.pictureStatus!);
  }
  await expect(page.getByTestId("plan-unused-clip")).toHaveCount(key.unused.length);
  await expect(page.getByTestId("plan-unused")).toContainText(key.unused[0]);

  // ---- Pick one: the key's keeper for line 1 is in talk-01 ---------------------------------------------------------
  const choose = key.expected.find((e) => e.status === "choose")!;
  const choices = planRow(page, idOf(choose.line)).getByTestId("plan-choice");
  await expect(choices).toHaveCount(2);
  await choices.filter({ hasText: "talk-01.mp4" }).click();
  await expect(planRow(page, idOf(choose.line))).toHaveAttribute("data-status", "matched");
  const chosen = await page.evaluate(async (lineId) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const project = useProjectStore.getState().project;
    const match = project.videoPlan.matches.find((m: { lineId: string }) => m.lineId === lineId);
    return { by: match.chosenBy, media: project.mediaLibrary.items.find((i: { id: string }) => i.id === match.speech.mediaId)?.name };
  }, idOf(choose.line));
  expect(chosen).toEqual({ by: "person", media: "talk-01.mp4" });

  // ---- The whole B-roll for line 4 -----------------------------------------------------------------------------
  // The matcher gives a picture exactly its line's length (Part 5's rule), so on this shoot the build would ask nothing.
  // No screen lets a person give a picture a longer stretch (the picker, a drop and plan_choose_clip all trim it to
  // the line), so it is set through the plan's own action, one undo step, as the person's choice: the 9 s B-roll under
  // the 4 s line, which the build must ask about (Part 6's picture-length question).
  const brollLine = idOf(key.plan.find((l) => l.layout === "broll-over-voice")!.id);
  const widened = await page.evaluate(async (lineId) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
    const project = useProjectStore.getState().project;
    const match = project.videoPlan.matches.find((m: { lineId: string }) => m.lineId === lineId);
    const media = project.mediaLibrary.items.find((i: { id: string }) => i.id === match.picture.mediaId);
    const picture = { mediaId: media.id, sourceIn: 0, sourceOut: media.metadata.duration };
    const result = await runPlanActions("Choose a picture for a line", [planAction("plan/setMatch", { match: { ...match, picture, pictureStatus: "matched", pictureChosenBy: "person" } })]);
    if (!result.success) throw new Error(JSON.stringify(result.error));
    return { name: media.name as string, seconds: media.metadata.duration as number };
  }, brollLine);
  expect(widened.name).toBe("coffee-brewing-broll.mp4");
  await expect(planRow(page, brollLine)).toHaveAttribute("data-status", "matched");

  // ---- Make the cut: every stage ticks, then its question(s) ------------------------------------------------------
  const tMake = Date.now();
  await page.getByTestId("plan-make-cut").click();
  await expect(page.getByTestId("cut-screen")).toBeVisible({ timeout: 30_000 });
  for (const stage of ["match", "pick", "layouts", "captions", "check"]) {
    await expect(page.getByTestId(`cut-stage-${stage}`)).toHaveAttribute("data-state", "done", { timeout: 120_000 });
  }
  const tBuilt = Date.now();
  const questions: Array<{ heading: string; options: string[]; answered: string }> = [];
  for (let guard = 0; guard < 8; guard += 1) {
    const question = page.getByTestId("cut-question");
    const done = page.getByTestId("cut-done");
    await expect(question.or(done).first()).toBeVisible({ timeout: 60_000 });
    if (!(await question.isVisible())) break;
    const heading = ((await question.getByRole("heading").textContent()) ?? "").trim();
    expect(heading.split(/\s+/).length, heading).toBeLessThanOrEqual(14);
    const options = question.locator('[data-testid^="cut-option-"]');
    const ids = await options.evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")!.replace("cut-option-", "")));
    // The first question: a choice that is not the recommended one, so the answer is seen to be taken.
    const pick = questions.length === 0 ? (ids.find((id) => id === "middle") ?? ids[1] ?? ids[0]) : ids[0];
    questions.push({ heading, options: ids, answered: pick });
    await page.getByTestId(`cut-option-${pick}`).click();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toHaveCount(0, { timeout: 60_000 });
  }
  expect(questions.map((q) => q.heading), "the build asks about the long B-roll, once").toEqual([expect.stringMatching(/^The B-roll for line 4 runs [\d.]+ s longer\. Which part\?$/)]);
  const tAnswered = Date.now();
  await expect(page.getByTestId("cut-open")).toBeVisible({ timeout: 60_000 });
  const tOpen = Date.now();
  const timing: Timing = {
    continueToPlan: (tPlan - t0) / 1000,
    planToMakeCut: (tMake - tPlan) / 1000,
    buildToQuestion: (tBuilt - tMake) / 1000,
    answerToOpen: (tOpen - tBuilt) / 1000,
    continueToOpen: (tOpen - t0) / 1000,
    ...(transcribeSeconds !== undefined ? { transcribeSeconds } : {}),
  };
  void tAnswered;
  results.questions = questions;
  results.timing = timing;
  const decisions = await page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    return useProjectStore.getState().project.videoPlan.decisions.map((d: { lineId: string; kind: string; answer?: string; answeredBy?: string }) => ({ lineId: d.lineId, kind: d.kind, answer: d.answer, by: d.answeredBy }));
  });
  expect(decisions.find((d: { answer?: string }) => d.answer === questions[0].answered)?.by).toBe("person");
  results.decisions = decisions;
  console.log(`[plan-flow ${label}] Continue → Open the cut: ${timing.continueToOpen.toFixed(1)} s ${JSON.stringify(timing)}`);
  info.annotations.push({ type: "timing", description: `${label}: Continue → Open the cut ${timing.continueToOpen.toFixed(1)} s (${JSON.stringify(timing)})` });

  // ---- The editor: Plan tab and plan row ------------------------------------------------------------------------
  await page.getByTestId("cut-open").click();
  await expect(page.locator('canvas[aria-label^="Program frame"]')).toBeVisible({ timeout: 60_000 });
  const filmed = key.expected.filter((e) => e.status !== "missing").map((e) => e.line);
  const missing = key.expected.filter((e) => e.status === "missing").map((e) => e.line);
  const placed = await placedLines(page);
  expect(Object.keys(placed.lines).sort()).toEqual(filmed.map(idOf).sort());
  expect(Object.entries(placed.lines).sort((a, b) => a[1].start - b[1].start).map(([id]) => id), "the cut is in the plan's order").toEqual(filmed.map(idOf));
  await page.getByTestId("media-plan").click();
  await expect(page.getByTestId("plan-tab")).toBeVisible();
  for (const id of filmed) await expect(page.getByTestId(`plan-line-${idOf(id)}`)).toHaveAttribute("data-mark", "match");
  for (const id of missing) await expect(page.getByTestId(`plan-line-${idOf(id)}`)).toHaveAttribute("data-mark", "none");
  let n = 0;
  const labels = Object.fromEntries(key.plan.map((line) => [line.id, line.role === "hook" ? "Hook" : line.role === "end" ? "End" : String(++n)]));
  for (const id of filmed) await expect(page.getByTestId(`plan-seg-${idOf(id)}`)).toHaveText(labels[id]);
  for (const id of missing) await expect(page.getByTestId(`plan-seg-${idOf(id)}`)).toHaveCount(0);

  // ---- The plan check: the one open line item is the line never filmed ----------------------------------------------
  await page.getByTestId("plan-check-button").click();
  const panel = page.getByTestId("plan-check-panel");
  await expect(panel).toBeVisible();
  await showAllFindings(page);
  const items = () => panel.getByTestId("check-item").evaluateAll((els) => els.map((el) => ({ id: el.getAttribute("data-item-id"), kind: el.getAttribute("data-kind"), state: el.getAttribute("data-state") })));
  const lineKinds = ["missing", "layout", "text", "clip", "order"];
  const first = await items();
  expect(first.filter((i) => lineKinds.includes(i.kind!) && i.state === "open").map((i) => i.id)).toEqual(missing.map((id) => `missing:${idOf(id)}`));
  results.checkItems = first;
  results.summary = await page.getByTestId("plan-check-summary").textContent();

  // ---- Use the plan on one item: line 4's B-roll taken off by hand, then put back by the plan -----------------------
  const pictureLine = idOf(key.plan.find((l) => l.layout === "broll-over-voice")!.id);
  const lineClips = (lineId: string): Promise<Array<{ id: string; start: number; duration: number; inPoint: number; part?: string }>> => page.evaluate(async (lineId) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    return useProjectStore.getState().project.timeline.tracks.flatMap((t: { clips: Array<{ id: string; startTime: number; duration: number; inPoint: number; metadata?: Record<string, unknown> }> }) => t.clips)
      .filter((c: { metadata?: Record<string, unknown> }) => c.metadata?.planLineId === lineId)
      .map((c: { id: string; startTime: number; duration: number; inPoint: number; metadata?: Record<string, unknown> }) => ({ id: c.id, start: c.startTime, duration: c.duration, inPoint: c.inPoint, part: c.metadata?.planPart }))
      .sort((a: { start: number }, b: { start: number }) => a.start - b.start);
  }, lineId);
  // The answer was taken: the middle of the 9 s B-roll, not its start.
  const middle = (await lineClips(pictureLine)).find((c) => c.part === "picture")!;
  expect(middle.inPoint, "the B-roll starts in its middle").toBeCloseTo((widened.seconds - middle.duration) / 2, 1);
  const others = Object.fromEntries(await Promise.all(filmed.map(idOf).filter((id) => id !== pictureLine).map(async (id) => [id, await lineClips(id)] as const)));
  const removed = (await lineClips(pictureLine)).filter((c) => c.part !== "speech").map((c) => c.id);
  expect(removed.length).toBeGreaterThan(0);
  const error = await page.evaluate(async (clipIds) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const outcome = await useProjectStore.getState().executeAction({ type: "clip/removeBatch", id: `e2e-${Date.now()}`, timestamp: Date.now(), params: { clipIds } });
    return outcome.success ? null : JSON.stringify(outcome.error);
  }, removed);
  expect(error).toBeNull();
  const card = panel.locator(`[data-item-id="layout:${pictureLine}"]`);
  await expect(card).toBeVisible({ timeout: 10_000 });
  await openFinding(card);
  await card.getByTestId("check-plan").click();
  await expect(card).toHaveCount(0, { timeout: 60_000 });
  expect((await lineClips(pictureLine)).some((c) => c.part === "picture")).toBe(true);
  for (const [id, clips] of Object.entries(others)) expect(await lineClips(id), `${id} untouched by Use the plan`).toEqual(clips);
  const after = await items();
  expect(after.filter((i) => lineKinds.includes(i.kind!) && i.state === "open").map((i) => i.id)).toEqual(missing.map((id) => `missing:${idOf(id)}`));
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);

  // ---- Export from the dialog, then Part 6's check: a frame per line by its pixels, and the lines heard in order ----
  await page.getByRole("button", { name: "Export", exact: true }).first().click();
  const exportLine = page.getByTestId("export-plan-line");
  await expect(exportLine).toBeVisible();
  results.exportLine = await exportLine.textContent();
  const exportButton = page.getByRole("button", { name: "Export Video" }).last();
  await expect(exportButton).toBeEnabled();
  const downloading = page.waitForEvent("download", { timeout: 540_000 });
  const exportStarted = Date.now();
  await exportButton.click();
  const dir = mkdtempSync(join(tmpdir(), "cobble-plan-flow-"));
  try {
    const file = join(dir, "export.mp4");
    await (await downloading).saveAs(file);
    results.exportSeconds = (Date.now() - exportStarted) / 1000;
    const cut = await placedLines(page);
    const size = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]).toString().trim();
    expect(size).toBe(`${cut.width},${cut.height}`);
    results.export = size;
    const frames: Record<string, unknown> = {};
    for (const line of key.plan.filter((l) => filmed.includes(l.id))) {
      const span = cut.lines[idOf(line.id)];
      const middle = (span.start + span.end) / 2;
      const shares = frameShares(file, middle, cut.width, cut.height);
      frames[line.id] = { layout: line.layout, at: Number(middle.toFixed(2)), ...shares };
      checkLayout(line.layout, shares);
    }
    results.frames = frames;

    const engine = new SpeechEngine({ root: SPEECH_ROOT });
    const status = engine.status();
    if (!status.ready) {
      results.listened = `NOT TESTED: ${status.problem ?? "the speech engine is not ready"}`;
      info.annotations.push({ type: "NOT TESTED", description: `Listening to the export: ${status.problem ?? "the speech engine is not ready"} (set COBBLE_SPEECH_ROOT to a checkout where pnpm cobble set it up).` });
    } else {
      const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
      const heard = await engine.transcribe(pcm);
      const text = heard.words.map((w: { text: string }) => w.text.toLowerCase().replace(/[^a-z0-9']/g, "")).join(" ");
      results.heard = text;
      const at = filmed.map((id) => text.indexOf(HEARD_KEYS[id]));
      expect(at.every((i) => i >= 0), `every filmed line is heard: ${text}`).toBe(true);
      expect([...at].sort((a, b) => a - b), `in the plan's order: ${text}`).toEqual(at);
      for (const id of missing) expect(text).not.toContain(HEARD_KEYS[id]);
      expect(text, "the unused clip is not in the cut").not.toContain("weather");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const out = info.outputPath(`${label}.json`);
  writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(`[plan-flow ${label}] ${JSON.stringify({ questions: results.questions, summary: results.summary, exportLine: results.exportLine, exportSeconds: results.exportSeconds, heard: results.heard ?? results.listened })}`);
  await info.attach(`${label}.json`, { path: out, contentType: "application/json" });
}

async function flowFromPaste(page: Page, info: TestInfo, words: Words): Promise<void> {
  const shoot = planShoot();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const port = await freePort();
  await home(page, port);
  await page.getByTestId("home-new-video").click();
  await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
  const companion = words === "whisper" ? await speechCompanion(page, port) : null;
  try {
    const transcribeSeconds = await addClips(page, shoot, words);
    const kinds = await settleKinds(page, shoot);
    await page.getByTestId("nv-paste").fill(shoot.planText);
    await expect(page.getByTestId("nv-parse").getByRole("status")).toContainText("Found 6 lines");
    await expect(page.getByTestId("nv-unsure")).toHaveCount(0);
    await fromContinue(page, shoot, info, words === "whisper" ? "paste-whisper" : "paste", kinds, transcribeSeconds);
  } finally {
    await companion?.close();
  }
  expect(errors).toEqual([]);
}

test.describe.configure({ mode: "serial" });

// Which hosts the whole flow contacts. Against the hosted build (wrangler pages dev) only ours may appear.
let hosts = new Set<string>();
test.beforeEach(({ page }) => {
  hosts = recordHosts(page);
});
test.afterEach(({ baseURL }, info) => {
  if (info.status === "skipped") return;
  checkHosts(hosts, new URL(baseURL!).origin, info);
});

test("the whole flow from a pasted plan: New video → plan view → Pick one → Make the cut → editor → check → export", async ({ page }, info) => {
  test.setTimeout(900_000);
  await flowFromPaste(page, info, "manifest");
});

test("the whole flow from a pasted plan with on-device transcription (whisper.cpp)", async ({ page }, info) => {
  test.skip(process.env.COBBLE_PLAN_FLOW_WHISPER !== "1", "opt-in: COBBLE_PLAN_FLOW_WHISPER=1 (and COBBLE_SPEECH_ROOT at a checkout with the speech engine)");
  test.setTimeout(1_800_000);
  await flowFromPaste(page, info, "whisper");
});

test("the whole flow started from scripting: script doc → shot checklist → Add clips → My script → the rest", async ({ page }, info) => {
  test.setTimeout(900_000);
  const shoot = planShoot();
  const { key } = shoot;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const port = await freePort();
  await home(page, port);
  await openBlank(page);
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  const projectId = await page.evaluate(async () => {
    const store = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState();
    await store.forceSave();
    return store.project.id as string;
  });
  await page.evaluate((id) => { location.hash = `#/project/${id}/script`; }, projectId);
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 30_000 });

  // ---- Write the plan in the script doc, line by line, by keyboard -----------------------------------------------
  const rows = page.getByTestId("script-row");
  const lines = () => page.evaluate(() => {
    const plan = (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.videoPlan;
    return (plan?.plan.lines ?? []).map((l: any) => ({ role: l.role, text: l.text, layout: l.layout, note: l.shotNote })) as Array<{ role: string; text: string; layout: string; note?: string }>;
  });
  const body = key.plan.filter((l) => l.role !== "end");
  const end = key.plan.find((l) => l.role === "end")!;
  if (await page.getByTestId("script-write-myself").isVisible().catch(() => false)) await page.getByTestId("script-write-myself").click();
  await page.getByTestId("script-text").first().click();
  await page.keyboard.type(body[0].text);
  for (const line of body.slice(1)) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(line.text);
  }
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await expect(page.getByTestId("script-slash")).toBeVisible();
  await page.getByTestId("script-slash").getByRole("menuitem", { name: "End" }).click();
  await expect.poll(async () => (await lines()).at(-1)?.role).toBe("end");
  await rows.last().getByTestId("script-text").click();
  await page.keyboard.type(end.text);
  await expect.poll(async () => (await lines()).map((l) => [l.role, l.text]), { timeout: 15_000 }).toEqual(key.plan.map((l) => [l.role, l.text]));
  for (const [index, line] of key.plan.entries()) {
    const row = rows.nth(index);
    if ((await row.getByTestId("script-layout").inputValue()) !== line.layout) await row.getByTestId("script-layout").selectOption(line.layout);
    if (line.shotNote) {
      await row.getByTestId("script-note").fill(line.shotNote);
      await row.getByTestId("script-note").press("Enter");
    }
  }
  await expect.poll(async () => (await lines()).map((l) => [l.role, l.text, l.layout, l.note ?? null]), { timeout: 15_000 })
    .toEqual(key.plan.map((l) => [l.role, l.text, l.layout, l.shotNote ?? null]));

  // ---- The shot checklist: grouped by shot, notes in it --------------------------------------------------------------
  await page.getByTestId("script-tab-shots").click();
  const list = page.getByTestId("shot-checklist");
  await expect(list).toBeVisible();
  for (const note of key.plan.filter((l) => l.shotNote).map((l) => l.shotNote!)) await expect(list).toContainText(note);
  const groups = await list.getByTestId("shot-tick").count();
  expect(groups).toBeGreaterThanOrEqual(3);
  await list.getByTestId("shot-tick").first().check();
  await page.getByTestId("script-tab-script").click();
  await page.evaluate(async () => { await (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().forceSave(); });

  // ---- Home: the project with a script and no clips says Add clips; New video opens on My script -----------------------
  await page.evaluate(() => { location.hash = "#/home"; });
  const ready = page.getByTestId("project-card").filter({ has: page.locator('[data-stage="needs-clips"]') }).first();
  await expect(ready).toBeVisible({ timeout: 30_000 });
  await ready.getByTestId("project-more").click();
  await ready.getByTestId("project-add-clips").click();
  await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).hash).toBe(`#/new-video?projectId=${projectId}`);
  await expect(page.getByTestId("nv-tab-script")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("nv-script").locator("li")).toHaveCount(key.plan.length);
  await addClips(page, shoot, "manifest");
  const kinds = await settleKinds(page, shoot);
  await fromContinue(page, shoot, info, "script", kinds);
  const plan = await page.evaluate(() => (window as unknown as { __openreelE2E: { project: { getState(): any } } }).__openreelE2E.project.getState().project.videoPlan.plan);
  expect(plan.source).toBe("written");
  expect(errors).toEqual([]);
});

/**
 * Prompt 12, part 5: the way Sid will use it. Against the hosted build (OPENREEL_E2E_PAGES_DIST, built with
 * VITE_COBBLE_HOSTED=1 and the bridge in dist/bridge) in a fresh browser profile: the setup screen, the bridge
 * downloaded from the site into an empty folder (no repo, no node_modules) and started with the command the screen
 * shows, under Node 22; Connect; the whole plan flow on the generated shoot; then the in-editor agent (the real
 * headless Claude Code on this computer) asked "What doesn't match my plan?". Each step is timed.
 * Opt-in: COBBLE_SID_RUN=1. COBBLE_SID_NODE picks the node (default /usr/local/bin/node, v22 here).
 */
test("as Sid will: setup screen, the bridge from the site, pair, the plan flow, and the real agent", async ({ page }, info) => {
  test.skip(process.env.COBBLE_SID_RUN !== "1" || !process.env.OPENREEL_E2E_PAGES_DIST, "opt-in: COBBLE_SID_RUN=1 against the hosted build");
  test.setTimeout(1_800_000);
  const node = process.env.COBBLE_SID_NODE ?? "/usr/local/bin/node";
  const nodeVersion = execFileSync(node, ["--version"]).toString().trim();
  const times: Record<string, number> = {};
  const stuck: string[] = [];
  let mark = Date.now();
  const step = (name: string) => { times[name] = Number(((Date.now() - mark) / 1000).toFixed(1)); mark = Date.now(); };
  const folder = mkdtempSync(join(tmpdir(), "cobble-sid-"));
  const runLog = join(folder, "..", `${folder.split("/").pop()}-runs.jsonl`);
  let bridge: ChildProcess | null = null;
  let bridgeOut = "";
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    // ---- 1. Open the site: the setup screen, with the steps for a hosted editor --------------------------------------
    const port = await freePort();
    await page.addInitScript(() => {
      localStorage.setItem("openreel-onboarding-complete", "true");
      localStorage.setItem("openreel-mograph-tour-complete", "true");
      localStorage.setItem("cobble-transcribe-engine", "companion");
    });
    await page.goto(`/?bridgePort=${port}`);
    const setup = page.getByTestId("hosted-setup");
    await expect(setup).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("hosted-step-browser")).toHaveCount(0);
    await expect(page.getByTestId("hosted-step-claude")).toHaveAttribute("data-done", "false");
    step("open the site");
    const shots = process.env.COBBLE_SID_SHOTS;
    if (shots) await page.screenshot({ path: join(shots, "setup.png") });

    // ---- 2. Download the bridge from the site, into an empty folder, and check its SHA-256 ---------------------------
    // One step is open at a time (prompt 28): "I have it" passes Claude Code, and the file's hash is one tap in.
    await page.getByTestId("hosted-have-it").click();
    await page.getByText("Check the file", { exact: true }).click();
    await expect(page.getByTestId("hosted-sha")).toHaveText(/^SHA-256 [0-9a-f]{64}$/);
    const shown = (await page.getByTestId("hosted-sha").textContent())!.replace("SHA-256 ", "");
    const downloading = page.waitForEvent("download");
    await page.getByTestId("hosted-download").click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("cobble-bridge.mjs");
    const file = join(folder, "cobble-bridge.mjs");
    await download.saveAs(file);
    expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(shown);
    expect(readdirSync(folder)).toEqual(["cobble-bridge.mjs"]);
    await expect(page.getByTestId("hosted-step-download")).toHaveAttribute("data-done", "true");
    step("download the bridge");

    // ---- 3. The one command, as shown (its `cd ~/Downloads` is this folder here), with Node 22 -------------------------
    // Downloading opens the command, for this computer. The page masks the token (prompt 22); Copy has the real one.
    await expect(page.getByTestId("hosted-step-run")).toHaveAttribute("data-open", "true");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
    await page.getByTestId("hosted-command-unix-copy").click();
    const command = await page.evaluate(() => navigator.clipboard.readText());
    expect(command).toMatch(new RegExp(`^cd ~/Downloads && COBBLE_BRIDGE_TOKEN=[0-9a-f]{48} node cobble-bridge.mjs --editor-origin ${new URL(page.url()).origin.replace(/[.]/g, "\\.")} --port ${port}$`));
    if (shots) {
      // The picture never shows a real token.
      await page.getByTestId("hosted-command-unix").evaluate((el) => { el.textContent = (el.textContent ?? "").replace(/COBBLE_BRIDGE_TOKEN=[0-9a-f]+/, "COBBLE_BRIDGE_TOKEN=<your token>"); });
      await page.getByTestId("hosted-step-run").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, "command.png") });
    }
    const run = command.replace(/^cd ~\/Downloads && /, "");
    const path = `${node.replace(/\/node$/, "")}:${process.env.PATH ?? ""}`;
    bridge = spawn("/bin/sh", ["-c", run], { cwd: folder, env: { ...process.env, PATH: path, COBBLE_RUN_LOG: runLog }, stdio: ["ignore", "pipe", "pipe"] });
    bridge.stdout!.on("data", (chunk) => { bridgeOut += chunk; });
    bridge.stderr!.on("data", (chunk) => { bridgeOut += chunk; });
    await expect.poll(() => bridgeOut, { timeout: 30_000 }).toMatch(/running/i);
    expect(existsSync(join(folder, "node_modules"))).toBe(false);
    step("run the command");

    // ---- 4. Connect: paired, and Claude Code found and signed in -----------------------------------------------------
    await page.getByTestId("hosted-connect").click();
    await expect(page.getByTestId("hosted-status")).toHaveAttribute("data-state", "paired", { timeout: 60_000 });
    const permission = await page.getByTestId("hosted-status").getAttribute("data-permission");
    await expect(page.getByTestId("hosted-step-claude")).toHaveAttribute("data-done", "true", { timeout: 60_000 });
    await expect(setup).toHaveCount(0, { timeout: 30_000 });
    step("connect");

    // ---- 5. The plan flow on the generated shoot -----------------------------------------------------------------------
    const shoot = planShoot();
    await page.getByTestId("home-new-video").click();
    await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
    await addClips(page, shoot, "manifest");
    const kinds = await settleKinds(page, shoot);
    await page.getByTestId("nv-paste").fill(shoot.planText);
    await expect(page.getByTestId("nv-parse").getByRole("status")).toContainText("Found 6 lines");
    step("drop clips and paste the plan");
    await fromContinue(page, shoot, info, "sid", kinds);
    step("continue to an exported, checked cut");

    // ---- 6. The real agent, from the panel ------------------------------------------------------------------------------
    const panel = page.getByTestId("agent-panel");
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(panel.getByTestId("agent-panel-input")).toBeEnabled({ timeout: 60_000 });
    const cards = await panel.getByTestId("agent-card").count();
    await panel.getByTestId("agent-panel-input").fill("What doesn't match my plan?");
    await panel.getByTestId("agent-panel-send").click();
    await expect(panel.getByTestId("agent-card")).toHaveCount(cards + 1);
    const card = panel.getByTestId("agent-card").last();
    await expect.poll(async () => card.getAttribute("data-state"), { timeout: 600_000, intervals: [1_000] }).not.toMatch(/^(starting|running)$/);
    const reply = (await card.innerText()).trim();
    const tools = existsSync(runLog) ? readFileSync(runLog, "utf8").split("\n").filter(Boolean).flatMap((raw) => {
      try {
        const line = JSON.parse((JSON.parse(raw) as { line: string }).line) as { type?: string; message?: { content?: Array<{ type: string; name?: string }> } };
        return line.type === "assistant" ? (line.message?.content ?? []).filter((p) => p.type === "tool_use").map((p) => String(p.name).replace(/^mcp__cobble__/, "")) : [];
      } catch {
        return [];
      }
    }) : [];
    step("ask the agent what doesn't match");
    expect(await card.getAttribute("data-state")).toBe("done");
    expect(tools).toContain("plan_check");
    const report = { node: nodeVersion, permission, times, tools, reply: reply.slice(0, 600), stuck };
    const out = info.outputPath("sid.json");
    writeFileSync(out, JSON.stringify(report, null, 2));
    if (process.env.COBBLE_SID_OUT) appendFileSync(process.env.COBBLE_SID_OUT, `${JSON.stringify(report)}\n`);
    console.log(`[sid] ${JSON.stringify(report)}`);
    expect(errors).toEqual([]);
  } finally {
    bridge?.kill("SIGINT");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    rmSync(folder, { recursive: true, force: true });
    rmSync(runLog, { force: true });
  }
});
