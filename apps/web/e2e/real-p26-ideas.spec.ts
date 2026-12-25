import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { Buddy } from "../../../packages/agent-bridge/src/buddy";
import { IgClient } from "../../../packages/agent-bridge/src/ig-client";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { freePort, startCompanion } from "./cobble-bridge";

/**
 * Prompt 26's real-agent proof: one run for ideas by the person's installed, signed-in `claude` (Sonnet), from a fresh
 * profile that holds prompt 21's two videos and a few lines about the founder. The new reels are a copy of what one
 * live check of public creators already found (COBBLE_REAL_P26_FOUND, a folder with buddy/ and ig/), so this asks
 * Instagram for nothing: any request fails the test. Never in the suite: needs COBBLE_REAL_P26_OUT, outside the repo.
 * It writes <run>.json, with every idea and everything it may have come from, for a reviewer to check.
 */
const OUT = process.env.COBBLE_REAL_P26_OUT ?? "";
const FOUND = process.env.COBBLE_REAL_P26_FOUND ?? "";
const RUN = process.env.COBBLE_REAL_RUN ?? "run";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const DAY = 86_400_000;
/** Prompt 29: another founder for a fresh set, a JSON file with `videos` and `said` as below (ago in days). */
const PROFILE = process.env.COBBLE_REAL_PROFILE ? JSON.parse(readFileSync(process.env.COBBLE_REAL_PROFILE, "utf8")) as { videos: Array<Record<string, any>>; said: Array<Record<string, any>> } : null;
test.skip(!OUT || !FOUND, "needs COBBLE_REAL_P26_OUT and COBBLE_REAL_P26_FOUND (folders outside the repo)");

const SEEDED = [
  { name: "Sixteen days from empty to shipped, and what I skipped", angle: "Sixteen days from empty to shipped, and what I skipped", format: "Skip list countdown", hook: "I shipped a habit tracker in sixteen days and never wrote a backend.", ago: 9 * DAY },
  { name: "The four-minute kettle is my whole planning system", angle: "The four-minute kettle is my whole planning system", format: "Skip list countdown", hook: "I stopped opening Slack first thing.", ago: 6 * DAY },
];
const TOLD = [
  { kind: "life", text: "You shipped your habit tracker, built in sixteen days, and it all runs on the phone", said: "I shipped my habit tracker this week. Built it in sixteen days and never wrote a backend, it all runs on the phone.", project: SEEDED[0].name, ago: 10 * DAY },
  { kind: "life", text: "People keep asking you how you built it", said: "People keep asking how.", project: SEEDED[0].name, ago: 10 * DAY },
  { kind: "life", text: "Cheesy Carl keeps DMing you", said: "Cheesy Carl keeps DMing me", project: SEEDED[1].name, ago: 7 * DAY },
  { kind: "preference", text: "Never use the word hustle", said: "never use the word hustle", project: SEEDED[1].name, ago: 7 * DAY },
];
const VIDEOS = PROFILE ? PROFILE.videos.map((video) => ({ ...video, ago: video.ago * DAY })) as typeof SEEDED : SEEDED;
const SAID = PROFILE ? PROFILE.said.map((line) => ({ ...line, ago: line.ago * DAY })) as typeof TOLD : TOLD;

