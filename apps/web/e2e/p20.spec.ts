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
 * Prompt 20 end to end, with a stand-in agent and (where it says) a stand-in Instagram behind the real bridge routes.
 *   media while planning: a video and an image are attachments, the agent reads frames and a transcript, Study as
 *     inspiration works, and New video shows no clips from them;
 *   a pasted script: Use it as my script keeps the person's words, a whole rewrite is refused, Ready to edit;
 *   links: a profile card, Open profile; Just send the link; no bridge says connect first.
 * P20_SHOTS=<dir> saves pictures.
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = process.env.P20_SHOTS;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAkAAAAQCAIAAABLKsIUAAAAE0lEQVR4nGN48egaLsQwKjfo5QDfNnoQWFhOhwAAAABJRU5ErkJggg==", "base64");

type Hook = { __openreelE2E: { project: { getState: () => { project: { mediaLibrary: { items: unknown[] }; timeline: { tracks: Array<{ clips: unknown[] }> }; videoPlan?: { plan: { lines: Array<{ text: string }>; brief?: { yours?: boolean; stage?: string } } } } } } } };

export async function shot(page: Page, name: string, part?: Locator) {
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

const projectNow = (page: Page) => page.evaluate(() => {
  const project = (window as unknown as Hook).__openreelE2E.project.getState().project;
  return {
    media: project.mediaLibrary.items.length,
    clips: project.timeline.tracks.reduce((n, track) => n + track.clips.length, 0),
    lines: project.videoPlan?.plan.lines.map((line) => line.text) ?? [],
    brief: project.videoPlan?.plan.brief ?? null,
  };
});

interface Run { prompts: () => string; results: () => Array<{ tool: string; text: string; isError: boolean; images: number }>; standIn?: StandIn }

async function withAgent(page: Page, rules: Array<{ match: string; commands: string[] }>, options: { instagram?: boolean }, body: (run: Run) => Promise<void>) {
  const port = await freePort();
  await planAVideo(page, port);
  const work = mkdtempSync(join(tmpdir(), "cobble-p20-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(rules));
  const standIn = options.instagram ? instagramStandIn(FIXTURE_PATH) : undefined;
  const companion = await startCompanion(page, port, standIn ? { instagram: standIn.service } : {});
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const log = join(work, "agent.log");
  const results = join(work, "results.log");
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook, FAKE_AGENT_LOG: log, FAKE_AGENT_RESULTS_LOG: results, FAKE_AGENT_RESULT_LAST_SAY: "1" } });
  try {
    await expectPaired(page);
    await runs.check();
    await expect(page.getByTestId("script-start").getByRole("heading")).toHaveText("What happened this week?", { timeout: 30_000 });
    await body({
      prompts: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
      results: () => (existsSync(results) ? readFileSync(results, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []),
      standIn,
    });
  } finally {
    runs.stopAll();
    await companion.close();
  }
}

test("media while planning: a video and an image are references for Claude, Study as inspiration works, and New video gets no clips from them", async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await withAgent(page, [
    { match: "^this is the bug a user DM'd me about", commands: ['call read_reference {"id":"ref-1"}', 'call read_reference {"id":"ref-2"}', "say I see the export dialog and the error. That's the bug, not footage."] },
    { match: "^I picked a reel to study", commands: ["say Noted."] },
  ], {}, async ({ results, prompts }) => {
    const before = await projectNow(page);
    const box = page.getByTestId("script-start-box");
    await page.getByTestId("plan-box-plus").click();
    await expect(page.getByTestId("plan-box-menu")).toContainText("To look at. Never used as clips.");
    await shot(page, "E3-plus-menu");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("plan-box-menu")).toHaveCount(0);
    await page.getByTestId("plan-box-media-input").setInputFiles([
      { name: "bug.png", mimeType: "image/png", buffer: PNG },
      { name: "three-scenes.mp4", mimeType: "video/mp4", buffer: readFileSync(FIXTURE_PATH) },
    ]);
    const cards = box.getByTestId("plan-attachment");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toHaveAttribute("data-kind", "image");
    await expect(cards.nth(1)).toHaveAttribute("data-kind", "video");
    await expect(cards.nth(1)).toHaveAttribute("data-status", "ready", { timeout: 300_000 });
    await expect(cards.nth(1)).toContainText(/0:\d\d/);
    await shot(page, "E4-attachments", box);
    await page.getByTestId("script-start-input").fill("this is the bug a user DM'd me about");
    await page.getByTestId("script-start-send").click();

    // The message shows both files; the agent was told they are references and read them: the image, and frames and a transcript.
    const sent = page.getByTestId("message-attachments").first();
    await expect(sent.getByTestId("plan-attachment")).toHaveCount(2, { timeout: 30_000 });
    await expect.poll(prompts, { timeout: 30_000 }).toContain("These are references, not footage");
    await expect.poll(() => results().filter((r) => r.tool === "read_reference").length, { timeout: 60_000 }).toBe(2);
    const [image, video] = results().filter((r) => r.tool === "read_reference");
    expect(image).toMatchObject({ isError: false, images: 1 });
    expect(image.text).toContain("an image the person added while planning");
    expect(video.isError).toBe(false);
    expect(video.images).toBeGreaterThan(2);
    expect(video.text).toMatch(/Frames at: 0\.0 s/);
    expect(video.text).toMatch(/Transcript:|Nothing is said in it/);
    await shot(page, "E5-sent-attachments");

    // Study as inspiration: the breakdown on the board; nothing else.
    await sent.getByTestId("plan-attachment-study").click();
    await expect(sent.getByTestId("plan-attachment-studied")).toBeVisible({ timeout: 300_000 });
    const board = await page.evaluate(() => JSON.parse(localStorage.getItem("cobble-inspiration") ?? "{}").state?.items ?? []);
    expect(board.some((item: { name: string; source?: { platform: string } }) => item.name === "three-scenes.mp4" && item.source?.platform === "file")).toBe(true);

    // Nothing reached the project: no media, no clips.
    const after = await projectNow(page);
    expect(after.media).toBe(before.media);
    expect(after.clips).toBe(before.clips);

    // Ready to edit with no plan asks first; New video then shows no clips from the planning files.
    await page.getByTestId("script-ready-edit").click();
    await expect(page.getByTestId("script-ready-ask")).toContainText("No plan yet. Edit without one?");
    await page.getByTestId("script-ready-anyway").click();
    await expect(page).toHaveURL(/new-video\?projectId=/, { timeout: 15_000 });
    await expect(page.getByTestId("new-video-screen")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("new-video-screen")).not.toContainText("three-scenes.mp4");
    await expect(page.getByTestId("new-video-screen")).not.toContainText("bug.png");
    const atNewVideo = await projectNow(page);
    expect(atNewVideo.media).toBe(before.media);
    expect(atNewVideo.clips).toBe(before.clips);
    await shot(page, "E6-new-video-no-clips");
  });
});

