import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { Buddy } from "../../../packages/agent-bridge/src/buddy";
import { IgClient } from "../../../packages/agent-bridge/src/ig-client";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { startCompanion } from "./cobble-bridge";
import { DAY, STUDIED, seedHome, type Video } from "./p30-kit";

/**
 * Prompt 30's real-agent proof: sets of rows on Home from the person's installed, signed-in `claude` (Sonnet), for a
 * made-up founder who told Cobble a few things (5 sets) and for one it knows nothing about (2). Every set is written
 * down for a reviewer. Never in the suite: needs COBBLE_REAL_P30_OUT, outside the repo. Instagram is never asked.
 */
const OUT = process.env.COBBLE_REAL_P30_OUT ?? "";
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
test.skip(!OUT, "needs COBBLE_REAL_P30_OUT (a folder outside the repo)");

const now = Date.now();
const said = (id: string, text: string, theirs: string, ago: number) => ({ id: `m-real-${id}`, kind: "life", text, said: theirs, from: { where: "chat", project: "The four-minute kettle" }, at: now - ago * DAY });
const SAID = [
  said("a1", "You shipped your habit tracker, built in sixteen days, and it all runs on the phone", "I shipped my habit tracker this week. Built it in sixteen days and it all runs on the phone.", 10),
  said("a2", "People keep asking you how you built it", "People keep asking how.", 10),
  said("a3", "Cheesy Carl keeps DMing you", "Cheesy Carl keeps DMing me", 7),
  said("a4", "Your flatmate Noor tests every version before you ship it", "My flatmate Noor tests every version before I ship it", 5),
  { ...said("a5", "Never use the word hustle", "never use the word hustle", 7), kind: "preference" },
];
const VIDEOS: Video[] = [
  { id: "real-1", name: "The four-minute kettle", ago: 6 * DAY, seconds: 21, hook: "I stopped opening Slack first thing.", picture: 0, plan: { lines: 5, clips: 3, matched: 5, tagged: 5, timelineClips: 6 }, exported: true },
  { id: "real-2", name: "Sixteen days", ago: 9 * DAY, seconds: 24, hook: "I shipped a habit tracker in sixteen days.", picture: 1, plan: { lines: 5, clips: 3, matched: 5, tagged: 5, timelineClips: 6 }, exported: true },
];
const REEL = STUDIED.source;

function buddyFolder(known: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p30-buddy-"));
  const reel = (code: string, ago: number, likes: number, opened: boolean) => ({ code, handle: "ddennishan", url: `https://www.instagram.com/reel/${code}/`, postedAt: now - ago * DAY, fresh: opened, foundAt: now, opened: true, readAt: now, downloaded: false, used: true, likes, comments: Math.round(likes / 40), views: null, caption: "", questions: [], commentsRead: 0 });
  writeFileSync(join(dir, "buddy.json"), JSON.stringify(known ? {
    creators: [{ handle: "ddennishan", name: "", savedAt: now - 20 * DAY, checkedAt: now }],
    reels: [reel(REEL.code, 2, 4000, true), ...Array.from({ length: 8 }, (_, i) => reel(`p30old000${i}`, 20 + i * 4, 1000, false))],
  } : { creators: [], reels: [] }));
  return dir;
}
const rows = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="home-row"]')].map((row) => ({ key: row.dataset.key, life: row.dataset.life === "true", question: row.querySelector('[data-testid="row-question"]')!.textContent, source: row.querySelector("small")!.textContent })));

for (const [name, known, sets] of [["seeded", true, 5], ["empty", false, 2]] as const) {
  test(`${sets} real sets, ${name}`, async ({ page }) => {
    test.setTimeout(40 * 60_000);
    mkdirSync(OUT, { recursive: true });
    const dir = mkdtempSync(join(tmpdir(), "cobble-real-p30-"));
    const asked: string[] = [];
    const client = new IgClient({ cacheDir: join(dir, "ig"), fetch: (async (url: unknown) => { asked.push(String(url)); throw new Error("no requests in this run"); }) as unknown as typeof fetch });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((model) => { if (window === window.top) { localStorage.setItem("cobble-agent-model", model); localStorage.setItem("cobble-buddy-runs", JSON.stringify({ day: new Date().toDateString(), count: 9 })); } }, MODEL);
    const port = await seedHome(page, known ? { name: "Pip", memory: SAID, studied: [STUDIED], videos: VIDEOS } : { name: "Pip" });
    let runs: AgentRuns | null = null;
    const buddy = new Buddy({ dir: buddyFolder(known), client, busy: () => runs?.busy() != null });
    const companion = await startCompanion(page, port, { instagram: { client }, buddy });
    const sessionFile = join(dir, "session.json");
    writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
    runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs"), workDir: join(dir, "agent"), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, `${name}-stream.jsonl`) } });
    const out: Array<Record<string, unknown>> = [];
    const thinking = () => page.evaluate(async () => (await import("/src/services/buddy/rows.ts" as string)).useRowRun.getState() as { thinking: boolean; problem: string });
    try {
      await runs.check();
      await expect(page.getByTestId("home-agent")).toHaveAttribute("data-state", "connected", { timeout: 60_000 });
      for (let set = 1; set <= sets; set += 1) {
        const at = Date.now();
        await page.getByTestId("rows-new").click();
        await page.waitForTimeout(400);
        const beside = await rows(page);
        await expect.poll(async () => (await thinking()).thinking, { timeout: 6 * 60_000, intervals: [1_000] }).toBe(false);
        const ran = Math.round((Date.now() - at) / 1000);
        const fresh = await page.getByTestId("rows-new").getAttribute("data-fresh");
        // What it thought of is shown by the next press, which starts no other run while any are unseen.
        if (fresh) await page.getByTestId("rows-new").click();
        await page.waitForTimeout(300);
        out.push({ set, seconds: ran, fresh: Boolean(fresh), problem: (await thinking()).problem, whileThinking: beside, rows: await rows(page) });
        await page.screenshot({ path: join(OUT, `${name}-${set}.png`) });
      }
    } finally {
      writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ model: MODEL, said: known ? SAID : [], videos: known ? VIDEOS.map(({ name: video, hook }) => ({ video, hook })) : [], instagram: asked, sets: out, ideas: await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-ideas") ?? "null")).catch(() => null) }, null, 1));
      await companion.close();
    }
    // Only the made-up studied reel's own picture is asked for, and it gets nothing.
    expect(asked.filter((url) => !url.endsWith("/p30.jpg"))).toEqual([]);
  });
}
