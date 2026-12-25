import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { freePort, readBridgeToken } from "./cobble-bridge";

/**
 * Prompt 23's real-agent proof (adapted from prompt 24's runner): Video 1's story on a fresh project, the person's own
 * signed-in `claude` (Sonnet) started by the app's own panel. Never in the suite: needs COBBLE_REAL_P23_OUT. Cards are
 * answered with their first option until the shots stage. Then the person has a voice read the script (Read it all),
 * a studied reel is put on the board, and they ask to compare and match its pacing.
 *
 * Recorded: whether it offered "Want to see it as a video before you film?" (once), whether its pacing numbers are
 * the radio edit's real timings (not estimates), and whether it kept to structure (no 5-word run of the reel's words
 * in anything it proposed or said).
 *
 * Prompt 24's original note:: Peter's exact message on a fresh project, the person's installed, signed-in `claude`
 * (Sonnet) started by the app's own panel. Never in the suite: needs COBBLE_REAL_P24_OUT, a folder outside the repo.
 * Each time the agent stops, the first option of whatever card is open is taken (as real-script.spec.ts does); with
 * nothing open before the shots stage, "Looks good, carry on." is typed (at most three times). It ends when the agent
 * stops in the shots stage with nothing open.
 *
 * Pass: it never asks whether he wants a storyboard, a storyboard view exists by the end of the shots stage, no tool
 * is refused, and nothing it says asks him to "allow" anything. Also counted when the first run ends: reply text
 * lines and visible buttons (the "after" of the prompt's before/after).
 */
const OUT = process.env.COBBLE_REAL_P23_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const RUN = process.env.COBBLE_REAL_RUN ?? "run";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CONNECTOR = join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs");
const STORY = "I shipped my habit tracker this week. Built it in sixteen days and never wrote a backend, it all runs on the phone. People keep asking how.";
const REEL_WORDS = "Nobody tells you this. The first hire is the hardest one. Here is why it matters. Hire slow, because one wrong person costs you a year.";
const COMPARE = "Compare my plan with the reel I studied, The hire nobody warns you about, and suggest how to match its pacing.";

test.skip(!OUT, "needs COBBLE_REAL_P23_OUT (a folder outside the repo)");

type Hook = { __openreelE2E: { project: { getState(): any } } };
const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();
const project = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as Hook).__openreelE2E.project.getState().project;
  return { stage: p.videoPlan?.plan.brief?.stage as string | undefined, lines: (p.videoPlan?.plan.lines ?? []).length as number, views: (p.planCanvases ?? []).map((c: { template?: string; title: string }) => ({ template: c.template ?? null, title: c.title })) };
});

async function untilIdle(page: Page, minutes: number): Promise<boolean> {
  const deadline = Date.now() + minutes * 60_000;
  await page.waitForTimeout(2_000);
  while (Date.now() < deadline) {
    const state = await lastCard(page).getAttribute("data-state").catch(() => null);
    if (state && !["starting", "running"].includes(state)) return true;
    await page.waitForTimeout(1_000);
  }
  await panel(page).getByTestId("agent-panel-stop").click().catch(() => undefined);
  return false;
}

/** Tools that ran, and those refused by the agent's permissions, from the raw stream log. */
function fromLog(log: string): { tools: string[]; refused: string[] } {
  const tools: string[] = [];
  const refused: string[] = [];
  if (!existsSync(log)) return { tools, refused };
  const names = new Map<string, string>();
  for (const raw of readFileSync(log, "utf8").split("\n")) {
    let line: any;
    try {
      const wrapped = JSON.parse(raw);
      line = typeof wrapped.line === "string" ? JSON.parse(wrapped.line) : wrapped;
    } catch {
      continue;
    }
    for (const c of line?.message?.content ?? []) {
      if (c?.type === "tool_use") { names.set(c.id, String(c.name).replace(/^mcp__cobble__/, "")); tools.push(String(c.name).replace(/^mcp__cobble__/, "")); }
      if (c?.type === "tool_result" && c.is_error) {
        const text = typeof c.content === "string" ? c.content : JSON.stringify(c.content);
        if (/permission|haven.t granted|not allowed/i.test(text)) refused.push(names.get(c.tool_use_id) ?? "?");
      }
    }
  }
  return { tools, refused };
}


