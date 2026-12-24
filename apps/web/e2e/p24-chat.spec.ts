import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion, type Companion } from "./cobble-bridge";
import { openEditor } from "./helpers";

/**
 * Prompt 24: the chat, working properly, end to end with a stand-in agent (fake-agent.mjs speaks Claude Code's
 * stream-json and calls the real tools through the real connector).
 *   1. send → the working line within 100 ms → its label follows the steps → done → a collapsed one-line summary
 *   2. pick a choice → a run starts and its result shows
 *   3. Retry on the first message after two more turns → one turn, the plan back at the checkpoint, ‹ 2 / 2 ›
 *   4. Edit a message → the same
 *   5. a stale bridge → the Restart line, then the waiting message goes by itself
 *   6. two rounds of angle cards → one live set
 *   7. 1 to 4 in the editor, with the timeline restored
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = fileURLToPath(new URL("../../../reference/p24-shots/", import.meta.url));

type Hook = { __openreelE2E: { project: { getState(): any } } };
const planLines = (page: Page) => page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan?.plan.lines ?? []).map((l: { text: string }) => l.text));
const clipCount = (page: Page) => page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.timeline.tracks as Array<{ clips: unknown[] }>).reduce((n, t) => n + t.clips.length, 0));

const plan = (...texts: string[]) => `call plan_set ${JSON.stringify({ lines: texts.map((text, i) => ({ role: i === 0 ? "hook" : "line", text, layout: "face-close" })) })}`;
const ANGLES = (title: string) => `call offer_angles ${JSON.stringify({ cards: [{ title: `${title} one`, why: "plain" }, { title: `${title} two`, why: "funny" }, { title: `${title} three`, why: "short" }] })}`;
const PLAYBOOK = [
  // 1: a run with two steps, a pause before each so the label can be seen changing, and a streamed reply.
  { match: "Now:\\nLet's plan a video", commands: ["sleep 700", "call read_past_videos {}", "sleep 900", ANGLES("Carl"), "sleep 1200", "stream Three angles are in the chat. Pick one."] },
  // 2: a choice, then its answer makes a view.
  { match: "Now:\\nMake me a view$", commands: ['call script_offer_choices {"question":"Want a storyboard or a Film view for the shoot?","options":["Storyboard","Film view","Not now"]}', "say Pick one."] },
  { match: "Now:\\nStoryboard$", commands: ["sleep 300", 'call canvas_create {"title":"Storyboard","template":"storyboard"}', "say Made the storyboard."] },
  // 3 and 4: each message writes a different script; the retried one waits first, so the checkpoint can be seen.
  { match: "Now:\\none$", commands: ["sleep 1500", plan("One hook", "One line"), "say Wrote one."] },
  { match: "Now:\\ntwo again$", commands: [plan("Two again hook", "Two again line"), "say Wrote two again."] },
  { match: "Now:\\ntwo$", commands: [plan("Two hook", "Two line"), "say Wrote two."] },
  { match: "Now:\\nthree$", commands: [plan("Three hook", "Three line"), "say Wrote three."] },
  // 6: two rounds of angle cards.
  { match: "Now:\\nangles please$", commands: [ANGLES("First"), "say Pick one."] },
  { match: "Now:\\nother angles$", commands: [ANGLES("Second"), "say Pick one of these."] },
  { match: "Now:\\nhello after restart$", commands: ["say Here now."] },
];

interface Setup { companion: Companion; port: number; work: string; runs: AgentRuns; restart: () => Promise<void>; close: () => Promise<void> }

async function connect(page: Page, port: number, options: { stamp?: string; plan?: boolean } = {}): Promise<Setup> {
  const work = mkdtempSync(join(tmpdir(), "cobble-p24-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(PLAYBOOK));
  const sessionFile = join(work, "session.json");
  const env = { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_STREAM_MS: "60", FAKE_AGENT_RESULT_LAST_SAY: "1" };
  const state = {} as Setup;
  let restarted: () => void = () => undefined;
  const start = async (stamp?: string, token?: string) => {
    const companion = await startCompanion(page, port, { ...(stamp ? { stamp } : {}), ...(token ? { token } : {}) });
    writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
    // Restart, as pnpm cobble does it: this bridge goes, a fresh one (the right stamp) comes up on the same port.
    const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env, onRestart: () => {
      void (async () => {
        await companion.close();
        Object.assign(state, await start(undefined, companion.token));
        restarted();
      })();
    } });
    return { companion, runs };
  };
  Object.assign(state, await start(options.stamp));
  if (options.stamp) await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-bridge", "paired", { timeout: 15_000 });
  else await expectPaired(page);
  await state.runs.check();
  state.port = port;
  state.work = work;
  state.restart = () => new Promise<void>((resolve) => { restarted = resolve; });
  state.close = async () => { await state.companion.close(); };
  return state;
}

async function planScreen(page: Page, options: { stamp?: string; plan?: boolean } = {}): Promise<Setup> {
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
  const setup = await connect(page, port, options);
  if (options.plan !== false) {
    // Past the start screen: a short plan, as the agent would write it, so the chat is on screen.
    const mcp = setup.companion.mcp("claude-code");
    expect(await mcp.call("plan_set", { lines: [{ role: "hook", text: "Start hook", layout: "face-close" }, { text: "Start line", layout: "face-close" }] })).toMatch(/^Done/);
    await expect(page.getByTestId("script-chat")).toBeVisible({ timeout: 30_000 });
  }
  return setup;
}

const chat = (page: Page) => page.getByTestId("agent-panel");
const turns = (page: Page) => chat(page).getByTestId("agent-card");

/** Count, in the page, how long after the person's Enter or click the newest working line appears. */
async function watchWorkLine(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __p24: { sent: number; shown: number } };
    w.__p24 = { sent: 0, shown: 0 };
    const count = () => document.querySelectorAll('[data-testid="agent-work"][data-state="live"]').length;
    const mark = () => { if (!w.__p24.sent) w.__p24.sent = performance.now(); };
    document.addEventListener("keydown", (event) => { if (event.key === "Enter") mark(); }, { capture: true, once: true });
    document.addEventListener("click", mark, { capture: true, once: true });
    const watch = new MutationObserver(() => { if (!w.__p24.shown && w.__p24.sent && count() > 0) { w.__p24.shown = performance.now(); watch.disconnect(); } });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
}
const workLineDelay = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __p24: { sent: number; shown: number } };
  return w.__p24.shown && w.__p24.sent ? w.__p24.shown - w.__p24.sent : -1;
});