const SCRIPT = [
  "HOOK: I launched my app and nobody came.",
  "Then one DM changed everything.",
  "A user said the export broke on their wedding video.",
  "I fixed it live, on a call, in 40 minutes.",
  "Now that user is my biggest fan.",
];

test("a pasted script: Use it as my script keeps my words, a whole rewrite is refused, Ready to edit opens New video", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await withAgent(page, [
    { match: "^I pasted my own script", commands: [`call plan_set ${JSON.stringify({ lines: [{ text: "A better hook", layout: "face-close" }] })}`, "say It reads as a storytime, about 20 s. Want shots for it?"] },
  ], {}, async ({ results, prompts }) => {
    // Pasted from a doc: vertical tabs and line separators are line breaks.
    await page.getByTestId("script-start-input").fill(SCRIPT.join("\u000b"));
    const bar = page.getByTestId("script-bar");
    await expect(bar).toContainText("Looks like a script");
    await expect(bar).toContainText("5 lines");
    await expect(bar).toContainText(/about \d+ s/);
    // One orange action: the bar's, not send.
    await expect(page.getByTestId("script-start-send")).not.toHaveAttribute("data-main", /.*/);
    await shot(page, "E7-script-bar");
    await page.getByTestId("script-bar-use").click();

    // The person's words, one line each; the HOOK label becomes the line's part, not words.
    const WORDS = [SCRIPT[0].replace("HOOK: ", ""), ...SCRIPT.slice(1)];
    await expect.poll(async () => (await projectNow(page)).lines, { timeout: 30_000 }).toEqual(WORDS);
    expect((await projectNow(page)).brief).toMatchObject({ yours: true, stage: "script" });
    await expect(page.getByTestId("stage-strip")).toHaveAttribute("data-stage", "script", { timeout: 30_000 });
    await expect.poll(prompts, { timeout: 30_000 }).toContain("Do not rewrite, reorder or shorten their lines unless they ask");
    await expect.poll(() => results().find((r) => r.tool === "plan_set"), { timeout: 60_000 }).toMatchObject({ isError: true });
    expect((await projectNow(page)).lines).toEqual(WORDS);
    await shot(page, "E8-own-script");

    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "ready");
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-solid", "true");
    await page.getByTestId("script-ready-edit").click();
    await expect(page).toHaveURL(/new-video\?projectId=/, { timeout: 15_000 });
  });
});