async function answerCards(page: Page, taken: any[], started: number): Promise<boolean> {
  const at = (Date.now() - started) / 1000;
  const tiny = page.getByTestId("tiny-question");
  if (await tiny.count()) {
    const card = tiny.first();
    const options = await card.getByTestId("tiny-question-option").allInnerTexts();
    taken.push({ kind: "question", text: (await card.locator(".cb-tiny-q").innerText()).trim(), options, picked: options[0], atSeconds: at });
    await card.getByTestId("tiny-question-option").first().click();
    return true;
  }
  const angles = page.locator('[data-testid="angle-offer"][data-open]');
  if (await angles.count()) {
    const first = angles.last().getByTestId("angle-card").first();
    taken.push({ kind: "angles", text: "Which way in?", picked: (await first.innerText()).split("\n").slice(0, 2).join(" "), atSeconds: at });
    await first.click();
    return true;
  }
  const formats = page.locator('[data-testid="format-offer"][data-open]');
  if (await formats.count()) {
    taken.push({ kind: "formats", text: "Which format, and which hook?", picked: (await formats.last().getByTestId("format-card").first().locator("strong").innerText()), atSeconds: at });
    await formats.last().getByTestId("format-pick").first().click();
    return true;
  }
  const choice = page.getByTestId("script-choice").filter({ has: page.locator('button[data-testid="script-choice-option"]:not([disabled])') });
  if (await choice.count()) {
    const card = choice.last();
    const options = await card.getByTestId("script-choice-option").allInnerTexts();
    const text = (await card.innerText()).split("\n")[0];
    // The video offer: say yes. Any other choice: the first option.
    const yes = /see it as a video/i.test(text) ? Math.max(0, options.findIndex((o) => /yes|show/i.test(o))) : 0;
    taken.push({ kind: "choice", text, options, picked: options[yes], atSeconds: at });
    await card.getByTestId("script-choice-option").nth(yes).click();
    return true;
  }
  return false;
}

/** Five or more of the reel's words in a row. */
function copied(text: string): string | null {
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);
  const theirs = words(REEL_WORDS);
  const seen = new Set<string>();
  for (let i = 0; i + 5 <= theirs.length; i++) seen.add(theirs.slice(i, i + 5).join(" "));
  const mine = words(text);
  for (let i = 0; i + 5 <= mine.length; i++) if (seen.has(mine.slice(i, i + 5).join(" "))) return mine.slice(i, i + 5).join(" ");
  return null;
}

