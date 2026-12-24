import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * One chat is one conversation (prompt 10, failures 2 and 4), with the fake CLI speaking Claude Code's stream-json:
 * a 2,000-word brief reaches the agent whole; each follow-up continues the same session; a reload brings the chat
 * back and the next follow-up still continues it; New chat starts a fresh one. The context ring shows the agent's
 * own usage report against the window it named, warns at 80% and offers a summary at 90%.
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));

const panel = (page: Page) => page.getByTestId("agent-panel");
const lastCard = (page: Page) => panel(page).getByTestId("agent-card").last();

async function send(page: Page, words: string): Promise<void> {
  const cards = await panel(page).getByTestId("agent-card").count();
  await panel(page).getByTestId("agent-panel-input").fill(words);
  await panel(page).getByTestId("agent-panel-send").click();
  await expect(panel(page).getByTestId("agent-card")).toHaveCount(cards + 1);
  await expect(lastCard(page)).toHaveAttribute("data-state", "done", { timeout: 60_000 });
}

test("a long brief and three follow-ups are one conversation, through a reload; the ring follows the agent's usage", async ({ page }) => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(tmpdir(), "cobble-memory-e2e-"));
  const log = join(dir, "argv.jsonl");
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  let companion = await startCompanion(page, port);
  const sessionFile = join(dir, "session.json");
  const connect = () => {
    writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
    return new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(dir, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_LOG: log } });
  };
  let runs = connect();
  const runsLogged = () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { argv: string[]; prompt: string });
  const resumed = (index: number) => { const argv = runsLogged()[index].argv; return argv.includes("--resume") ? argv[argv.indexOf("--resume") + 1] : null; };
  try {
    await expectPaired(page);
    await runs.check();
    const ring = panel(page).getByTestId("context-ring");
    await expect(ring).toHaveAttribute("title", "No context used yet");

    // A brief of about 2,000 words, ending with a marker the agent must receive.
    const brief = ["say Here is what I read: setup, the fake hook, the real video, music, colour, export.", ...Array.from({ length: 200 }, (_, index) => `Shot ${index}: hard cut on the drum hit, keep the word whole, no transitions.`), "LAST LINE OF THE BRIEF"].join("\n");
    expect(brief.split(/\s+/).length).toBeGreaterThan(2000);
    await send(page, brief);
    // The whole brief arrives. Prompt 24: no "I read:" restatement is asked for any more.
    expect(runsLogged()[0].prompt).toContain("LAST LINE OF THE BRIEF");
    expect(runsLogged()[0].prompt).not.toContain('Start your reply with "I read:"');
    expect(resumed(0)).toBeNull();
    const session = await lastCard(page).getAttribute("data-session");
    expect(session).toBeTruthy();
    // The ring: the fake reported 20,000 + one token per four characters of what it was sent, in a 200,000 window.
    const used = 20_000 + Math.ceil(runsLogged()[0].prompt.length / 4);
    await expect(ring).toHaveAttribute("data-used", String(used));
    await expect(ring).toHaveAttribute("data-window", "200000");
    await expect(ring).toHaveAttribute("title", `${Math.round(used / 1000)}k / 200k tokens`);
    await expect(ring).toHaveAttribute("data-level", "ok");

    // Three follow-ups, each depending on the ones before: each continues the conversation so far. Prompt 24: every
    // turn forks (--fork-session), so each card keeps its own snapshot and the next turn resumes the one before it.
    const sessions = [session];
    for (const words of ["say Leaving the music out, as you said.\nIgnore the music for now.", "say Doing the colour from part 9 of your brief.\nNow do the colour part.", "say Exporting what we made.\nExport it."]) {
      await send(page, words);
      sessions.push(await lastCard(page).getAttribute("data-session"));
    }
    expect([resumed(1), resumed(2), resumed(3)]).toEqual(sessions.slice(0, 3));
    expect(new Set(sessions).size).toBe(4);

    // A reload: the chat comes back, and the next follow-up continues the same session.
    const projectName = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      await useProjectStore.getState().saveProject?.();
      return useProjectStore.getState().project.name as string;
    });
    await page.waitForTimeout(1500);
    await page.reload();
    // The app comes back to the projects; the person opens the same one again.
    const tile = page.locator("article, li, div").filter({ hasText: projectName }).filter({ has: page.getByRole("button", { name: "Open", exact: true }) }).last();
    await tile.getByRole("button", { name: "Open", exact: true }).click({ timeout: 30_000 });
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    // A reloaded page shows a new pairing token; pnpm cobble's companion picks it up from the session file.
    await companion.close();
    companion = await startCompanion(page, port);
    runs = connect();
    await expectPaired(page);
    await runs.check();
    await expect(panel(page).getByTestId("agent-card")).toHaveCount(4);
    await send(page, "say Still here.\nWhat did I ask first?");
    expect(resumed(4)).toBe(sessions[3]);

    // Near the limit: a warning at 80%, and at 90% an offer to start again from a summary.
    await send(page, "context 165000\nsay Lots of footage read.");
    await expect(ring).toHaveAttribute("data-level", "warn");
    await expect(ring).toHaveAttribute("title", "165k / 200k tokens");
    await expect(panel(page).getByTestId("context-new-chat")).toHaveCount(0);
    await send(page, "context 185000\nsay Even more.");
    await expect(ring).toHaveAttribute("data-level", "full");
    const newest = await lastCard(page).getAttribute("data-session");
    await panel(page).getByTestId("context-new-chat").click();
    // The summary run continues the session in Ask mode; then a new, empty chat starts from it.
    await expect(panel(page).getByTestId("agent-card")).toHaveCount(0, { timeout: 60_000 });
    expect(resumed(7)).toBe(newest);
    expect(runsLogged()[7].prompt).toMatch(/Mode: Ask[\s\S]*Sum up this conversation/);
    await send(page, "say A fresh start.\nCarry on.");
    expect(resumed(8)).toBeNull();
    expect(runsLogged()[8].prompt).toMatch(/A summary of the conversation before this one:[\s\S]*Now:\nsay A fresh start\./);

    // New chat: a fresh session.
    await panel(page).getByTestId("chat-new").click();
    await send(page, "say Hello again.");
    expect(resumed(9)).toBeNull();
  } finally {
    runs.stopAll();
    await companion.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
