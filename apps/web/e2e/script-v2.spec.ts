import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Prompt 17: the Script screen as a chat with a script beside it, end to end in a real browser.
 *   no agent:      start -> Write it yourself -> type 5 lines in Doc view -> Ready to film
 *   stand-in agent (the fake CLI with a playbook, nothing real is called): start -> what happened -> 3 angle cards ->
 *     Just write it (prompt 18) -> a draft in the dock under a brief of Claude's picks -> ⌘K on a selected line ->
 *     Accept -> Doc view -> answer a margin question -> Ready to film. The four stages end to end are script-v3.spec.ts.
 * OPENREEL_E2E_PAGES_DIST runs the same against the production build under `wrangler pages dev` (playwright.config).
 */
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));

type Hook = { __openreelE2E: { project: { getState(): any } } };
const planLines = (page: Page) =>
  page.evaluate(() => ((window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan?.plan.lines ?? []).map((l: any) => ({ id: l.id, text: l.text as string, role: l.role as string, gaps: l.gaps })));

async function planAVideo(page: Page, port: number) {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-start")).toBeVisible({ timeout: 60_000 });
}

const FIVE = [
  "I launched my app and nobody came",
  "I built for six months without showing anyone",
  "Launch day brought eleven sign-ups",
  "Next time I would show it in week one",
  "Follow along for the second launch",
];

test("no agent: start, Write it yourself, five lines, Ready to edit", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await planAVideo(page, await freePort());
  const start = page.getByTestId("script-start");
  await expect(start.getByRole("heading")).toHaveText("What happened this week?");
  // Prompt 20: Claude Code's status is in the header ("Connect" with no bridge); Ready to edit is there, quiet.
  await expect(page.getByTestId("agent-connect")).toBeVisible();
  await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "no-plan");
  await expect(page.getByTestId("script-ready-edit")).not.toHaveAttribute("data-solid", /.*/);
  // Nothing else on the start: no dock, no rows.
  await expect(page.getByTestId("script-dock")).toHaveCount(0);
  await expect(page.getByTestId("script-row")).toHaveCount(0);
  await page.getByTestId("script-write-myself").click();

  await expect(page.getByTestId("script-page")).toBeVisible();
  await expect(page.getByTestId("script-row")).toHaveCount(1);
  await expect(page.getByTestId("script-label").first()).toHaveText("Hook");
  await expect(page.getByTestId("script-text").first()).toBeFocused();
  await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "no-plan");
  await page.keyboard.type(FIVE[0]);
  for (const line of FIVE.slice(1)) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(line);
  }
  await expect.poll(async () => (await planLines(page)).map((l: { text: string }) => l.text), { timeout: 15_000 }).toEqual(FIVE);
  await expect(page.getByTestId("script-page-title")).toBeVisible();
  await expect(page.getByTestId("script-length")).toContainText(/about \d+ s · 1 shot$/);
  // The view is remembered: back to Chat with ⌘\, the dock is there with the five lines and the length.
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(page.getByTestId("script-dock")).toBeVisible();
  await expect(page.getByTestId("script-dock").getByTestId("script-length")).toHaveText(/^\d+ s$/);
  await expect(page.getByTestId("script-dock").getByTestId("script-length")).toHaveAttribute("title", /^about \d+ s$/);
  await expect(page.getByTestId("script-dock").getByTestId("script-row")).toHaveCount(5);
  await page.getByTestId("script-dock-close").click();
  await expect(page.getByTestId("script-dock-open")).toHaveText(/Script · 5/);
  await page.getByTestId("script-dock-open").click();
  await page.getByTestId("script-dock-expand").click();
  await expect(page.getByTestId("script-page")).toBeVisible();
  await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-solid", "true");
  await page.getByTestId("script-ready-edit").click();
  await expect(page).toHaveURL(/new-video\?projectId=/, { timeout: 15_000 });
});

