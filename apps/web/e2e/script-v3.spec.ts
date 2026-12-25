import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Prompt 18: script like a creator does, end to end with a stand-in agent (the fake CLI with a playbook; nothing real
 * is called). Angle → Format & hook → Script → Shots:
 *   what happened -> 3 angle cards -> pick -> format cards -> edit a hook -> pick -> one tiny question -> draft ->
 *   shots -> fill the gap -> Ready to film
 *   I already have an idea -> straight to Format & hook with the idea as the angle -> pick -> draft
 * P18_SHOTS=<dir> saves a picture of each stage.
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
const SHOTS = process.env.P18_SHOTS;

type Hook = { __openreelE2E: { project: { getState(): any } } };
const plan = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan?.plan;
  return { lines: (p?.lines ?? []).map((l: any) => ({ text: l.text as string, layout: l.layout as string, shotNote: l.shotNote as string | undefined })), brief: p?.brief };
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const STORY = "i just launched and there's this guy called cheesy carl who messaged me saying my app makes boring edits. i go on to prove him wrong by building a bunch of stuff.";
const ANGLES = {
  cards: [
    { title: "Fix the app, straight up", why: "a plain build story people can follow" },
    { title: "Call Carl out, then demo the fix", why: "conflict first, then proof" },
    { title: "The funny things that happen during the fix", why: "laughs travel further" },
  ],
};
const FORMATS = {
  cards: [
    { format: "Time-lapse build-along", hook: "This guy just messaged me. Come build with me.", length: "about 30 s", why: "shows the work, fast", source: "common" },
    { format: "Storytime", hook: "4 days ago I launched my startup and…", length: "about 45 s", why: "lets the DM land", source: "common" },
  ],
};
const DRAFT = {
  lines: [
    { role: "hook", text: "Cheesy Carl just messaged me. Come build with me.", layout: "face-close" },
    { text: "Here's his DM, word for word", layout: "screen-only", shotNote: "screen: Carl's DM" },
    { text: "So I built [what did you build first?]", layout: "screen-only", shotNote: "screen time-lapse of the fix, 20 s → 4 s", gaps: [{ label: "what did you build first?", question: "What did you build first?", options: ["Auto captions", "Jump cuts"] }] },
    { text: "Then I showed it to Carl", layout: "face-top-screen-bottom", shotNote: "screen: the new edit playing" },
    { role: "end", text: "Still boring, Carl?", layout: "face-close" },
  ],
};

async function planAVideo(page: Page, port: number) {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
}

async function withAgent(page: Page, rules: Array<{ match: string; commands: string[] }>, body: () => Promise<void>) {
  const port = await freePort();
  await planAVideo(page, port);
  const work = mkdtempSync(join(tmpdir(), "cobble-script-v3-"));
  const playbook = join(work, "playbook.json");
  writeFileSync(playbook, JSON.stringify(rules));
  const companion = await startCompanion(page, port);
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook } });
  try {
    await expectPaired(page);
    await runs.check();
    await expect(page.getByTestId("script-start").getByRole("heading")).toHaveText("What happened this week?", { timeout: 30_000 });
    await body();
  } finally {
    runs.stopAll();
    await companion.close();
  }
}

