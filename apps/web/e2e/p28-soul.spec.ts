import { expect, test } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { openEditor } from "./helpers";
import { connect, home } from "./buddy-kit";

/**
 * Prompt 28: Cobble's face follows a real run: thinking, working, done, stuck. A stand-in agent with the real connector
 * and tools. (The back and forth that was on Home is questions to answer since prompt 30: p30-home.spec.ts.)
 */
const EDITOR = [
  { match: "look at it slowly$", commands: ["sleep 1200", "call read_timeline {}", "sleep 1200", "say Looks fine to me."] },
  { match: "break it$", commands: ["call read_timeline {}", "fail The agent stopped before it was done."] },
];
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