test("links: a profile card opens the profile; Just send the link sends it as text", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await withAgent(page, [
    { match: "instagram\\.com/natgeo", commands: ["say That's @natgeo's profile. Tick the reels you like and press Study."] },
    { match: "instagram\\.com/reel/", commands: ["say A reel link, noted."] },
  ], { instagram: true }, async ({ prompts }) => {
    await page.getByTestId("script-start-input").fill("https://www.instagram.com/natgeo/?igsh=abc");
    const card = page.getByTestId("link-card");
    await expect(card).toHaveAttribute("data-kind", "ig-profile");
    await expect(card).toContainText("@natgeo");
    await expect(card.getByTestId("link-card-numbers")).toContainText("followers", { timeout: 30_000 });
    await expect(card.getByTestId("link-card-strip").locator("img, span")).toHaveCount(5, { timeout: 30_000 });
    await expect(card.getByTestId("link-card-open")).toHaveText("Open profile");
    await shot(page, "E1-profile-card", page.getByTestId("script-start-box"));
    await card.getByTestId("link-card-open").click();
    const pane = page.getByTestId("ig-pane");
    await expect(pane.getByTestId("ig-profile")).toContainText("@natgeo", { timeout: 30_000 });
    await expect(pane.getByTestId("ig-tile")).toHaveCount(12, { timeout: 30_000 });

    // Part 4: logged out the sorts are Newest / Most liked, with a quiet "Sign in to see views".
    await expect(pane.getByTestId("ig-sort-most-viewed")).toHaveCount(0);
    await expect(pane.getByTestId("ig-sign-in")).toHaveText("Sign in to see views");
    // The study bar is there before anything is picked, quiet; it turns orange at 2 picked and stays on screen.
    const bar = pane.getByTestId("ig-studybar");
    await expect(bar.getByTestId("ig-study")).toBeDisabled();
    await expect(bar.getByTestId("ig-study")).not.toHaveClass(/cb-ig-primary/);
    await pane.getByTestId("ig-tick").nth(0).check();
    await pane.getByTestId("ig-tick").nth(1).check();
    await expect(bar.getByTestId("ig-picked")).toHaveText("2 picked");
    await expect(bar.getByTestId("ig-study")).toHaveText("Study 2 reels");
    await expect(bar.getByTestId("ig-study")).toHaveClass(/cb-ig-primary/);
    await pane.getByTestId("ig-tile").first().scrollIntoViewIfNeeded();
    await expect(bar).toBeInViewport();
    await pane.getByTestId("ig-tile").last().scrollIntoViewIfNeeded();
    await expect(bar).toBeInViewport();
    await shot(page, "E4-study-bar");
    await bar.getByRole("button", { name: "Clear" }).click();
    await expect(bar.getByTestId("ig-picked")).toHaveText("Tick reels to study them");
    await expect.poll(prompts, { timeout: 30_000 }).toContain("The person pasted an Instagram link: the profile @natgeo");

    // In the chat: a reel link, sent as text only. Nothing opens; Claude is told not to open it.
    const chat = page.locator(".cb-s2-chat textarea");
    await chat.fill("https://www.instagram.com/reel/Dg9JAcch-b6/");
    const reelCard = page.locator(".cb-s2-chat").getByTestId("link-card");
    await expect(reelCard).toHaveAttribute("data-kind", "ig-reel");
    await expect(reelCard.getByTestId("link-card-numbers")).toContainText("likes", { timeout: 30_000 });
    await expect(reelCard.getByTestId("link-card-numbers")).not.toContainText("views");
    await shot(page, "E2-reel-card", reelCard);
    await reelCard.getByTestId("link-card-plain").click();
    await expect.poll(prompts, { timeout: 30_000 }).toContain("chose not to open it in Cobble");
    await expect(pane.getByTestId("ig-reel")).toHaveCount(0);
  });
});