test("stand-in agent: what happened, 3 angles, pick, formats, edit the hook, pick, tiny question, draft, shots, Ready to film", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  // First match wins, so the person's own message lines come first and the story last.
  await withAgent(page, [
    { match: "^Format: Time-lapse build-along\\. Hook \\(I changed it\\)", commands: [`call ask_tiny_question {"question":"How long did the fix take?","options":["A day","A weekend","4 days"]}`] },
    { match: "^A weekend$", commands: [`call plan_set ${JSON.stringify(DRAFT)}`, `call set_brief {"stage":"shots"}`, "call script_check {}", "say The draft and the shots are in. One gap is left."] },
    { match: "^Angle 2: Call Carl out, then demo the fix$", commands: ["call read_past_videos {}", "call list_inspiration {}", `call offer_formats ${JSON.stringify(FORMATS)}`] },
    { match: "^i just launched and there's this guy called cheesy carl", commands: ["call read_profile {}", `call offer_angles ${JSON.stringify(ANGLES)}`] },
  ], async () => {
    const start = page.getByTestId("script-start");
    await expect(start.getByTestId("script-start-input")).toHaveAttribute("placeholder", "A bug, a win, a script, a reel link…");
    await expect(page.getByTestId("script-start-idea")).toHaveText("I have an idea");
    await shot(page, "1-start");
    await page.getByTestId("script-start-input").fill(STORY);
    await page.getByTestId("script-start-send").click();

    // Angle: the strip, 3 cards, and no script rows anywhere (the dock holds the brief alone).
    const strip = page.getByTestId("stage-strip");
    await expect(strip).toHaveAttribute("data-stage", "angle", { timeout: 30_000 });
    await expect(page.getByTestId("angle-card")).toHaveCount(3, { timeout: 30_000 });
    await expect(page.getByTestId("agent-card").last()).toContainText(/Finding angles|found angles/i);
    const dock = page.getByTestId("script-dock");
    await expect(dock.getByTestId("brief-story")).toContainText("cheesy carl");
    await expect(dock.getByTestId("brief-angle")).toContainText("Not chosen yet");
    await expect(dock.getByTestId("script-row")).toHaveCount(0);
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "no-plan");
    await expect(page.getByTestId("just-write-it")).toBeVisible();
    await expect(page.getByTestId("angle-mix")).toBeVisible();
    await expect(page.getByTestId("angle-else")).toBeVisible();
    expect((await plan(page)).lines).toHaveLength(0);
    await shot(page, "2-angle");
    await page.getByTestId("angle-card").nth(1).click();

    // Format & hook: the angle is ticked, 2 format cards with a length and an honest source.
    await expect(strip).toHaveAttribute("data-stage", "format", { timeout: 30_000 });
    await expect(page.getByTestId("stage-angle")).toHaveAttribute("data-done", "true");
    await expect(dock.getByTestId("brief-angle")).toContainText("Call Carl out, then demo the fix");
    await expect(page.getByTestId("format-card")).toHaveCount(2, { timeout: 30_000 });
    await expect(page.getByTestId("format-source")).toHaveText(["a common format", "a common format"]);
    await expect(page.getByTestId("format-length").first()).toHaveText("about 30 s");
    await expect(page.getByTestId("agent-card").last()).toContainText(/Picking formats|picked formats/i);
    expect((await plan(page)).lines).toHaveLength(0);
    const hook = page.getByTestId("format-hook").first();
    await hook.fill("Cheesy Carl just messaged me. Come build with me.");
    await shot(page, "3-format");
    await page.getByTestId("format-pick").first().click();

    // Script: the brief has the format and the edited hook; the agent asks one tiny question, then drafts.
    await expect(strip).toHaveAttribute("data-stage", "script", { timeout: 30_000 });
    await expect(dock.getByTestId("brief-format")).toContainText("Time-lapse build-along");
    await expect(dock.getByTestId("brief-hook")).toContainText("Cheesy Carl just messaged me. Come build with me.");
    await expect(dock.getByTestId("claudes-pick")).toHaveCount(0);
    const question = page.getByTestId("tiny-question");
    await expect(question).toContainText("How long did the fix take?", { timeout: 30_000 });
    await question.getByTestId("tiny-question-option").filter({ hasText: "A weekend" }).click();

    // Shots: the draft and the shot notes are in, the strip is at Shots, the gap holds Ready to film back.
    await expect(dock.getByTestId("script-row")).toHaveCount(5, { timeout: 30_000 });
    await expect(strip).toHaveAttribute("data-stage", "shots");
    for (const stage of ["angle", "format", "script"]) await expect(page.getByTestId(`stage-${stage}`)).toHaveAttribute("data-done", "true");
    expect((await plan(page)).lines[2].shotNote).toBe("screen time-lapse of the fix, 20 s → 4 s");
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "gaps");
    await shot(page, "4-script");
    await dock.getByTestId("script-tab-shots").click();
    await expect(dock.getByText("screen time-lapse of the fix, 20 s → 4 s")).toBeVisible();
    await shot(page, "5-shots");
    await dock.getByTestId("script-tab-script").click();
    await dock.getByTestId("script-gap").click();
    await page.getByTestId("tiny-question").getByTestId("tiny-question-option").filter({ hasText: "Auto captions" }).click();
    await expect.poll(async () => (await plan(page)).lines[2].text).toBe("So I built auto captions");
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "ready");
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-solid", "true");
    await shot(page, "6-ready");

    // A done stage can be clicked to go back: its cards open again to pick from.
    await page.getByTestId("stage-angle").click();
    await expect(strip).toHaveAttribute("data-stage", "angle");
    await expect(page.getByTestId("angle-offer").last()).toHaveAttribute("data-open", "true");
    await page.getByTestId("angle-card").nth(2).click();
    // A draft exists, so a new angle asks before rewriting; Keep my lines keeps every line.
    await expect(page.getByTestId("rewrite-ask")).toContainText("Rewrite the script for the new angle?");
    await shot(page, "7-rewrite-ask");
    const before = (await plan(page)).lines.map((l: { text: string }) => l.text);
    await page.getByTestId("rewrite-keep").click();
    if ((await dock.getByTestId("brief-open").getAttribute("aria-expanded")) === "false") await dock.getByTestId("brief-open").click();
    await expect(dock.getByTestId("brief-angle")).toContainText("The funny things that happen during the fix");
    await expect(strip).toHaveAttribute("data-stage", "shots");
    expect((await plan(page)).lines.map((l: { text: string }) => l.text)).toEqual(before);
  });
});