async function send(page: Page, words: string): Promise<void> {
  const box = chat(page).getByTestId("agent-panel-input");
  await box.fill(words);
  await box.press("Enter");
}
async function sendAndWait(page: Page, words: string): Promise<Locator> {
  const before = await turns(page).count();
  await send(page, words);
  await expect(turns(page)).toHaveCount(before + 1);
  const turn = turns(page).last();
  await expect(turn).toHaveAttribute("data-state", "done", { timeout: 60_000 });
  return turn;
}
const shot = async (target: Page | Locator, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await target.screenshot({ path: join(SHOTS, `${name}.png`) });
};
/** Hover a message you sent: its row appears. */
async function hoverMessage(turn: Locator): Promise<Locator> {
  await turn.getByTestId("user-message").hover();
  const actions = turn.getByTestId("message-actions");
  await expect(actions).toBeVisible();
  return actions;
}

test("1. the working line shows within 100 ms, follows the steps, and folds into a one-line summary", async ({ page }) => {
  test.setTimeout(180_000);
  const run = await planScreen(page);
  try {
    await watchWorkLine(page);
    await send(page, "Let's plan a video. This guy called Cheesy Carl, he's telling me to fix my app, and I fix it.");
    const turn = turns(page).last();
    const label = turn.getByTestId("agent-work-label");
    await expect(turn.getByTestId("agent-work")).toHaveAttribute("data-state", "live");
    await expect(label).toHaveText("Thinking");
    const delay = await workLineDelay(page);
    console.log(`P24 working line after ${delay.toFixed(1)} ms`);
    expect(delay).toBeGreaterThanOrEqual(0);
    expect(delay).toBeLessThan(100);
    await expect(turn.getByTestId("agent-work-time")).toHaveText(/^\d+s$/);
    await shot(chat(page), "working");
    await expect(label).toHaveText("Looking at your past videos", { timeout: 20_000 });
    await expect(label).toHaveText("Finding angles", { timeout: 20_000 });
    // Opened while it works: the steps, live.
    await turn.getByTestId("agent-work").click();
    await expect(turn.getByTestId("agent-work-details")).toBeVisible();
    await expect(turn.getByTestId("agent-card-step")).toHaveCount(2);
    await shot(chat(page), "working-opened");
    await turn.getByTestId("agent-work").click();
    // The reply streams as it is written.
    await expect(turn.getByTestId("agent-card-streaming")).toBeVisible({ timeout: 20_000 });
    await expect(turn).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    const work = turn.getByTestId("agent-work");
    await expect(work).toHaveAttribute("aria-expanded", "false");
    await expect(label).toHaveText("Looked at your past videos and found angles");
    await expect(turn.getByTestId("agent-work-time")).toHaveText(/^· \d+s$/);
    // The reply: the answer only. No steps, no "I read", no "What changed", no status words, no Stop or Undo.
    await expect(turn.getByTestId("agent-card-result")).toHaveText("Three angles are in the chat. Pick one.");
    await expect(turn.getByTestId("agent-card-step")).toHaveCount(0);
    await expect(turn).not.toContainText("I read");
    await expect(turn.getByTestId("agent-card-change")).toHaveCount(0);
    await expect(page.getByTestId("agent-status")).toHaveCount(0);
    await expect(page.getByTestId("agent-card-stop")).toHaveCount(0);
    await expect(page.getByTestId("agent-card-undo")).toHaveCount(0);
    await expect(page.getByTestId("agent-card-retry")).toHaveCount(0);
    await expect(page.getByTestId("agent-animations")).toHaveCount(0);
    // Under the reply, only Copy.
    await expect(turn.getByTestId("agent-card-copy")).toBeVisible();
    // The cards it offered sit inside this reply.
    await expect(turn.getByTestId("angle-offer")).toHaveCount(1);
    await expect(chat(page).getByTestId("agent-panel-input")).toHaveAttribute("placeholder", "Reply");
    await shot(chat(page), "done");
    await work.click();
    await expect(turn.getByTestId("agent-card-step")).toHaveCount(2);
    await shot(chat(page), "done-opened");
    await work.click();
    // Hover your own message: when, Copy, Edit, Retry.
    const actions = await hoverMessage(turn);
    await expect(actions.getByTestId("message-time")).toHaveText("just now");
    await expect(actions.getByTestId("message-time")).toHaveAttribute("title", /\d{4}/);
    await expect(actions.getByTestId("message-copy")).toBeVisible();
    await expect(actions.getByTestId("message-edit")).toBeVisible();
    await expect(actions.getByTestId("message-retry")).toBeVisible();
    await shot(chat(page), "hover-row");
    // Hidden otherwise.
    await page.mouse.move(5, 5);
    await expect(actions).toBeHidden();
    // Keyboard reaches it.
    await turn.locator(".cb-msg-user").focus();
    await expect(actions).toBeVisible();
  } finally {
    await run.close();
  }
});

