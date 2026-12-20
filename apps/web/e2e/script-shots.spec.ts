import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { AgentRuns } from "../../../packages/agent-bridge/src/agent-runs";
import { writeSession } from "../../../packages/agent-bridge/src/session-file";
import { expectPaired, freePort, startCompanion } from "./cobble-bridge";

/**
 * Prompt 17: the Script screen as a person sees it, the same views before and after the redesign. Not a pass/fail check
 * on looks. The agent is the fake CLI (packages/agent-bridge/src/fixtures/fake-agent.mjs), so nothing real is called.
 *   SCRIPT_SHOTS=before|after OPENREEL_E2E_PORT=<port> pnpm exec playwright test e2e/script-shots.spec.ts --project gpu
 */
const phase = process.env.SCRIPT_SHOTS;
test.skip(!phase, "set SCRIPT_SHOTS=before or after");
const dir = fileURLToPath(new URL(`../../../reference/p17-shots/${phase ?? "none"}/`, import.meta.url));
const FAKE = fileURLToPath(new URL("../../../packages/agent-bridge/src/fixtures/fake-agent.mjs", import.meta.url));
const CONNECTOR = fileURLToPath(new URL("../../../packages/agent-bridge/bin/cobble-mcp.mjs", import.meta.url));
test.describe.configure({ mode: "serial" });

const DRAFT = [
  { role: "hook", text: "I launched my app and nobody came", layout: "face-close" },
  { role: "line", text: "I spent four months on features nobody asked for", layout: "face-close" },
  { role: "line", text: "Here is the dashboard on launch day", layout: "face-top-screen-bottom", shotNote: "analytics dashboard" },
  { role: "line", text: "Next time I would ship the smallest thing in two weeks", layout: "face-close" },
  { role: "end", text: "Follow along and I will show you the next launch", layout: "face-close" },
];

async function shot(page: Page, name: string) {
  mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${dir}${name}.png` });
}

/** Home → Plan a video, the way a person starts a script. */
async function planAVideo(page: Page, port: number) {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await expect(page.getByTestId("script-screen")).toBeVisible({ timeout: 60_000 });
}

async function writeDraft(page: Page) {
  await page.evaluate(async (lines) => {
    const { planAction, runPlanActions } = await import("/src/video-plan/plan-commands.ts" as string);
    const plan = { id: `plan-shots`, version: 1, source: "agent", updatedAt: Date.now(), lines: lines.map((l: Record<string, string>, i: number) => ({ id: `shot-line-${i}`, editedByPerson: false, ...l })) };
    const result = await runPlanActions("Write the script", [planAction("plan/set", { plan })]);
    if (!result.success) throw new Error(JSON.stringify(result.error));
  }, DRAFT);
}

for (const width of [1440, 1280]) {
  const suffix = width === 1440 ? "" : `-${width}`;
  test(`no agent at ${width}: empty, then a draft`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 800 });
    await planAVideo(page, await freePort());
    await shot(page, `01-empty-no-agent${suffix}`);
    await writeDraft(page);
    await shot(page, `02-draft-no-agent${suffix}`);
  });
}

test("with an agent connected: empty, then a draft", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const port = await freePort();
  await planAVideo(page, port);
  const work = mkdtempSync(join(tmpdir(), "cobble-script-shots-"));
  const companion = await startCompanion(page, port);
  const sessionFile = join(work, "session.json");
  writeSession(sessionFile, { token: companion.token, bridgePort: port, editorUrl: page.url(), pid: process.pid });
  const runs = new AgentRuns({ relay: companion.relay, sessionFile, connector: CONNECTOR, workDir: join(work, "work"), env: { ...process.env, COBBLE_AGENT_CLI: FAKE } });
  try {
    await expectPaired(page);
    await runs.check();
    await shot(page, "03-empty-with-agent");
    await writeDraft(page);
    await shot(page, "04-draft-with-agent");
    if (phase === "after") {
      await page.getByTestId("script-dock-close").click();
      await shot(page, "06-dock-closed");
      await page.getByTestId("script-dock-open").click();
      await page.keyboard.press("ControlOrMeta+Backslash");
      await expect(page.getByTestId("script-page")).toBeVisible();
      await shot(page, "07-doc-view");
      await page.evaluate(async () => {
        const { planAction, runPlanActions } = await import("/src/video-plan/plan-commands.ts" as string);
        await runPlanActions("Gap", [planAction("plan/updateLine", { lineId: "shot-line-1", patch: { text: "I spent [how many?] months on features nobody asked for", gaps: [{ id: "g1", label: "how many?", question: "How many months?", options: ["Two", "Four", "Six"] }] } })]);
        const { useScriptUi } = await import("/src/video-plan/script-store.ts" as string);
        useScriptUi.getState().askQuestion({ projectId: (await import("/src/stores/project-store.ts" as string)).useProjectStore.getState().project.id, question: "How many months?", options: ["Two", "Four", "Six"], lineId: "shot-line-1", gapId: "g1" });
      });
      await shot(page, "08-doc-gap-question");
      await page.keyboard.press("ControlOrMeta+Backslash");
      await shot(page, "09-chat-gap-question");
      await page.keyboard.press("ControlOrMeta+k");
      await shot(page, "10-ask-box");
      await page.keyboard.press("Escape");
    }
  } finally {
    await companion.close();
  }
});

test("phone width: a draft", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await planAVideo(page, await freePort());
  await writeDraft(page);
  await shot(page, "05-draft-phone");
});