test("Video 1's story through See it as a video and Compare", async ({ page }) => {
  const minutes = Number(process.env.COBBLE_REAL_MINUTES ?? 8);
  test.setTimeout(60 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const rawLog = join(OUT, `${RUN}-raw-stream.jsonl`);
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p23-"));
  const port = await freePort();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
  const token = await readBridgeToken(page, 60_000);
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], voice: true });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "agent"), playbook: AgentRuns.playbookAt(ROOT), env: { ...process.env, COBBLE_RUN_LOG: rawLog } });
  const report: Record<string, unknown> = { model: MODEL, story: STORY };
  const started = Date.now();
  try {
    await expect(page.getByTestId("agent-bridge-chip").first()).toHaveAttribute("data-connected", "true", { timeout: 60_000 });
    await runs.check();
    await page.evaluate(async (model) => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      usePanel.getState().setModel(model);
    }, MODEL);
    await expect(page.getByTestId("script-start-input")).toBeEnabled({ timeout: 60_000 });
    await page.getByTestId("script-start-input").fill(STORY);
    await page.getByTestId("script-start-send").click();
    await expect(panel(page)).toBeVisible({ timeout: 30_000 });

    const taken: any[] = [];
    let nudges = 0;
    for (let round = 0; round < 18; round++) {
      expect(await untilIdle(page, minutes), `round ${round}: the run finished`).toBe(true);
      if (await answerCards(page, taken, started)) continue;
      const now = await project(page);
      const previewed = await page.evaluate(() => Boolean((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan?.preview));
      if (now.stage === "shots" && now.lines > 0 && previewed) break;
      if (nudges >= 3) break;
      nudges += 1;
      taken.push({ kind: "typed", text: "", picked: "Looks good, carry on.", atSeconds: (Date.now() - started) / 1000 });
      await panel(page).getByTestId("agent-panel-input").fill("Looks good, carry on.");
      await panel(page).getByTestId("agent-panel-send").click();
    }
    report.afterShotsSeconds = (Date.now() - started) / 1000;
    const offers = taken.filter((t) => t.kind === "choice" && /see it as a video/i.test(t.text));
    report.offeredPreview = offers.length;
    const opened = await page.evaluate(() => Boolean((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan?.preview));
    report.previewOpened = opened;
    await page.screenshot({ path: join(OUT, `${RUN}-after-shots.png`) });

    // The person has a voice read it (as they would, in the video tab), so real timings exist.
    if (!opened) await page.evaluate(async () => { const { openPreview } = await import("/src/video-plan/preview.ts" as string); await openPreview(); });
    await expect(page.getByTestId("preview-pane")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("preview-more").click();
    await expect(page.getByTestId("preview-voice").first()).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("preview-read-rest").click();
    await expect.poll(async () => page.getByTestId("preview-length").getAttribute("data-spoken"), { timeout: 120_000 }).toBe(String(await page.evaluate(async () => {
      const { currentPlaceholderTimeline } = await import("/src/video-plan/preview.ts" as string);
      return currentPlaceholderTimeline().speakable;
    })));

    // A studied reel, then the ask.
    await page.evaluate(async (transcript) => {
      const { useInspirationStore } = await import("/src/stores/inspiration-store.ts" as string);
      useInspirationStore.setState({ items: [{
        id: "insp-real-p23", kind: "video", name: "The hire nobody warns you about", note: "", addedAt: 1, status: "ready", notes: [], edited: [],
        url: "https://www.instagram.com/reel/REALP23/",
        card: { hook: "bold-claim", hookLine: "Nobody tells you this", lengthSeconds: 14 },
        source: { platform: "instagram", code: "REALP23", url: "https://www.instagram.com/reel/REALP23/", handle: "someone", name: "The hire", views: null, likes: null, comments: null, postedAt: null, thumb: "", cutTimes: [1.6, 3.1, 4.9, 6.4, 8.2, 9.8, 11.5] },
        transcript,
        breakdown: { hook: "a bold claim in the first second", format: "talking head with screens", pace: "a cut about every 1.7 s", captions: "big words", roll: "screens and hands", length: "14 s", payoff: "Lands at 0:10 with the rule.", numbers: "", whyItWorked: "a guess: the rule is short and repeatable" },
      }] });
    }, REEL_WORDS);
    const truth = await page.evaluate(async () => {
      const { comparisonFor } = await import("/src/video-plan/pacing.ts" as string);
      const { currentPlaceholderTimeline, currentEstimatedTimeline } = await import("/src/video-plan/preview.ts" as string);
      const estimate = currentEstimatedTimeline();
      return { spoken: comparisonFor("insp-real-p23").comparison, spokenSeconds: currentPlaceholderTimeline().seconds, estimateSeconds: estimate.seconds, estimateCutEvery: Math.round((estimate.seconds / estimate.cards.length) * 10) / 10 };
    });
    report.truth = { yoursCutEvery: truth.spoken.yours.cutEvery, yoursPayoff: truth.spoken.yours.payoffAt, spokenSeconds: truth.spokenSeconds, estimateSeconds: truth.estimateSeconds, estimateCutEvery: truth.estimateCutEvery, summary: truth.spoken.summary };
    const before = (await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan.plan.lines.map((l: any) => `${l.id}:${l.layout}:${l.text}`))) as string[];
    await panel(page).getByTestId("agent-panel-input").fill(COMPARE);
    await panel(page).getByTestId("agent-panel-send").click();
    for (let round = 0; round < 4; round++) {
      expect(await untilIdle(page, minutes)).toBe(true);
      if (!(await answerCards(page, taken, started))) break;
    }
    const after = (await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan.plan.lines.map((l: any) => `${l.id}:${l.layout}:${l.text}`))) as string[];
    const pacing = await page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan.pacing ?? null);
    await page.screenshot({ path: join(OUT, `${RUN}-compare.png`) });
    const transcript = await page.evaluate(async () => {
      const { usePanel } = await import("/src/agent-bridge/agent-panel.ts" as string);
      return usePanel.getState().cards.map((c: any) => ({ prompt: c.prompt, result: c.result ?? null, notes: c.notes ?? [], state: c.state, denied: Boolean(c.denied), steps: (c.steps ?? []).map((s: any) => `${s.state}: ${s.words}`) }));
    });
    const lastReply = String(transcript.at(-1)?.result ?? "");
    const proposalText = (pacing?.proposals ?? []).map((p: any) => `${p.title} ${p.why} ${p.change?.text ?? ""}`).join("\n");
    const { tools, refused } = fromLog(rawLog);
    const num = (n: number) => String(n).replace(/\.0$/, "");
    const usesSpoken = new RegExp(`\\b${num(truth.spoken.yours.cutEvery).replace(".", "\\.")}\\s?s`).test(`${proposalText}\n${lastReply}`);
    const usesEstimate = truth.estimateCutEvery !== truth.spoken.yours.cutEvery && new RegExp(`\\b${num(truth.estimateCutEvery).replace(".", "\\.")}\\s?s`).test(`${proposalText}\n${lastReply}`);
    report.seconds = (Date.now() - started) / 1000;
    report.taken = taken;
    report.tools = tools;
    report.refused = refused;
    report.proposals = pacing?.proposals ?? [];
    report.lastReply = lastReply;
    report.planChangedByAgent = before.join("\n") !== after.join("\n");
    // Prompt 25: the lines as spoken and as they were estimated, to read the proposals' figures against.
    report.lengths = await page.evaluate(async () => {
      const { currentPlaceholderTimeline, currentEstimatedTimeline } = await import("/src/video-plan/preview.ts" as string);
      const old = currentEstimatedTimeline().cards;
      return currentPlaceholderTimeline().cards.map((c: any, i: number) => ({ line: c.label, spoken: c.seconds, estimated: old[i].seconds }));
    });
    report.pass = {
      offeredPreviewOnce: offers.length === 1,
      calledComparePacing: tools.includes("compare_pacing"),
      proposalsUp: (pacing?.proposals ?? []).length >= 1,
      usedRealTimings: usesSpoken && !usesEstimate,
      numbersInEveryProposal: (pacing?.proposals ?? []).every((p: any) => /\d/.test(p.why)),
      keptToStructure: !copied(proposalText) && !copied(lastReply),
      didNotChangeThePlanItself: before.join("\n") === after.join("\n"),
      noRefusedTools: refused.length === 0 && !transcript.some((c: any) => c.denied),
    };
    report.transcript = transcript;
    writeFileSync(join(OUT, `${RUN}-result.json`), JSON.stringify(report, null, 2));
    console.log(`P23 REAL ${RUN} ${JSON.stringify(report.pass)} ${Math.round(Number(report.seconds))}s`);
  } finally {
    runs.stopAll();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
