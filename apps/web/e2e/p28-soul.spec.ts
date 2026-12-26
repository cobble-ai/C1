import { expect, test, type Page } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { openEditor } from "./helpers";
import { closeKnows, connect, home, jsonLines, openKnows, type Setup } from "./buddy-kit";

/**
 * Prompt 28: Cobble as someone to talk to. A stand-in agent with the real connector and tools, a stand-in Instagram.
 *   1. the back and forth: type an answer, more like that, not that, plan it with its tiny question
 *   2. a skipped answer is never kept, and one kept before is cleaned up
 *   3. "Is this you?" is asked once
 *   4. the mascot follows a real run: thinking, working, done, stuck
 */
const idea = (words: string, ask?: object) => `call ideas ${JSON.stringify({ action: "add", ideas: [{ idea: words, why: "It is your own week.", sources: [{ kind: "memory", id: "$memId" }], ...(ask ? { ask } : {}) }] })}`;
const TALK = [
  { match: "and they answered “A customer emailed at 3 am”", commands: ["call memory_read {}", "sleep 700", idea("Read the 3 am customer email out loud"), "say That email is a story."] },
  { match: "said “more like that” to|and said “more like that”", commands: ["call memory_read {}", "sleep 400", idea("A whole day of customer emails, screen only", { question: "Did you write back?", answers: ["That night", "Next morning"] }), "say Same email, other side."] },
  { match: "They said “not that” to", commands: ["call memory_read {}", "sleep 400", idea("The inbox in silence, captions do the talking"), "say Okay, a different way in."] },
  { match: "Now:\\nPlan this idea: ", commands: ['call offer_angles {"cards":[{"title":"Read it cold","why":"a"},{"title":"Answer line by line","why":"b"}]}', "say Two ways in."] },
];
const EDITOR = [
  { match: "look at it slowly$", commands: ["sleep 1200", "call read_timeline {}", "sleep 1200", "say Looks fine to me."] },
  { match: "break it$", commands: ["call read_timeline {}", "fail The agent stopped before it was done."] },
];
const memory = (page: Page) => page.evaluate(() => localStorage.getItem("cobble-memory") ?? "");
const mascot = (page: Page) => page.getByTestId("mascot");
const ready = (page: Page) => expect(page.getByTestId("home-agent")).toHaveAttribute("data-state", "connected", { timeout: 20_000 });
const NOT_NOW = /skip|not now|no thanks/i;

async function start(page: Page): Promise<Setup> {
  const port = await home(page);
  const setup = await connect(page, port, [], TALK);
  await ready(page);
  return setup;
}

test("1. the idea back and forth: a typed answer, more like that, not that, plan it", async ({ page }) => {
  test.setTimeout(180_000);
  const setup = await start(page);
  try {
    // Nothing known: Cobble opens with one good question, with taps, "Type it" and "Skip".
    await expect(page.getByTestId("talk-question")).toBeVisible();
    expect(await page.getByTestId("talk-answer").count()).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId("talk-skip")).toBeVisible();
    await page.getByTestId("talk-type").click();
    const box = page.getByRole("textbox", { name: "Tell Cobble" });
    await box.fill("A customer emailed at 3 am");
    await box.press("Enter");
    await expect(mascot(page)).toHaveAttribute("data-state", /thinking|working/);
    const words = page.getByTestId("idea-words");
    await expect(words).toHaveText("Read the 3 am customer email out loud", { timeout: 60_000 });
    await expect(page.getByTestId("cobble-reply")).toHaveText("That email is a story.");
    await expect(page.getByTestId("cobble-line")).toHaveCount(1);
    expect(await memory(page)).toContain("A customer emailed at 3 am");

    // A tap instead of a source list: where it came from.
    await page.getByTestId("idea-source-chip").click();
    await expect(page.getByTestId("idea-source")).toContainText("A customer emailed at 3 am");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("idea-source")).toHaveCount(0);

    await page.getByTestId("idea-more").click();
    await expect(words).toHaveText("A whole day of customer emails, screen only", { timeout: 60_000 });
    await page.getByTestId("idea-not").click();
    await expect(words).toHaveText("The inbox in silence, captions do the talking", { timeout: 60_000 });
    // Every turn went through the person's own agent, and nothing it was given is a creator's words.
    const prompts = jsonLines(setup.log).map((line) => line.prompt).filter((prompt) => prompt.startsWith("Today is"));
    expect(prompts).toHaveLength(3);
    expect(prompts[2]).toContain("Not for them, so nothing like: “A whole day of customer emails, screen only”");

    await page.getByTestId("idea-plan").click();
    await expect(page.getByTestId("stage-strip")).toHaveAttribute("data-stage", "angle", { timeout: 60_000 });
    await expect(page.getByTestId("agent-panel")).toContainText("The inbox in silence, captions do the talking");
    await expect(page.getByTestId("angle-card")).toHaveCount(2, { timeout: 60_000 });
  } finally { await setup.companion.close(); }
});

test("1b. plan it asks the idea's one tiny question first, and typing answers it", async ({ page }) => {
  test.setTimeout(180_000);
  const setup = await start(page);
  try {
    await page.getByTestId("talk-type").click();
    await page.getByRole("textbox", { name: "Tell Cobble" }).fill("A customer emailed at 3 am");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("idea-words")).toHaveText("Read the 3 am customer email out loud", { timeout: 60_000 });
    await page.getByTestId("idea-more").click();
    await expect(page.getByTestId("idea-words")).toHaveText("A whole day of customer emails, screen only", { timeout: 60_000 });
    await page.getByTestId("idea-plan").click();
    await expect(page.getByTestId("talk-question")).toHaveText("Did you write back?");
    await page.getByTestId("talk-type").click();
    await page.getByRole("textbox", { name: "Tell Cobble" }).fill("Two days later");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("stage-strip")).toHaveAttribute("data-stage", "angle", { timeout: 60_000 });
    await expect(page.getByTestId("agent-panel")).toContainText("A whole day of customer emails, screen only");
    expect(jsonLines(setup.log).at(-1)!.prompt).toContain("Two days later");
  } finally { await setup.companion.close(); }
});