test("no bridge: a link card says to connect first", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await planAVideo(page, await freePort());
  await page.getByTestId("script-start-input").fill("https://www.instagram.com/natgeo/");
  const card = page.getByTestId("link-card");
  await expect(card.getByTestId("link-card-problem")).toHaveText("Connect Claude Code to open Instagram links");
  await expect(card.getByTestId("link-card-plain")).toBeVisible();
  await expect(card.getByTestId("link-card-open")).toHaveCount(0);
  await shot(page, "E9-no-bridge-card", page.getByTestId("script-start-box"));
  // Just send the link keeps the message and says what is missing.
  await card.getByTestId("link-card-plain").click();
  await expect(page.getByTestId("script-start-wait")).toBeVisible();
  await expect(page.getByTestId("script-start-input")).toHaveValue("https://www.instagram.com/natgeo/");
});

test("style pill: pick a style for this video, the agent is told with the next message, new videos remember it", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await withAgent(page, [
    { match: "^a customer found a bug", commands: ["say Got it."] },
  ], {}, async ({ prompts }) => {
    await page.evaluate(() => {
      const styles = (window as unknown as { __openreelE2E: { styles: { getState: () => { create: (name: string) => { id: string }; setActive: (id: string | null) => void } } } }).__openreelE2E.styles.getState();
      styles.setActive(styles.create("Calm talk").id);
      styles.create("Fast cuts");
    });
    const pill = page.getByTestId("style-pill");
    await expect(pill).toHaveText("Calm talk");
    await expect(pill).toHaveAccessibleName("Style: Calm talk");
    await pill.click();
    const menu = page.getByTestId("style-pill-menu");
    await expect(menu).toContainText("Your styles");
    await expect(page.getByTestId("style-pill-none")).toContainText("Cobble decides");
    await expect(menu.getByTestId("style-pill-make")).toHaveText("Make a style from videos I like…");
    await expect(menu.getByTestId("style-pill-manage")).toHaveText("Manage styles");
    await expect(menu.locator('[aria-checked="true"]')).toContainText("Calm talk");
    await shot(page, "F5-style-pill");
    // Arrows and Escape work.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await pill.click();
    await menu.getByRole("menuitemradio", { name: /Fast cuts/ }).click();
    await expect(pill).toHaveAccessibleName("Style: Fast cuts");
    // The model, in the same toolbar: Sonnet for this run (and the editor chat, which shares it).
    const model = page.getByTestId("model-pill");
    await model.click();
    await expect(page.getByTestId("model-pill-menu")).toContainText("Opus 5.5");
    await page.getByTestId("model-pill-claude-sonnet-5-5").click();
    await expect(model).toHaveText("Sonnet 5.5");
    await shot(page, "F6-model-pill", page.getByTestId("script-start-box"));
    // The agent hears about it with the next message.
    await page.getByTestId("script-start-input").fill("a customer found a bug in export");
    await page.getByTestId("script-start-send").click();
    await expect.poll(prompts, { timeout: 30_000 }).toContain("changed the style for this video to “Fast cuts”");
    expect(prompts()).toContain('"--model","claude-sonnet-5-5"');
  });
  // A new video starts with the last pick.
  await page.goto("/");
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("style-pill")).toHaveAccessibleName("Style: Fast cuts", { timeout: 60_000 });
});