test("2. picking a choice starts a run within 100 ms, and its result shows; the answer folds to question and answer", async ({ page }) => {
  test.setTimeout(180_000);
  const run = await planScreen(page);
  try {
    await sendAndWait(page, "Make me a view");
    const asked = turns(page).first();
    await expect(asked.getByTestId("script-choice")).toBeVisible();
    await watchWorkLine(page);
    await asked.getByTestId("script-choice-option").filter({ hasText: "Storyboard" }).click();
    await expect(turns(page)).toHaveCount(2);
    const delay = await workLineDelay(page);
    console.log(`P24 working line after a pick ${delay.toFixed(1)} ms`);
    expect(delay).toBeGreaterThanOrEqual(0);
    expect(delay).toBeLessThan(100);
    const answer = turns(page).last();
    // The run's reply comes after the question, where the person is looking.
    await expect(answer.getByTestId("agent-work")).toBeVisible();
    await expect(answer).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    await expect(answer.getByTestId("agent-card-result")).toHaveText("Made the storyboard.");
    // The view it made: saved on the project, with its tab beside the script.
    await expect.poll(() => page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.planCanvases ?? []).map((c: { template: string }) => c.template))).toEqual(["storyboard"]);
    await expect(page.getByTestId("script-tab-canvas")).toHaveCount(1);
    // Answered: a quiet block with the question and the answer.
    const block = asked.getByTestId("answered-block");
    await expect(block).toContainText("Want a storyboard or a Film view for the shoot?");
    await expect(block.getByTestId("answered-answer")).toHaveText("Storyboard");
    await expect(asked.getByTestId("script-choice")).toHaveCount(0);
    await shot(chat(page), "answered-choice");
    // Clicking it opens it again; another answer works like Edit: back to before the answer, then the new one.
    await block.click();
    await expect(asked.getByTestId("answered-open")).toBeVisible();
    await asked.getByTestId("script-choice-option").filter({ hasText: "Not now" }).click();
    await expect(turns(page)).toHaveCount(2);
    await expect(turns(page).last().getByTestId("user-message")).toContainText("Not now");
    await expect(turns(page).last()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    await expect(turns(page).last().getByTestId("message-versions")).toHaveAttribute("data-of", "2");
  } finally {
    await run.close();
  }
});

