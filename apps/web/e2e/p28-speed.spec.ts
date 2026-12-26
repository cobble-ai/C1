import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { GROUPS, shoot, type Ctx } from "./p28-screens";

/**
 * Prompt 28: Cobble must not slow playback or export. The same cut, the same steps, run on the checkout before the
 * redesign and on this one, in turns. Needs COBBLE_P28_SPEED (a file for the numbers).
 */
const OUT = process.env.COBBLE_P28_SPEED ?? "";
test.skip(!OUT, "needs COBBLE_P28_SPEED (a file for the numbers)");

test("playback, at rest and while Cobble works, and an export", async ({ page, baseURL }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const group = GROUPS.find((g) => g.id === "editor")!;
  const ctx = { page, base: baseURL!, port: await freePort(), shoot, ids: {} } as unknown as Ctx;
  await group.setUp(ctx);
  const open = async (id: string) => { await group.rest?.(ctx); await group.screens.find((s) => s.id === id)!.open(ctx); await page.waitForTimeout(1000); };
  /** Four seconds of playing: how far apart the page's frames were, and how much of the time the page was busy. */
  const play = () => page.evaluate(async () => {
    const timeline = (window as unknown as { __openreelE2E: { timeline: any } }).__openreelE2E.timeline;
    timeline.getState().seekTo(0);
    await new Promise((done) => setTimeout(done, 400));
    const gaps: number[] = [];
    let busy = 0;
    const watch = new PerformanceObserver((list) => { for (const entry of list.getEntries()) busy += entry.duration; });
    watch.observe({ type: "longtask" });
    timeline.getState().play();
    const from = timeline.getState().playheadPosition;
    const began = performance.now();
    let last = began;
    while (performance.now() - began < 4000) { const at = await new Promise<number>((done) => requestAnimationFrame(done)); gaps.push(at - last); last = at; }
    const moved = timeline.getState().playheadPosition - from;
    timeline.getState().pause();
    watch.disconnect();
    gaps.sort((a, b) => a - b);
    return { fps: Math.round(gaps.length / 0.04) / 100, p95: Math.round(gaps[Math.floor(gaps.length * 0.95)] * 10) / 10, late: gaps.filter((gap) => gap > 34).length, busy: Math.round(busy), moved: Math.round(moved * 100) / 100 };
  });
  const rest = [], working = [], exports = [];
  await open("editor");
  await play();
  for (let i = 0; i < 4; i++) rest.push(await play());
  for (let i = 0; i < 4; i++) { await open("editor-chat-running"); working.push(await play()); }
  await group.rest?.(ctx);
  await page.waitForTimeout(1000);
  for (let i = 0; i < 5; i++) {
    await page.evaluate(async () => (await import("/src/stores/ui-store.ts" as string)).useUIStore.getState().openModal("export"));
    const button = page.getByRole("dialog").first().getByRole("button", { name: "Export Video" });
    await expect(button).toBeEnabled();
    const from = Date.now();
    await button.click();
    await expect(page).toHaveURL(/\/done$/, { timeout: 120_000 });
    exports.push(Date.now() - from);
    await page.evaluate(() => { location.hash = "#/editor"; });
    await page.waitForTimeout(1500);
  }
  writeFileSync(OUT, JSON.stringify({ rest, working, exports }));
  console.log("SPEED", JSON.stringify({ rest, working, exports }));
  await group.tearDown?.(ctx);
});