test("@ in the box: Inspiration › an item becomes a chip, and the agent gets its data", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await withAgent(page, [
    { match: "^make it like", commands: ["say I'll take the reef reel's structure."] },
  ], {}, async ({ prompts }) => {
    await page.evaluate(() => {
      const board = (window as unknown as { __openreelE2E: { inspiration: { getState: () => { addStudied: (source: Record<string, unknown>) => { id: string } } } } }).__openreelE2E.inspiration.getState();
      board.addStudied({ platform: "instagram", code: "Dg9JAcch-b6", url: "https://www.instagram.com/reel/Dg9JAcch-b6/", handle: "natgeo", name: "", views: null, likes: 115385, comments: 450, postedAt: null, thumb: "" });
    });
    const input = page.getByTestId("script-start-input");
    await input.fill("make it like ");
    await input.press("@");
    const menu = page.getByTestId("at-menu");
    await expect(menu.getByTestId("at-menu-group")).toHaveText(["Styles", "Your videos", "Inspiration", "Library"]);
    await expect(menu.getByTestId("at-menu-upload")).toHaveText("Upload from this computer…");
    await shot(page, "F7-at-menu");
    // Escape closes it; typing @ again opens it.
    await input.press("Escape");
    await expect(menu).toHaveCount(0);
    await input.press("Backspace");
    await input.press("@");
    await expect(menu).toBeVisible();
    // Arrows and Enter: down to Inspiration, in, Enter on the item.
    const selected = () => menu.locator('[aria-selected="true"]');
    await expect(selected()).toHaveText("Styles");
    await input.press("ArrowDown");
    await expect(selected()).toHaveText("Your videos");
    await input.press("ArrowDown");
    await expect(selected()).toHaveText("Inspiration");
    await input.press("Enter");
    await expect(menu.getByTestId("at-menu-item")).toHaveText(["@natgeo's reel Dg9JAcch-b6@natgeo"]);
    await input.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(input).toHaveValue("make it like @natgeo's reel Dg9JAcch-b6 ");
    const chip = page.getByTestId("at-chip");
    await expect(chip).toHaveText("@natgeo's reel Dg9JAcch-b6");
    await expect(chip).toHaveAttribute("data-kind", "inspiration");
    // Typing filters across every group.
    await input.press("@");
    await input.pressSequentially("dg9j");
    await expect(menu.getByTestId("at-menu-item")).toHaveCount(1);
    await input.press("Escape");
    await input.fill("make it like @natgeo's reel Dg9JAcch-b6 ");
    await page.getByTestId("script-start-send").click();
    await expect.poll(prompts, { timeout: 30_000 }).toContain("pointed at these with @");
    expect(prompts()).toContain("@natgeo's reel Dg9JAcch-b6 is on their inspiration board");
    expect(prompts()).toContain("115385 likes");
  });
});

