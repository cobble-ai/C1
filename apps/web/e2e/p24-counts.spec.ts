import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
import { countChat } from "./p24-counts";

/**
 * Prompt 24's before/after count with the stand-in agent, so both sides see the same run: Peter's message on a fresh
 * plan, and the tools his real first run called (session 2b64f102, 22 Dec), then a reply. The same file runs on the old
 * chat (a checkout of t3/p22-canvas) and this one. P24_COUNT_SIDE=before replays his real reply word for word, with its
 * "I read:" lines; after, the same reply without them (prompt 24 drops the restatement). P24_COUNT_OUT, if set, is
 * where the numbers and a screenshot go.
 */
const SIDE = process.env.P24_COUNT_SIDE === "before" ? "before" : "after";
const OUT = process.env.P24_COUNT_OUT ?? "";
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const PETER = "Let's plan a video. This guy called Cheesy Carl, he's telling me to fix my app, and I fix it. Can you use Cobble Canvas to make a few storyboards or something?";
const READ = "I read:\n- Cheesy Carl told you to fix your app, and you fixed it.\n- You'd like a few storyboards in Cobble Canvas.\n\n";
const REPLY = "I saved the story and put three angle cards in the chat. Pick one, then a format and hook, and I'll write the script and make the storyboards from it.";
const ANGLES = { cards: [
  { title: "Carl said fix it, so I did", why: "a plain build story people can follow" },
  { title: "Cheesy Carl called me out, so I answered him", why: "conflict first, then proof" },
  { title: "Everything that broke while I fixed it", why: "laughs travel further" },
] };

test(`the chat when Peter's first run ends (${SIDE})`, async ({ page }) => {
  test.setTimeout(180_000);
  const work = mkdtempSync(join(tmpdir(), "cobble-p24-count-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify([{ match: "Cheesy Carl", commands: [
    "call read_profile {}", "call read_past_videos {}", "call list_inspiration {}", "call plan_read {}", "call read_style {}",
    `call set_brief ${JSON.stringify({ story: "Cheesy Carl tells me to fix my app, and I fix it." })}`,
    `call offer_angles ${JSON.stringify(ANGLES)}`,
    `say ${SIDE === "before" ? READ : ""}${REPLY}`,
  ] }]));
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  await page.addInitScript(() => {
    // Init scripts run in every frame; a sandboxed view has no storage, and touching it there is a script error.
    if (window !== window.top) return;
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
  const companion = await startCompanion(page, port);
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_RESULT_LAST_SAY: "1" } });
  try {
    await expectPaired(page);
    await runs.check();
    await expect(page.getByTestId("script-start-input")).toBeEnabled({ timeout: 60_000 });
    await page.getByTestId("script-start-input").fill(PETER);
    await page.getByTestId("script-start-send").click();
    const card = page.getByTestId("agent-panel").getByTestId("agent-card").last();
    await expect(card).toHaveAttribute("data-state", "done", { timeout: 60_000 });
    await expect(page.getByTestId("angle-offer")).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
    const counts = await countChat(page);
    console.log(`P24 COUNT ${SIDE} ${JSON.stringify(counts)}`);
    if (OUT) {
      writeFileSync(join(OUT, `count-${SIDE}.json`), JSON.stringify(counts, null, 2));
      await page.getByTestId("agent-panel").screenshot({ path: join(OUT, `count-${SIDE}.png`) });
    }
  } finally {
    runs.stopAll();
    await companion.close();
  }
});