test("stand-in agent: what happened, angle cards, Just write it, draft with Claude's picks, ⌘K suggestion, Doc view margin question, Ready to film", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  await planAVideo(page, port);
  const work = mkdtempSync(join(tmpdir(), "cobble-script-v2-"));
  const playbook = join(work, "playbook.json");
  const draft = {
    lines: [
      { role: "hook", text: "I launched my app and a few people came", layout: "face-close" },
      { text: "I built it for six months before showing anyone", layout: "face-close" },
      { text: "The thing that changed it was [what changed?]", layout: "face-close", gaps: [{ label: "what changed?", question: "What changed it?", options: ["Talking to users", "A smaller launch"] }] },
      { text: "Here is the sign-up page on launch day", layout: "face-top-screen-bottom", shotNote: "sign-up page" },
      { role: "end", text: "Follow along for the second launch", layout: "face-close" },
    ],
  };
  const angles = { cards: [{ title: "Fix the app, straight up", why: "a plain build story" }, { title: "Call it out, then demo the fix", why: "conflict, then proof" }, { title: "The funny things during the fix", why: "people share laughs" }] };
  const picks = { angle: "What I'd do differently after launching", format: "Talking to camera", hook: "I launched my app and a few people came", claudesPick: ["angle", "format", "hook"] };
  writeFileSync(playbook, JSON.stringify([
    { match: "^Make this shorter\\.$", commands: [`call script_suggest_line {"lineId":"$lineId","text":"I launched. A few came.","reason":"Shorter"}`, "say One shorter version is on the line."] },
    { match: "^Just write it$", commands: [`call set_brief ${JSON.stringify(picks)}`, `call plan_set ${JSON.stringify(draft)}`, `call set_brief {"stage":"shots"}`, "say Here is a draft. One gap is left for you."] },
    { match: "^A video about what I'd do differently", commands: ["call read_profile {}", `call offer_angles ${JSON.stringify(angles)}`] },
  ]));
  const companion = await startCompanion(page, port);
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE, FAKE_AGENT_PLAYBOOK: playbook } });
  try {
    await expectPaired(page);
    await runs.check();
    const start = page.getByTestId("script-start");
    await expect(start.getByRole("heading")).toHaveText("What happened this week?", { timeout: 30_000 });
    await expect(page.getByTestId("script-start-input")).toHaveAttribute("placeholder", "A bug, a win, a script, a reel link…");
    await page.getByTestId("script-start-input").fill("A video about what I'd do differently after launching my app");
    await page.getByTestId("script-start-send").click();

    // The start turns into the chat at the Angle stage; the dock holds the brief alone.
    await expect(page.getByTestId("script-chat")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("stage-strip")).toHaveAttribute("data-stage", "angle");
    await expect(page.getByTestId("angle-card")).toHaveCount(3, { timeout: 30_000 });
    await expect(page.getByTestId("script-dock").getByTestId("brief")).toBeVisible();
    await expect(page.getByTestId("script-dock").getByTestId("script-row")).toHaveCount(0);
    await page.getByTestId("just-write-it").click();

    // The draft slides into the dock under the brief; Claude's picks say so; the gap is a chip; Ready to film counts it.
    const dock = page.getByTestId("script-dock");
    await expect(dock.getByTestId("script-row")).toHaveCount(5, { timeout: 30_000 });
    // With a script the brief folds to one line, its angle; one tap opens it (prompt 28).
    await expect(dock.getByTestId("brief-open")).toContainText("What I'd do differently after launching");
    await dock.getByTestId("brief-open").click();
    await expect(dock.getByTestId("claudes-pick")).toHaveText(["Cobble's pick", "Cobble's pick", "Cobble's pick"]);
    await expect(dock.getByTestId("brief-story")).toHaveAttribute("data-by", "person");
    await expect(page.getByTestId("stage-strip")).toHaveAttribute("data-stage", "shots");
    await expect(dock.getByTestId("script-tab-shots")).toBeVisible();
    await expect(dock.getByTestId("script-gap")).toHaveText("what changed?");
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "gaps");
    await expect(page.getByTestId("script-ready-edit")).not.toHaveAttribute("data-solid", /.*/);
    await page.getByTestId("script-ready-edit").click();
    await expect(page.getByTestId("script-ready-ask")).toContainText("1 gap left in the script. Edit anyway?");
    await page.getByTestId("script-ready-edit").click();

    // ⌘K on a selected line: the suggestion comes back on the line, struck through and beside, never applied by itself.
    const hook = dock.getByTestId("script-row").first().getByTestId("script-text");
    await hook.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+k");
    const box = page.getByTestId("ask-box");
    await expect(box).toHaveAttribute("data-selection", "true");
    await expect(box.getByTestId("ask-quote")).toContainText("I launched my app");
    await expect(box.getByTestId("ask-chip")).toHaveText(["Shorter", "Punchier", "Say it like me"]);
    await box.getByTestId("ask-chip").first().click();
    await expect(box).toHaveCount(0);
    const suggestion = dock.getByTestId("script-suggestion");
    await expect(suggestion).toBeVisible({ timeout: 30_000 });
    await expect(suggestion.getByTestId("script-suggestion-old")).toHaveText("I launched my app and a few people came");
    await expect(suggestion.getByTestId("script-suggestion-new")).toHaveText("I launched. A few came.");
    expect((await planLines(page))[0].text).toBe("I launched my app and a few people came");
    await suggestion.getByTestId("script-suggestion-accept").click();
    await expect.poll(async () => (await planLines(page))[0].text).toBe("I launched. A few came.");

    // Doc view: the page, the gap's question in the margin beside its line.
    await page.getByTestId("script-view-doc").click();
    const pageView = page.getByTestId("script-page");
    await expect(pageView).toBeVisible();
    await expect(page.getByTestId("script-chat")).toHaveCount(0);
    await expect(page.getByTestId("script-ask-cobble")).toBeVisible();
    await pageView.getByTestId("script-gap").click();
    const margin = page.getByTestId("tiny-question");
    await expect(margin).toHaveAttribute("data-where", "margin");
    await expect(margin).toContainText("What changed it?");
    await margin.getByTestId("tiny-question-option").filter({ hasText: "Talking to users" }).click();
    await expect.poll(async () => (await planLines(page))[2].text).toBe("The thing that changed it was talking to users");
    await expect(page.getByTestId("script-ready-edit")).toHaveAttribute("data-state", "ready");
    // No gap ever reaches the cut as literal text.
    const spoken = await page.evaluate(async () => {
      const plan = (window as unknown as Hook).__openreelE2E.project.getState().project.videoPlan.plan;
      return plan.lines.map((l: { text: string }) => l.text).join(" | ");
    });
    expect(spoken).not.toMatch(/[[\]]/);
    await page.getByTestId("script-ready-edit").click();
    await expect(page).toHaveURL(/new-video\?projectId=/, { timeout: 15_000 });
  } finally {
    runs.stopAll();
    await companion.close();
  }
});