test("3. Retry on the first message after two more turns runs it in place, from its checkpoint; ‹ 2 / 2 › brings the old one back", async ({ page }) => {
  test.setTimeout(180_000);
  const run = await planScreen(page);
  try {
    await sendAndWait(page, "one");
    await sendAndWait(page, "two");
    await sendAndWait(page, "three");
    expect(await planLines(page)).toEqual(["Three hook", "Three line"]);
    const first = turns(page).first();
    const actions = await hoverMessage(first);
    await actions.getByTestId("message-retry").click();
    // In place: one turn, the same words, and the plan is the checkpoint's while it runs again.
    await expect(turns(page)).toHaveCount(1);
    await expect(turns(page).first().getByTestId("user-message")).toContainText("one");
    await expect(turns(page).first()).toHaveAttribute("data-state", /starting|running/);
    expect(await planLines(page)).toEqual(["Start hook", "Start line"]);
    await expect(turns(page).first()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    expect(await planLines(page)).toEqual(["One hook", "One line"]);
    expect(await chat(page).locator(".cb-msg-user").allTextContents()).toEqual(["one"]);
    const versions = turns(page).first().getByTestId("message-versions");
    await expect(versions).toHaveAttribute("data-at", "2");
    await expect(versions).toHaveAttribute("data-of", "2");
    await expect(versions).toContainText("2 / 2");
    await shot(chat(page), "versions");
    // ‹ : the old version, its replies and its state.
    await versions.getByTestId("message-version-prev").click();
    await expect(turns(page)).toHaveCount(3);
    expect(await chat(page).locator(".cb-msg-user").allTextContents()).toEqual(["one", "two", "three"]);
    await expect.poll(() => planLines(page)).toEqual(["Three hook", "Three line"]);
    await expect(turns(page).first().getByTestId("message-versions")).toHaveAttribute("data-at", "1");
    // › : and the new one again.
    await turns(page).first().getByTestId("message-version-next").click();
    await expect(turns(page)).toHaveCount(1);
    await expect.poll(() => planLines(page)).toEqual(["One hook", "One line"]);
  } finally {
    await run.close();
  }
});

test("4. Edit a message: new words in place, from its checkpoint, with versions", async ({ page }) => {
  test.setTimeout(180_000);
  const run = await planScreen(page);
  try {
    await sendAndWait(page, "one");
    await sendAndWait(page, "two");
    await sendAndWait(page, "three");
    const second = turns(page).nth(1);
    const actions = await hoverMessage(second);
    await actions.getByTestId("message-edit").click();
    const box = second.getByTestId("message-edit-input");
    await expect(box).toHaveValue("two");
    await box.fill("two again");
    await second.getByTestId("message-edit-send").click();
    await expect(turns(page)).toHaveCount(2);
    await expect(turns(page).last()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    expect(await chat(page).locator(".cb-msg-user").allTextContents()).toEqual(["one", "two again"]);
    expect(await planLines(page)).toEqual(["Two again hook", "Two again line"]);
    const versions = turns(page).last().getByTestId("message-versions");
    await expect(versions).toContainText("2 / 2");
    await versions.getByTestId("message-version-prev").click();
    await expect(turns(page)).toHaveCount(3);
    expect(await chat(page).locator(".cb-msg-user").allTextContents()).toEqual(["one", "two", "three"]);
    await expect.poll(() => planLines(page)).toEqual(["Three hook", "Three line"]);
  } finally {
    await run.close();
  }
});

test("prompt 25: after a page reload, the chat is there and Retry still goes back to the message's checkpoint", async ({ page }) => {
  test.setTimeout(180_000);
  let run = await planScreen(page);
  try {
    await sendAndWait(page, "one");
    await sendAndWait(page, "two");
    expect(await planLines(page)).toEqual(["Two hook", "Two line"]);
    // The app saves on its own; wait for that, then reload the tab.
    await page.waitForTimeout(3_000);
    const { port } = run;
    await run.close();
    await page.reload();
    // Outside pnpm cobble a reloaded page has a new token, so a companion with that one takes the old one's place.
    run = await connect(page, port, {});
    await expect(turns(page)).toHaveCount(2, { timeout: 60_000 });
    await expect.poll(() => planLines(page), { timeout: 30_000 }).toEqual(["Two hook", "Two line"]);
    await expectPaired(page);
    const actions = await hoverMessage(turns(page).first());
    await actions.getByTestId("message-retry").click();
    await expect(turns(page)).toHaveCount(1);
    // The checkpoint, from before the reload: the plan as it was before "one".
    await expect.poll(() => planLines(page)).toEqual(["Start hook", "Start line"]);
    await expect(turns(page).first()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    expect(await planLines(page)).toEqual(["One hook", "One line"]);
    // ‹ : the other version, its two turns and its plan.
    await turns(page).first().getByTestId("message-versions").getByTestId("message-version-prev").click();
    await expect(turns(page)).toHaveCount(2);
    await expect.poll(() => planLines(page)).toEqual(["Two hook", "Two line"]);
  } finally {
    await run.close();
  }
});

test("5. a stale bridge: the Restart line, no run, then the waiting message goes by itself", async ({ page }) => {
  test.setTimeout(180_000);
  const run = await planScreen(page, { stamp: "0.1.0+older" });
  try {
    await send(page, "hello after restart");
    const line = chat(page).getByTestId("bridge-restart-line");
    await expect(line).toBeVisible();
    await expect(line).toContainText("Cobble updated. Restart the bridge to carry on.");
    await expect(turns(page)).toHaveCount(0);
    await expect(chat(page).getByTestId("agent-card-waiting")).toContainText("hello after restart");
    await shot(chat(page), "restart-line");
    const back = run.restart();
    await line.getByTestId("bridge-restart").click();
    await back;
    // The fresh bridge pairs, and the message goes without another press.
    await expect(turns(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(turns(page).first()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    await expect(turns(page).first().getByTestId("agent-card-result")).toHaveText("Here now.");
    await expect(chat(page).getByTestId("bridge-restart-line")).toHaveCount(0);
  } finally {
    await run.close();
  }
});

test("6. two rounds of angle cards: only the newest set is on screen", async ({ page }) => {
  test.setTimeout(180_000);
  const run = await planScreen(page);
  try {
    await sendAndWait(page, "angles please");
    await expect(chat(page).getByTestId("angle-offer")).toHaveCount(1);
    await sendAndWait(page, "other angles");
    // The first set was never answered and was replaced: it is gone. One live set.
    await expect(chat(page).getByTestId("angle-offer")).toHaveCount(1);
    await expect(chat(page).locator('[data-testid="angle-offer"][data-open]')).toHaveCount(1);
    await expect(chat(page).getByTestId("angle-offer")).toContainText("Second one");
    await expect(chat(page)).not.toContainText("First one");
    // Answered, it folds to the question and the answer.
    await chat(page).getByTestId("angle-card").first().click();
    await expect(turns(page)).toHaveCount(3);
    // The typed message answered the first set, so it folded too: two quiet blocks, no live cards.
    await expect(chat(page).getByTestId("answered-block")).toHaveCount(2);
    await expect(chat(page).getByTestId("answered-block").first().getByTestId("answered-answer")).toHaveText("other angles");
    await expect(chat(page).getByTestId("answered-block").last()).toContainText("Which way in?");
    await expect(chat(page).getByTestId("answered-block").last().getByTestId("answered-answer")).toHaveText("Second one");
    await expect(chat(page).locator('[data-testid="angle-offer"][data-open]')).toHaveCount(0);
  } finally {
    await run.close();
  }
});

test("7. the editor's chat: the working line, Retry and Edit with versions, and checkpoints restore the timeline", async ({ page }) => {
  test.setTimeout(240_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const run = await connect(page, port);
  try {
    const clipsAtStart = await clipCount(page);
    const ids = await page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.timeline.tracks as Array<{ clips: Array<{ id: string; startTime: number }> }>).flatMap((t) => t.clips).sort((a, b) => a.startTime - b.startTime).map((c) => c.id));
    const split = (time: number) => `call edit_split {"clipId":"${ids[0]}","time":${time}}`;
    // 1: the working line, then a summary.
    await watchWorkLine(page);
    await send(page, `sleep 400\n${split(2)}`);
    const first = turns(page).first();
    await expect(first.getByTestId("agent-work")).toBeVisible();
    expect(await workLineDelay(page)).toBeLessThan(100);
    await expect(first).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    await expect(first.getByTestId("agent-work-label")).toHaveText("Split a clip");
    await expect(first.getByTestId("agent-card-step")).toHaveCount(0);
    // In the editor, "What changed" shows when the timeline did change.
    await expect(first.getByTestId("agent-card-change")).toContainText("Now 2 clips");
    expect(await clipCount(page)).toBe(clipsAtStart + 1);
    await shot(chat(page), "editor-done");
    await sendAndWait(page, `call edit_split {"clipId":"${ids[0]}","time":1}`);
    await sendAndWait(page, "say Nothing to change.");
    expect(await clipCount(page)).toBe(clipsAtStart + 2);
    // 3: Retry the first: back to its checkpoint (the timeline as it was), run again in place.
    await (await hoverMessage(first)).getByTestId("message-retry").click();
    await expect(turns(page)).toHaveCount(1);
    await expect(turns(page).first()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    expect(await clipCount(page)).toBe(clipsAtStart + 1);
    const versions = turns(page).first().getByTestId("message-versions");
    await expect(versions).toContainText("2 / 2");
    await versions.getByTestId("message-version-prev").click();
    await expect(turns(page)).toHaveCount(3);
    await expect.poll(() => clipCount(page)).toBe(clipsAtStart + 2);
    await turns(page).first().getByTestId("message-version-next").click();
    await expect.poll(() => clipCount(page)).toBe(clipsAtStart + 1);
    // 4: Edit it to do nothing: the timeline goes back to the start.
    const only = turns(page).first();
    await (await hoverMessage(only)).getByTestId("message-edit").click();
    await only.getByTestId("message-edit-input").fill("say Leave it.");
    await only.getByTestId("message-edit-send").click();
    await expect(turns(page).first()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    await expect(turns(page).first().getByTestId("agent-card-result")).toHaveText("Leave it.");
    expect(await clipCount(page)).toBe(clipsAtStart);
    await expect(turns(page).first().getByTestId("message-versions")).toContainText("3 / 3");
    // Nothing changed on the timeline: no "What changed".
    await expect(turns(page).first().getByTestId("agent-card-change")).toHaveCount(0);
  } finally {
    await run.close();
  }
});
