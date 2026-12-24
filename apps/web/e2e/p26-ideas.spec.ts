import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { Buddy } from "../../../packages/agent-bridge/src/buddy";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { freePort, startCompanion, type Companion } from "./cobble-bridge";
import { FIXTURE_PATH } from "./global-setup";
import { codeAt, creatorStandIn, type StandIn, type StandInReel } from "./ig-standin";

/**
 * Prompt 26: the ideas buddy, end to end, with a stand-in agent (the real connector and tools) and a stand-in
 * Instagram (the real client and the real buddy; nothing reaches instagram.com).
 *   1. save a creator → a check finds 2 new reels → Home shows ideas with sources → Plan this → the angle stage
 *   2. "I left my job in March" → Saved → What Cobble knows → delete → gone from the next run, and it stays gone
 *   3. a login wall → research stops for the day and says so
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = fileURLToPath(new URL("../../../reference/p26-shots/", import.meta.url));
const DAY = 86_400_000;
const NOW = Date.now();

const breakdown = JSON.stringify({ hook: "Opens on the problem", format: "list", pace: "a cut every 3 s", captions: "one word", roll: "face", length: "short", payoff: "at the end", numbers: "4,000 likes", whyItWorked: "A guess: the list keeps moving." });
const PLAYBOOK = [
  {
    match: "^Today is .*Leave the person at most 3 ideas",
    commands: [
      "call memory_read {}", 'call study_reel {"id":"$reelId0"}', `call study_reel {"id":"$reelId0","breakdown":${breakdown}}`,
      `call ideas ${JSON.stringify({ action: "add", ideas: [
        { idea: "Read Cheesy Carl's DMs out loud, one card each", why: "He keeps DMing you, and a list is working right now.", sources: [{ kind: "memory", id: "$memId" }, { kind: "reel", id: "$reel0", take: "a list, one item every 3 seconds" }] },
        { idea: "One small thing from this week, told in three shots", why: "Viewers are asking for the how.", sources: [{ kind: "questions", id: "$reel0", take: "how it was made", questionIds: ["$question0", "$question1"] }], ask: { question: "Did anything surprise you this week?", answers: ["Someone paid", "A bug came back", "Not really"] } },
        { idea: "How you quit and got 900 users", why: "People love it.", sources: [{ kind: "memory", id: "$memId" }] },
      ] })}`,
      "say Two ideas are on Home.",
    ],
  },
  { match: "Now:\\nPlan this idea: ", commands: ['call offer_angles {"cards":[{"title":"Every DM gets a rating","why":"funny"},{"title":"Answer him line by line","why":"plain"},{"title":"The fix he asked for","why":"the work"}]}', "say Three ways in."] },
  { match: "Now:\\nany ideas\\?$", commands: ["call ideas {}", "say These are waiting for you."] },
  { match: "Now:\\nI left my job in March", commands: ['call remember {"said":"I left my job in March","line":"you left your job in March","kind":"life"}', 'call remember {"said":"my doctor said to rest","line":"your doctor said to rest"}', "say What is this one about?"] },
  { match: "Now:\\none more try$", commands: ['call remember {"said":"I left my job in March","line":"you left your job in March"}', "say Okay."] },
  { match: "Now:\\nwhat next$", commands: ["say Pick a day."] },
];

interface Setup { companion: Companion; buddy: Buddy; runs: AgentRuns; standIn: StandIn & { page: { reels: StandInReel[]; wall?: boolean } }; clock: { at: number }; log: string; results: string }

async function home(page: Page): Promise<number> {
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await expect(page.getByTestId("home-ideas")).toBeVisible({ timeout: 60_000 });
  return port;
}

async function connect(page: Page, port: number, reels: StandInReel[]): Promise<Setup> {
  const work = mkdtempSync(join(tmpdir(), "cobble-p26-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(PLAYBOOK));
  const standIn = creatorStandIn(FIXTURE_PATH, { handle: "reefcity", name: "Reef City", reels });
  const clock = { at: NOW - 3 * DAY };
  let runs: AgentRuns | null = null;
  const buddy = new Buddy({ dir: join(work, "buddy"), client: standIn.service.client, busy: () => runs?.busy() != null, now: () => clock.at, pauseMs: 5 });
  const companion = await startCompanion(page, port, { instagram: standIn.service, buddy });
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const log = join(work, "agent.log");
  const results = join(work, "results.log");
  runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_LOG: log, FAKE_AGENT_RESULTS_LOG: results, FAKE_AGENT_RESULT_LAST_SAY: "1" } });
  await expect(page.getByTestId("home-agent")).toHaveAttribute("data-bridge", "paired", { timeout: 15_000 });
  await runs.check();
  return { companion, buddy, runs, standIn: standIn as Setup["standIn"], clock, log, results };
}
const jsonLines = (file: string) => readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, string>);
const shot = async (page: Page, name: string, testId?: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await (testId ? page.getByTestId(testId) : page).screenshot({ path: join(SHOTS, `${name}.png`) });
};
const older = Array.from({ length: 9 }, (_, i): StandInReel => { const at = NOW - (30 + i * 4) * DAY; return { code: codeAt(at, i), at, likes: 1000, comments: 10 }; });
const fresh: StandInReel[] = [
  { code: codeAt(NOW - DAY, 91), at: NOW - DAY, likes: 4000, comments: 200, caption: "The reef nobody told you about, one coral at a time", questions: ["How did you make this?", "what camera is it?", "so good"] },
  { code: codeAt(NOW - 2 * DAY, 92), at: NOW - 2 * DAY, likes: 900, comments: 9 },
];
const send = async (page: Page, words: string) => {
  const box = page.getByTestId("agent-panel").getByTestId("agent-panel-input");
  await box.fill(words);
  await box.press("Enter");
  const turn = page.getByTestId("agent-panel").getByTestId("agent-card").last();
  await expect(turn).toHaveAttribute("data-state", "done", { timeout: 60_000 });
  return turn;
};

test("1. a saved creator's 2 new reels become ideas with sources on Home, and Plan this opens the angle stage", async ({ page }) => {
  test.setTimeout(480_000);
  const port = await home(page);
  // Something they said before, and a video a while ago.
  await page.evaluate((at) => localStorage.setItem("cobble-memory", JSON.stringify({ lines: [{ id: "m-abc123-zz99", kind: "life", text: "Cheesy Carl keeps DMing you", said: "Cheesy Carl keeps DMing me", from: { where: "chat", project: "Fifty bugs" }, at }], gone: [], videos: {} })), NOW - 9 * DAY);
  await page.reload();
  await expect(page.getByTestId("home-ideas")).toBeVisible({ timeout: 60_000 });
  // The first look and the days after it, before today: the creator's usual builds up, 5 reels a day.
  const setup = await connect(page, port, [...older]);
  try {
    await page.getByTestId("buddy-creator-input").fill("https://www.instagram.com/reefcity/");
    await page.getByTestId("buddy-creator-save").click();
    await expect(page.getByTestId("buddy-creator")).toHaveText("@reefcity");
    expect((await setup.buddy.run("asked")).found).toEqual([]);
    setup.clock.at = NOW - 2 * DAY;
    await setup.buddy.run("asked");
    expect((await setup.buddy.status()).reels.filter((reel) => reel.opened)).toHaveLength(9);

    setup.clock.at = Date.now();
    setup.standIn.page.reels = [...fresh, ...older];
    await expect(page.getByTestId("home-agent")).toHaveAttribute("data-state", "connected", { timeout: 20_000 });
    await page.getByTestId("buddy-check-now").click();
    const cards = page.getByTestId("idea-card");
    const pressed = Date.now();
    await expect(cards).toHaveCount(2, { timeout: 300_000 });
    console.log(`P26 check to ideas ${Math.round((Date.now() - pressed) / 1000)} s`);
    await expect(page.getByTestId("buddy-status")).toContainText("Today: 1 of 10 profile checks, 2 of 5 reels", { timeout: 20_000 });
    // Sources, in words made from the facts.
    await expect(cards.nth(0).getByTestId("idea-source")).toHaveText(["You said Cheesy Carl keeps DMing you", /^@reefcity's reel from \w+ did 4× their usual\. The structure: a list, one item every 3 seconds$/]);
    await expect(cards.nth(1).getByTestId("idea-source")).toHaveText(["2 viewers on @reefcity's reel asked about how it was made"]);
    for (const card of await cards.all()) expect(await card.getByTestId("idea-source").count()).toBeGreaterThan(0);
    // The third one made a fact up, and was refused.
    expect(jsonLines(setup.results).filter((line) => line.tool === "ideas").at(-1)?.text).toMatch(/Not kept: “How you quit and got 900 users”/);
    // What the run was given holds no words of the creator's caption, and it had six tools at most.
    const run = jsonLines(setup.log).filter((line) => line.prompt.startsWith("Today is")).at(-1)!;
    expect(run.prompt).not.toContain("nobody told you about");
    expect(run.argv).toContain("WebSearch");
    await expect(page.getByTestId("home-nudge")).toContainText("2 new reels from @reefcity. One's doing 4× their usual.");
    await page.getByTestId("buddy-found").locator("summary").click();
    await expect(page.getByTestId("buddy-better").first()).toContainText("4K likes so far, 4× the 990 average of their last 10. People talk about it more: 50 comments per 1,000 likes, usually 10.");
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "home-ideas");
    await shot(page, "nudge", "home-nudge");
    await shot(page, "buddy-status", "home-ideas");
    // A tiny question's answer stays with the idea and is kept as something they said.
    await cards.nth(1).getByTestId("idea-answer").first().click();
    await expect(cards.nth(1).getByTestId("idea-answered")).toHaveText("Someone paid");

    await cards.nth(0).getByTestId("idea-plan").click();
    await expect(page.getByTestId("stage-strip")).toHaveAttribute("data-stage", "angle", { timeout: 60_000 });
    await expect(page.getByTestId("agent-panel")).toContainText("Read Cheesy Carl's DMs out loud, one card each");
    await expect(page.getByTestId("angle-card")).toHaveCount(3, { timeout: 60_000 });
    const planned = jsonLines(setup.log).at(-1)!.prompt;
    expect(planned).toContain("a starting point, not their words and not a fact about them");
    expect(planned).toContain("You said Cheesy Carl keeps DMing you");
    await shot(page, "plan-this");

    // "any ideas?" in Plan: the one still waiting, with the same source.
    const turn = await send(page, "any ideas?");
    await expect(turn.getByTestId("idea-card")).toHaveCount(1);
    await expect(turn.getByTestId("idea-source")).toHaveText("2 viewers on @reefcity's reel asked about how it was made");
    await shot(page, "any-ideas");
  } finally {
    await setup.companion.close();
  }
});

test("2. what they say is saved with Undo, shows in What Cobble knows, and a deleted line is gone for good", async ({ page }) => {
  test.setTimeout(180_000);
  const port = await home(page);
  const setup = await connect(page, port, [...older]);
  try {
    await page.getByTestId("home-plan-video").click();
    await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
    const box = page.getByTestId("script-start").locator("textarea");
    await box.fill("I left my job in March and my doctor said to rest");
    await box.press("Enter");
    const saved = page.getByTestId("saved-line");
    await expect(saved).toHaveText("Saved: you left your job in MarchUndo", { timeout: 60_000 });
    // The health line was refused, quietly.
    await expect(page.getByTestId("agent-panel").getByTestId("agent-card").last()).toHaveAttribute("data-state", "done", { timeout: 60_000 });
    expect(jsonLines(setup.results).filter((line) => line.tool === "remember").map((line) => /^(Done|Not saved. That is sensitive)/.exec(line.text)?.[0])).toEqual(["Done", "Not saved. That is sensitive"]);
    await shot(page, "saved-line");
    await send(page, "what next");
    expect(jsonLines(setup.log).at(-1)!.prompt).toContain("They said: You left your job in March");

    await page.goto(`/?bridgePort=${port}#/home`);
    await page.getByTestId("profile-menu").click();
    await page.getByTestId("menu-settings").click();
    await page.getByTestId("settings-knows").click();
    const lines = page.getByTestId("knows-line");
    await expect(lines).toHaveCount(1);
    await expect(lines.first()).toContainText("You left your job in March");
    await expect(lines.first()).toContainText("You said it in “Untitled video”");
    await shot(page, "what-cobble-knows");
    await lines.first().getByTestId("knows-delete").click();
    await expect(page.getByTestId("knows-empty")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("cobble-memory"))).not.toMatch(/job/i);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await page.getByTestId("project-card").first().getByTestId("project-next").click();
    await expect(page.getByTestId("agent-panel")).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await setup.buddy.status()).running).toBe(false);
    await setup.runs.check();
    await send(page, "one more try");
    const last = jsonLines(setup.log).at(-1)!.prompt;
    expect(last.slice(0, last.lastIndexOf("Now:"))).not.toMatch(/left your job/i);
    expect(jsonLines(setup.results).at(-1)!.text).toMatch(/They deleted this line before/);
    // The old card stays in the chat, without the words.
    await expect(page.getByTestId("saved-line")).toHaveText("Not saved.");
  } finally {
    await setup.companion.close();
  }
});

test("3. a login wall stops the research for the day, and Home says so", async ({ page }) => {
  test.setTimeout(120_000);
  const port = await home(page);
  const setup = await connect(page, port, [...older]);
  setup.clock.at = Date.now();
  setup.standIn.page.wall = true;
  try {
    await page.getByTestId("buddy-creator-input").fill("@reefcity");
    await page.getByTestId("buddy-creator-save").click();
    await expect(page.getByTestId("buddy-creator")).toBeVisible();
    await page.getByTestId("buddy-check-now").click();
    await expect(page.getByTestId("buddy-stopped")).toHaveText("Instagram asked for a login, so Cobble stopped looking for today. It never logs in. It looks again tomorrow.", { timeout: 30_000 });
    await expect(page.getByTestId("buddy-check-now")).toBeDisabled();
    const before = setup.standIn.requests.length;
    await setup.buddy.run("asked");
    expect(setup.standIn.requests.length).toBe(before);
    expect(before).toBeLessThanOrEqual(2);
    await shot(page, "stopped-day", "home-ideas");
  } finally {
    await setup.companion.close();
  }
});