test("stand-in agent: I already have an idea goes straight to Format & hook with the idea as the angle", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await withAgent(page, [
    { match: "^Format: Storytime\\. Hook: ", commands: [`call plan_set ${JSON.stringify({ lines: [{ role: "hook", text: "4 days ago I launched my startup and…" }, { role: "end", text: "Still boring, Carl?" }] })}`, "say The draft is in."] },
    { match: "^I already have an idea: ", commands: [`call offer_formats ${JSON.stringify(FORMATS)}`] },
  ], async () => {
    await page.getByTestId("script-start-idea").click();
    await expect(page.getByTestId("script-start").getByRole("heading")).toHaveText("What's the idea?");
    await expect(page.getByTestId("script-start-idea")).toHaveText("Something happened instead");
    await shot(page, "8-idea-start");
    await page.getByTestId("script-start-input").fill("Prove Cheesy Carl wrong, live");
    await page.getByTestId("script-start-send").click();
    const strip = page.getByTestId("stage-strip");
    await expect(strip).toHaveAttribute("data-stage", "format", { timeout: 30_000 });
    await expect(page.getByTestId("stage-angle")).toHaveAttribute("data-done", "true");
    await expect(page.getByTestId("script-dock").getByTestId("brief-angle")).toContainText("Prove Cheesy Carl wrong, live");
    await expect(page.getByTestId("angle-card")).toHaveCount(0);
    await expect(page.getByTestId("format-card")).toHaveCount(2, { timeout: 30_000 });
    await page.getByTestId("format-pick").nth(1).click();
    await expect(page.getByTestId("script-dock").getByTestId("script-row")).toHaveCount(2, { timeout: 30_000 });
    await expect(strip).toHaveAttribute("data-stage", "script");
    const { brief } = await plan(page);
    expect(brief).toMatchObject({ angle: { by: "person" }, format: { text: "Storytime", by: "person" }, hook: { text: "4 days ago I launched my startup and…", by: "person" } });
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "ready");
  });
});