test("the whole way: a profile link, Open profile, tick 2, Study, a summary tied to the story, a format card naming the reel, a draft, Ready to edit, New video", async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const reel = "@natgeo's reel Dg9JAcch-b6";
  const breakdown = (hook: string) => ({ hook, format: "Nature b-roll with a short voice-over", pace: "A cut every few seconds", captions: "None seen", roll: "All b-roll", length: "About 6 s", payoff: "The last scene", numbers: "115.4K likes", whyItWorked: "A guess: the reveal comes last." });
  const formats = { cards: [
    { format: "Reveal at the end", hook: "Nobody came. Then this.", length: "about 15 s", why: "both reels save the payoff for the last shot", source: "inspiration", sourceName: reel },
    { format: "Storytime", hook: "I launched last week and nobody came.", length: "about 30 s", source: "common" },
  ] };
  const draft = { lines: [{ role: "hook", text: "Nobody came. Then this." }, { text: "Last week I launched to an empty room." }, { role: "end", text: "Then one DM changed it." }] };
  await withAgent(page, [
    { match: "^Format: Reveal at the end", commands: [`call plan_set ${JSON.stringify(draft)}`, "say The draft is in."] },
    { match: "^I picked 2 reels to study", commands: [
      'call study_reel {"id":"$inspId"}', `call study_reel ${JSON.stringify({ id: "$inspId", breakdown: breakdown("Opens on the reef") })}`,
      'call study_reel {"id":"$inspId2"}', `call study_reel ${JSON.stringify({ id: "$inspId2", breakdown: breakdown("Opens on a face") })}`,
      'call set_brief {"story":"I launched last week and nobody came","angle":"Nobody came, then one DM changed it"}',
      `call offer_formats ${JSON.stringify(formats)}`,
      "say Both keep the payoff for the last shot and stay under 10 s. That fits your launch story: show the empty room first, the DM last.",
    ] },
    { match: "^I launched last week and nobody came", commands: ["say That's @natgeo's profile. Tick the reels you like and press Study."] },
  ], { instagram: true }, async ({ prompts }) => {
    await page.getByTestId("script-start-input").fill("I launched last week and nobody came. https://www.instagram.com/natgeo/");
    const card = page.getByTestId("link-card");
    await card.getByTestId("link-card-open").click();
    const pane = page.getByTestId("ig-pane");
    await expect(pane.getByTestId("ig-tile")).toHaveCount(12, { timeout: 30_000 });
    // Likes come in one reel page at a time; the usual comparison needs 6+.
    const reels = await pane.getByTestId("ig-tick").count();
    expect(reels).toBeGreaterThanOrEqual(7);
    await expect(pane.getByTestId("ig-tile-likes")).toHaveCount(reels, { timeout: 60_000 });
    const reelCodes = await pane.locator('[data-testid="ig-tile"]:is([data-kind="reel"], [data-kind="video"])').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute("data-code") ?? ""));
    await pane.locator(`[data-testid="ig-tile"][data-code="${reelCodes[1]}"]`).locator(".cb-ig-open").click();
    // Every stand-in reel answers with the same page, so this one is "about their usual".
    await expect(pane.getByTestId("ig-usual")).toContainText("their usual likes (their last 6 average 115.4K)", { timeout: 30_000 });
    await shot(page, "E3-reel-usual", pane.getByTestId("ig-reel"));
    await pane.getByTestId("ig-reel").getByRole("button", { name: /Back to @natgeo/ }).click();
    for (const code of reelCodes.slice(0, 2)) await pane.locator(`[data-testid="ig-tile"][data-code="${code}"]`).getByTestId("ig-tick").check();
    const bar = pane.getByTestId("ig-studybar");
    await expect(bar.getByTestId("ig-picked")).toHaveText("2 picked");
    await bar.getByTestId("ig-study").click();
    await expect(pane.getByTestId("ig-study-progress")).toContainText("Studying", { timeout: 30_000 });
    await shot(page, "E5-studying");
    // Two breakdown cards, each with the rows the prompt names.
    const cards = pane.getByTestId("insp-breakdown");
    await expect(cards).toHaveCount(2, { timeout: 600_000 });
    // The hook shows; the other rows are one tap in.
    await pane.getByTestId("insp-more").first().click();
    await expect(cards.first()).toContainText("A-roll / B-roll");
    await expect(cards.first()).toContainText("Why it may have worked (a guess)");
    await shot(page, "E6-breakdown", pane.getByTestId("ig-studied").first());
    expect(prompts()).toContain("how it fits the story");
    // The summary, then the format card naming the reel as its source.
    await expect(page.locator(".cb-s2-chat")).toContainText("Both keep the payoff for the last shot", { timeout: 60_000 });
    const source = page.getByTestId("format-source").first();
    await expect(source).toContainText("@natgeo's reel", { timeout: 60_000 });
    await shot(page, "E8-format-card", page.getByTestId("format-card").first());
    await page.getByTestId("format-pick").first().click();
    await expect.poll(async () => (await projectNow(page)).lines, { timeout: 60_000 }).toEqual(draft.lines.map((line) => line.text));
    await page.getByRole("tab", { name: "Script" }).click();
    await expect(page.getByTestId("script-dock").getByTestId("script-row")).toHaveCount(3);
    const ready = page.getByTestId("script-ready-edit");
    await expect(ready).toHaveAttribute("data-state", "ready");
    await expect(ready).toHaveAttribute("data-solid", "true");
    await shot(page, "F9-ready-to-edit");
    await ready.click();
    await expect(page).toHaveURL(/new-video/, { timeout: 30_000 });
  });
});
