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
import { home } from "./buddy-kit";

/**
 * Prompt 28's real-agent proof: the idea back and forth with the person's installed, signed-in `claude` (Sonnet), from
 * a fresh profile that knows nothing. Three made-up founders say a few things; every word Cobble says back is written
 * down, for a reviewer to check against what the founder said. Never in the suite: needs COBBLE_REAL_P28_OUT, outside
 * the repo. Instagram is never asked for anything.
 */
const OUT = process.env.COBBLE_REAL_P28_OUT ?? "";
const RUN = Number(process.env.COBBLE_REAL_RUN ?? 1);
const MODEL = process.env.COBBLE_REAL_MODEL ?? "claude-sonnet-5-5";
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
test.skip(!OUT, "needs COBBLE_REAL_P28_OUT (a folder outside the repo)");

/** What each founder answers, in order; then the two taps; then a last thing typed after the second idea. */
const FOUNDERS = [
  { first: "I shipped my habit tracker this week. Sixteen days, and there's no backend, it all runs on the phone", later: "People keep asking me how I skipped the backend" },
  { first: "Dana cancelled on Tuesday. She said our invoices confused her", later: "I called her back and she drew me the invoice she wanted" },
  { first: "I rewrote our onboarding three times and I still hate it", later: "Four people tried it on Thursday. Nobody finished it" },
];

const read = (page: Page) => page.evaluate(() => {
  const text = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)].map((el) => el.innerText.trim());
  return { line: text("cobble-line"), reply: text("cobble-reply"), idea: text("idea-words"), question: text("talk-question"), answers: text("talk-answer"), state: document.querySelector('[data-testid="mascot"]')?.getAttribute("data-state"), memory: localStorage.getItem("cobble-memory") };
});

test("one real back and forth", async ({ page }) => {
  test.setTimeout(20 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const founder = FOUNDERS[(RUN - 1) % FOUNDERS.length];
  const dir = mkdtempSync(join(tmpdir(), "cobble-real-p28-"));
  const asked: string[] = [];
  const client = new IgClient({ cacheDir: join(dir, "ig"), fetch: (async (url: unknown) => { asked.push(String(url)); throw new Error("no requests in this run"); }) as unknown as typeof fetch });
  await page.addInitScript((model) => localStorage.setItem("cobble-agent-model", model), MODEL);
  const port = await home(page);
  let runs: AgentRuns | null = null;
  const buddy = new Buddy({ dir: join(dir, "buddy"), client, busy: () => runs?.busy() != null });
  const companion = await startCompanion(page, port, { instagram: { client }, buddy });
  const sessionFile = join(dir, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: join(ROOT, "packages/agent-bridge/bin/cobble-mcp.mjs"), workDir: join(dir, "agent"), env: { ...process.env, COBBLE_RUN_LOG: join(OUT, `run${RUN}-stream.jsonl`) } });
  const turns: Array<Record<string, unknown>> = [];
  const settle = async (did: string) => {
    const at = Date.now();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("mascot").first()).not.toHaveAttribute("data-state", /thinking|working/, { timeout: 5 * 60_000 });
    await page.waitForTimeout(800);
    turns.push({ did, seconds: Math.round((Date.now() - at) / 1000), ...(await read(page)) });
    await page.screenshot({ path: join(OUT, `run${RUN}-${turns.length}.png`) });
  };
  const say = async (words: string) => {
    const type = page.getByTestId("talk-type");
    if (await type.count()) await type.first().click();
    const box = page.getByRole("textbox", { name: "Tell Cobble" });
    await box.fill(words);
    await box.press("Enter");
  };
  try {
    await runs.check();
    await expect(page.getByTestId("home-agent")).toHaveAttribute("data-state", "connected", { timeout: 60_000 });
    turns.push({ did: "opened Home", ...(await read(page)) });
    await say(founder.first); await settle(`typed: ${founder.first}`);
    const tap = async (id: string, what: string) => { if (await page.getByTestId(id).count()) { await page.getByTestId(id).first().click(); await settle(what); } else turns.push({ did: `${what}: not offered`, ...(await read(page)) }); };
    await tap("idea-more", "tapped: more like that");
    await tap("idea-not", "tapped: not that");
    await say(founder.later); await settle(`typed: ${founder.later}`);
  } finally {
    writeFileSync(join(OUT, `run${RUN}.json`), JSON.stringify({ model: MODEL, founder, instagram: asked, turns, ideas: await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-ideas") ?? "null")).catch(() => null) }, null, 1));
    await companion.close();
  }
  expect(asked).toEqual([]);
});