test("one run for ideas", async ({ page }) => {
  test.setTimeout(20 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p26-"));
  cpSync(FOUND, dir, { recursive: true });
  const asked: string[] = [];
  const client = new IgClient({ cacheDir: join(dir, "ig"), fetch: (async (url: unknown) => { asked.push(String(url)); throw new Error("no requests in this run"); }) as unknown as typeof fetch });
  let runs: AgentRuns | null = null;
  const buddy = new Buddy({ dir: join(dir, "buddy"), client, busy: () => runs?.busy() != null });
  const raw = join(OUT, `${RUN}-stream.jsonl`);
  const port = await freePort();
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.addInitScript((model) => {
    if (window !== window.top) return;
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
    localStorage.setItem("cobble-agent-model", model);
  }, MODEL);
  await page.goto(`/?bridgePort=${port}`);
  await expect(page.getByTestId("cobble-says")).toBeVisible({ timeout: 60_000 });
  await page.evaluate(async ({ videos, said }) => {
    const store = (window as unknown as { __openreelE2E: { project: any } }).__openreelE2E.project;
    const now = Date.now();
    const journeys: Record<string, unknown> = {};
    for (const [index, video] of videos.entries()) {
      store.getState().createNewProject(video.name);
      const project = store.getState().project;
      const by = "person";
      const brief = { angle: { text: video.angle, by }, format: { text: video.format, by }, hook: { text: video.hook, by }, stage: "script", reached: "script" };
      store.setState({ project: { ...project, videoPlan: { schemaVersion: 1, plan: { id: `plan-${project.id}`, version: 1, source: "written", lines: [], updatedAt: now, brief }, matches: [], decisions: [], autoChanges: [] } } });
      await store.getState().forceSave();
      journeys[project.id] = { start: "plan", newVideoAt: now - video.ago - 1_500_000, exports: [{ at: now - video.ago, file: `video-${index + 1}.mp4`, delivery: "download", seconds: 20 }] };
    }
    localStorage.setItem("cobble-journey", JSON.stringify(journeys));
    localStorage.setItem("cobble-memory", JSON.stringify({ lines: said.map((line, i) => ({ id: `m-seed${i}-aaaa`, kind: line.kind, text: line.text, said: line.said, from: { where: "chat", project: line.project }, at: now - line.ago })), gone: [], videos: {} }));
  }, { videos: VIDEOS, said: SAID });
  await page.reload();
  await expect(page.getByTestId("project-card")).toHaveCount(VIDEOS.length, { timeout: 60_000 });
  const companion = await startCompanion(page, port, { instagram: { client }, buddy });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs"), workDir: join(dir, "agent"), env: { ...process.env, COBBLE_RUN_LOG: raw } });
  const started = Date.now();
  try {
    await runs.check();
    // The run began by itself: Home is open, there are new reels, and no chat is going.
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("cobble-buddy-runs") ?? "{}").count ?? 0), { timeout: 8 * 60_000 }).toBeGreaterThan(0);
    const thinking = Date.now();
    await expect.poll(async () => page.evaluate(async () => {
      const { buddyRunId } = await import("/src/services/buddy/buddy-run.ts" as string);
      return buddyRunId();
    }), { timeout: 10 * 60_000, intervals: [2_000] }).toBeNull();
    const seen = await page.evaluate(async () => {
      const { useInspirationStore } = await import("/src/stores/inspiration-store.ts" as string);
      const { sourceText } = await import("/src/services/buddy/sources.ts" as string);
      const { useBuddy } = await import("/src/services/buddy/buddy-api.ts" as string);
      const ideas = (JSON.parse(localStorage.getItem("cobble-ideas") ?? "[]") as any);
      const list = Array.isArray(ideas) ? ideas : ideas.ideas ?? [];
      return {
        ideas: list.map((idea: any) => ({ ...idea, shownSources: idea.sources.map((source: any) => sourceText(source)) })),
        note: useBuddy.getState().note,
        nudge: document.querySelector('[data-testid="cobble-says"][data-beat="nudge"]')?.textContent ?? null,
        studied: useInspirationStore.getState().items.map((item: any) => ({ id: item.id, code: item.source?.code, status: item.status, transcript: item.transcript, breakdown: item.breakdown, reading: item.notes })),
      };
    });
    const status = await buddy.status();
    await page.screenshot({ path: join(OUT, `${RUN}-home.png`), fullPage: true });
    writeFileSync(join(OUT, `${RUN}.json`), JSON.stringify({ model: MODEL, seconds: { reading: Math.round((thinking - started) / 1000), thinking: Math.round((Date.now() - thinking) / 1000) }, instagramRequests: asked, videos: VIDEOS, said: SAID, ...seen, reels: status.reels.filter((reel) => reel.opened) }, null, 2));
    const log = existsSync(raw) ? readFileSync(raw, "utf8") : "";
    console.log(RUN, seen.ideas.length, "ideas", log.length, "bytes of stream");
    expect(asked.filter((url) => new URL(url).hostname === "www.instagram.com")).toEqual([]);
    expect(seen.ideas.length).toBeGreaterThan(0);
    for (const idea of seen.ideas) expect(idea.sources.length).toBeGreaterThan(0);
  } finally {
    await companion.close();
  }
});
