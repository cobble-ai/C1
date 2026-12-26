import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";
import { FIXTURE_PATH } from "./global-setup";
import { instagramStandIn, type StandIn } from "./ig-standin";

/**
 * Prompt 19: Instagram in the Script screen, end to end, with a stand-in bridge (the bridge's real Instagram client and
 * routes, answered from the recorded, stripped fixtures) and a stand-in agent. Nothing reaches instagram.com.
 *   paste a profile link in the chat -> grid -> Show more -> reel -> Use as inspiration -> studying -> card with a
 *   breakdown -> a Format & hook card names the reel with its real numbers -> delete the video, keep the notes
 * Also: no bridge, and a dropped mp4. P19_SHOTS=<dir> saves pictures.
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = process.env.P19_SHOTS;

/**
 * A picture for reference/p19-shots. The app is dark only for now (it still loads docs/brand/tokens.css; the light
 * tokens in docs/design are not wired in), so there is one picture per step, not a light and a dark one. With a
 * locator, just that part (scrolled into view).
 */
async function shot(page: Page, name: string, part?: Locator) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  if (part) await part.screenshot({ path: join(SHOTS, `${name}.png`) });
  else await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function planAVideo(page: Page, port: number) {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
}

const REEL_NAME = "@natgeo's reel Dg9JAcch-b6";
const BREAKDOWN = {
  hook: "Opens on the reef with no words; the first line comes at about 1 s",
  format: "Nature b-roll with a short voice-over, three scenes",
  pace: "A cut every few seconds",
  captions: "None seen",
  roll: "All b-roll, no speaker on camera",
  length: "About 6 s; the payoff (the last scene) lands near the end",
  payoff: "The last scene",
  numbers: "115.4K likes and 450 comments; views hidden when signed out",
  whyItWorked: "A guess: it is short and the reveal comes last, so people watch to the end.",
};
const FORMATS = {
  cards: [
    { format: "Reveal at the end", hook: "Wait for the last shot.", length: "about 15 s", why: "like the reel you studied", source: "inspiration", sourceName: REEL_NAME },
    { format: "Storytime", hook: "4 days ago I launched and…", length: "about 40 s", source: "common" },
  ],
};

async function withBridge(page: Page, rules: Array<{ match: string; commands: string[] }>, body: (standIn: StandIn, prompts: () => string) => Promise<void>) {
  const port = await freePort();
  await planAVideo(page, port);
  const work = mkdtempSync(join(tmpdir(), "cobble-reels-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(rules));
  const standIn = instagramStandIn(FIXTURE_PATH);
  const companion = await startCompanion(page, port, { instagram: standIn.service });
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const log = join(work, "agent.log");
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_LOG: log } });
  try {
    await expectPaired(page);
    await runs.check();
    await expect(page.getByTestId("script-start").getByRole("heading")).toHaveText("What happened this week?", { timeout: 30_000 });
    await body(standIn, () => (existsSync(log) ? readFileSync(log, "utf8") : ""));
  } finally {
    runs.stopAll();
    await companion.close();
  }
}