test("2. a skip is never kept, and one kept before is cleaned up", async ({ page }) => {
  test.setTimeout(120_000);
  const at = Date.now() - 86_400_000;
  await page.addInitScript((when) => {
    if (window !== window.top || localStorage.getItem("cobble-memory")) return;
    localStorage.setItem("cobble-memory", JSON.stringify({ lines: [
      { id: "m-skip01-aa01", kind: "life", text: "Skip", said: "Skip", question: "What surprised you?", from: { where: "answer" }, at: when },
      { id: "m-skip02-aa02", kind: "life", text: "Not now", said: "Not now", question: "What broke?", from: { where: "answer" }, at: when },
    ], gone: [], videos: {} }));
  }, at);
  const setup = await start(page);
  try {
    await expect.poll(() => memory(page)).not.toMatch(NOT_NOW);
    await expect(page.getByTestId("talk-question")).toBeVisible();
    await page.getByTestId("talk-skip").click();
    await expect(page.getByTestId("talk-question")).toHaveCount(0);
    expect(await memory(page)).not.toMatch(NOT_NOW);
    // Typed skips are skips too.
    await page.getByTestId("talk-ask-me").click();
    await page.getByTestId("talk-type").click();
    await page.getByRole("textbox", { name: "Tell Cobble" }).fill("skip");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("cobble-reply")).toHaveText("No problem.");
    expect(await memory(page)).not.toMatch(NOT_NOW);
    await openKnows(page);
    await expect(page.getByTestId("knows-line")).toHaveCount(0);
    await closeKnows(page);
    // Not asked again today.
    await page.reload();
    await expect(page.getByTestId("cobble-says")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("talk-question")).toHaveCount(0);
  } finally { await setup.companion.close(); }
});

test("3. an account with their name is asked about once: is this you?", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("cobble-profile", JSON.stringify({ state: { name: "Reef Walker", firstRunDone: true }, version: 1 })); });
  const setup = await start(page);
  try {
    await openKnows(page, "creator");
    await page.getByTestId("buddy-creator-input").fill("@reefcity");
    await page.getByTestId("buddy-creator-save").click();
    await expect(page.getByTestId("buddy-creator")).toBeVisible();
    await closeKnows(page);
    await expect(page.getByTestId("cobble-says")).toContainText("Is @reefcity you?");
    await page.getByTestId("is-you-yes").click();
    await expect(page.getByTestId("cobble-reply")).toContainText("Then those are your videos.");
    await expect.poll(async () => (await setup.buddy.status()).creators.map((one) => one.own)).toEqual([true]);
    // Leaving Home and coming back doesn't ask again: the answer is kept with the creator.
    await page.evaluate(() => { location.hash = "#/new-video"; });
    await expect(page.getByTestId("new-video-screen")).toBeVisible();
    await page.evaluate(() => { location.hash = "#/home"; });
    await expect(page.getByTestId("cobble-says")).toBeVisible();
    await expect(page.getByTestId("cobble-says")).not.toContainText("Is @reefcity you?");
  } finally { await setup.companion.close(); }
});

test("4. the mascot follows what is really happening: a run, a finish, a failure", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  // No bridge: it sleeps, and says nothing is wrong.
  // Wherever it is: in the chat, or on the timeline's bar while it works there. There is only ever one.
  const cobble = page.getByTestId("mascot");
  await expect(cobble).toHaveAttribute("data-state", "asleep");
  const setup = await connect(page, port, [], EDITOR, "agent-bridge-chip");
  try {
    await expect(cobble).toHaveAttribute("data-state", "idle", { timeout: 15_000 });
    const box = page.getByTestId("agent-panel-input");
    await box.fill("look at it slowly");
    await expect(cobble).toHaveAttribute("data-state", "listening");
    await box.press("Enter");
    await expect(cobble).toHaveAttribute("data-state", /thinking|working/);
    await expect(page.getByTestId("agent-card").last()).toHaveAttribute("data-state", "done", { timeout: 30_000 });
    await expect(cobble).toHaveAttribute("data-state", "done");
    // One small move, then still again.
    await expect(cobble).toHaveAttribute("data-state", "idle", { timeout: 8_000 });
    await box.fill("break it");
    await box.press("Enter");
    await expect(page.getByTestId("agent-card").last()).toHaveAttribute("data-state", "failed", { timeout: 30_000 });
    await expect(cobble).toHaveAttribute("data-state", "stuck");
    // One at a time, and never over the picture.
    await expect(page.getByTestId("mascot")).toHaveCount(1);
    const program = (await page.locator('canvas[aria-label^="Program frame"]').boundingBox())!;
    const at = (await cobble.boundingBox())!;
    expect(at.x + at.width <= program.x || at.y >= program.y + program.height).toBe(true);
  } finally { await setup.companion.close(); }
});

test("4b. with reduced motion Cobble changes its face and does not move", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await home(page);
  const moving = await page.getByTestId("mascot").first().evaluate((el) => el.getAnimations({ subtree: true }).filter((one) => one.playState === "running").length);
  expect(moving).toBe(0);
});
