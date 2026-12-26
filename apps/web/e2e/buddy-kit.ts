import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { Buddy } from "../../../packages/agent-bridge/src/buddy";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { freePort, startCompanion, type Companion } from "./cobble-bridge";
import { FIXTURE_PATH } from "./global-setup";
import { codeAt, creatorStandIn, type StandIn, type StandInReel } from "./ig-standin";

/** Home with the ideas buddy, a stand-in agent (the real connector and tools) and a stand-in Instagram. Nothing reaches the network. */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const DAY = 86_400_000;
const NOW = Date.now();

export interface Setup { companion: Companion; buddy: Buddy; runs: AgentRuns; standIn: StandIn & { page: { reels: StandInReel[]; wall?: boolean } }; clock: { at: number }; log: string; results: string }

export async function home(page: Page): Promise<number> {
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await expect(page.getByTestId("home-question")).toBeVisible({ timeout: 60_000 });
  return port;
}

export async function connect(page: Page, port: number, reels: StandInReel[], playbookLines: readonly { match: string; commands: string[] }[], chip = "home-agent", /** Started before the page is there, as `pnpm cobble` is for the next tab. */ ahead?: { token: string; editorUrl: string }): Promise<Setup> {
  const work = mkdtempSync(join(tmpdir(), "cobble-p26-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(playbookLines));
  const standIn = creatorStandIn(FIXTURE_PATH, { handle: "reefcity", name: "Reef City", reels });
  const clock = { at: NOW - 3 * DAY };
  let runs: AgentRuns | null = null;
  const buddy = new Buddy({ dir: join(work, "buddy"), client: standIn.service.client, busy: () => runs?.busy() != null, now: () => clock.at, pauseMs: 5 });
  const companion = await startCompanion(page, port, { instagram: standIn.service, buddy, token: ahead?.token });
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: ahead?.editorUrl ?? page.url(), pid: process.pid });
  const log = join(work, "agent.log");
  const results = join(work, "results.log");
  runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_LOG: log, FAKE_AGENT_RESULTS_LOG: results, FAKE_AGENT_RESULT_LAST_SAY: "1" } });
  if (!ahead) await expect(page.getByTestId(chip).first()).toHaveAttribute("data-bridge", "paired", { timeout: 15_000 });
  await runs.check();
  return { companion, buddy, runs, standIn: standIn as Setup["standIn"], clock, log, results };
}
export const jsonLines = (file: string) => readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, string>);
export const older = Array.from({ length: 9 }, (_, i): StandInReel => { const at = NOW - (30 + i * 4) * DAY; return { code: codeAt(at, i), at, likes: 1000, comments: 10 }; });
export const fresh: StandInReel[] = [
  { code: codeAt(NOW - DAY, 91), at: NOW - DAY, likes: 4000, comments: 200, caption: "The reef nobody told you about, one coral at a time", questions: ["How did you make this?", "what camera is it?", "so good"] },
  { code: codeAt(NOW - 2 * DAY, 92), at: NOW - 2 * DAY, likes: 900, comments: 9 },
];

/** Settings, What Cobble knows; the creators it checks are a tab there. */
export async function openKnows(page: Page, tab?: "creator"): Promise<void> {
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-settings").click();
  await page.getByTestId("settings-knows").click();
  await expect(page.getByTestId("knows-screen")).toBeVisible();
  if (tab) await page.getByTestId(`knows-tab-${tab}`).click();
}
export async function closeKnows(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("knows-screen")).toHaveCount(0);
  await page.keyboard.press("Escape");
}