test("stand-in bridge: paste a profile link, grid, Show more, reel, Use as inspiration, studying, breakdown, a format card names the reel, delete the video and keep the notes", async ({ page }) => {
  test.setTimeout(720_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const outside: string[] = [];
  // Pictures come through the bridge (/ig/thumb?u=…), so only a request whose own host is Instagram's counts.
  page.on("request", (request) => { if (/(^|\.)(instagram\.com|cdninstagram\.com|fbcdn\.net)$/.test(new URL(request.url()).hostname)) outside.push(request.url()); });
  await withBridge(page, [
    { match: "^I picked a reel to study: ", commands: ['call study_reel {"id":"$inspId"}', `call study_reel ${JSON.stringify({ id: "$inspId", breakdown: BREAKDOWN })}`, "say It's short and saves its reveal for the last shot."] },
    { match: "^here's the reef thing", commands: ['call set_brief {"story":"the reef thing","angle":"The reveal at the end"}', "call list_inspiration {}", `call offer_formats ${JSON.stringify(FORMATS)}`] },
    { match: "instagram\\.com/natgeo", commands: ["say That's @natgeo's profile. Tick the reels you like and press Study, or open one."] },
  ], async (standIn, prompts) => {
    // Paste a profile link in the chat: the tab opens, Claude says what it is and waits.
    await page.getByTestId("script-start-input").fill("look at https://www.instagram.com/natgeo/?igsh=abc");
    await page.getByTestId("script-start-send").click();
    const pane = page.getByTestId("ig-pane");
    await expect(pane).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("script-tab-inspiration")).toHaveAttribute("aria-selected", "true");
    const profile = pane.getByTestId("ig-profile");
    await expect(profile).toContainText("National Geographic", { timeout: 30_000 });
    await expect(profile).toContainText("@natgeo");
    await expect(pane.getByTestId("ig-tile")).toHaveCount(12);
    // Claude was told what was pasted, that it is open, and to wait for a pick.
    await expect.poll(prompts, { timeout: 30_000 }).toContain("The person pasted an Instagram link: the profile @natgeo. Cobble opened it in the Inspiration tab");
    expect(prompts()).toContain("Never ask to open Instagram yourself");
    await shot(page, "1-profile");

    // Show more: 12 more, then no more.
    await pane.getByTestId("ig-more").click();
    await expect(pane.getByTestId("ig-tile")).toHaveCount(24, { timeout: 30_000 });
    await expect(pane.getByTestId("ig-more")).toHaveCount(0);

    // A reel: plays from the downloaded copy.
    await pane.locator('[data-testid="ig-tile"][data-code="Dg9JAcch-b6"]').click();
    const reel = pane.getByTestId("ig-reel");
    await expect(reel).toBeVisible();
    await expect(reel.getByTestId("ig-video")).toHaveAttribute("src", /^blob:/, { timeout: 60_000 });
    await expect(reel).toContainText("115.4K");
    await shot(page, "2-reel");

    // Use as inspiration: studying, then a card with Claude's breakdown.
    await reel.getByTestId("ig-use").click();
    await expect(pane.getByTestId("ig-study-progress")).toContainText("Studying", { timeout: 30_000 });
    await shot(page, "3-studying");
    const card = pane.getByTestId("ig-studied").first();
    await expect(card).toBeVisible({ timeout: 240_000 });
    // The hook first; the rest of the breakdown, and deleting, are behind More (prompt 28).
    await expect(card.getByTestId("insp-breakdown")).toContainText("Hook", { timeout: 360_000 });
    await card.getByTestId("insp-more").click();
    await expect(card.getByTestId("insp-breakdown")).toContainText("Why it may have worked");
    await expect(card.getByTestId("insp-breakdown")).toContainText("A guess: it is short");
    await shot(page, "4-studied-card", card);

    // Format & hook: a card names the studied reel with its real numbers, with a thumbnail that opens the reel.
    await page.locator(".cb-s2-chat textarea").fill("here's the reef thing: the shot at the end got everyone");
    await page.locator(".cb-s2-chat textarea").press("Enter");
    const source = page.getByTestId("format-source").first();
    await expect(source).toContainText("like @natgeo's reel (115.4K likes)", { timeout: 60_000 });
    await expect(source.getByTestId("format-reel-thumb")).toBeVisible();
    await shot(page, "5-format-card", page.getByTestId("format-card").first());
    await source.getByTestId("format-reel-thumb").click();
    await expect(pane.getByTestId("ig-reel")).toHaveAttribute("data-code", "Dg9JAcch-b6");

    // Delete the video, keep the notes: the file leaves the bridge's data folder, the card stays.
    await pane.getByRole("button", { name: /back/i }).first().click().catch(() => undefined);
    const studied = page.getByTestId("ig-studied").first();
    if ((await studied.getByTestId("insp-more").getAttribute("aria-expanded")) === "false") await studied.getByTestId("insp-more").click();
    await studied.getByTestId("insp-delete-video").click();
    await expect(studied.getByTestId("insp-delete-video")).toHaveCount(0, { timeout: 15_000 });
    await expect(studied.getByTestId("insp-breakdown")).toBeVisible();
    expect(existsSync(join(standIn.cacheDir, "reels", "Dg9JAcch-b6", "video.mp4"))).toBe(false);
    expect(existsSync(join(standIn.cacheDir, "reels", "Dg9JAcch-b6", "reel.json"))).toBe(true);

    // The page itself never talked to Instagram; the stand-in got only the requests a person's clicks asked for.
    expect(outside).toEqual([]);
    expect(standIn.requests.filter((url) => url.startsWith("https://www.instagram.com/"))).toEqual(
      expect.arrayContaining(["https://www.instagram.com/natgeo/", "https://www.instagram.com/api/graphql", "https://www.instagram.com/p/Dg9JAcch-b6/"]),
    );
  });
});

test("no bridge: the Inspiration tab says to connect it first, and a dropped mp4 is studied with no agent", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await planAVideo(page, await freePort());
  await page.getByTestId("script-start-inspiration").click();
  const pane = page.getByTestId("ig-pane");
  await expect(pane.getByTestId("ig-no-bridge")).toContainText("Connect Claude to open Instagram here.");
  await expect(pane.getByTestId("ig-paste")).toHaveCount(0);
  await shot(page, "6-no-bridge");

  // The dropped-file fallback works with no bridge and no agent: transcript and numbers only, and it says so.
  await pane.getByTestId("ig-file").setInputFiles(FIXTURE_PATH);
  const card = pane.getByTestId("ig-studied").first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText("three-scenes.mp4");
  await expect(card).toContainText("Connect Claude for the full breakdown", { timeout: 240_000 });
  await expect(card.getByTestId("insp-delete-video")).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-inspiration") ?? "{}").state?.items?.[0]);
  expect(saved).toMatchObject({ status: "ready", source: { platform: "file" } });
  expect(saved.card.lengthSeconds).toBeGreaterThan(0);
  await shot(page, "7-dropped-file");
});
