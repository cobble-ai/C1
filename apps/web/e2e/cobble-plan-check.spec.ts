import { existsSync, rmSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { buildCut, makeShoot, openShoot } from "./plan-shoot";

/**
 * The editor with the plan beside the cut (prompt 11, part 7), on the generated plan shoot
 * (plan-shoot.ts: six lines in six layouts, line 5 never filmed), built into a cut by the builder.
 *
 *  Plan tab marks, the plan row's segments, clicking a line seeks to it and selects its clips, hovering highlights
 *  them, a hand move moves the segment, deleting a line's clips turns its mark to "–" and undo restores it, the check
 *  never changes the timeline, and "Re-cut changed lines" after a layout change.
 */

interface PlacedClip { id: string; trackId: string; startTime: number; duration: number; inPoint: number; outPoint: number; part?: string; layout?: string }

/** One hand edit through the editor's own action path (one undo step), as a drag or a key would make it. */
async function act(page: Page, type: string, params: Record<string, unknown>): Promise<void> {
  const error = await page.evaluate(async ({ type, params }) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const outcome = await useProjectStore.getState().executeAction({ type, id: `e2e-${Math.random()}`, timestamp: Date.now(), params });
    return outcome.success ? null : JSON.stringify(outcome.error);
  }, { type, params });
  expect(error, `${type} failed`).toBeNull();
}

const lineClips = (page: Page, lineId: string): Promise<PlacedClip[]> => page.evaluate(async (lineId) => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  return useProjectStore.getState().project.timeline.tracks
    .flatMap((track: { clips: Array<Record<string, unknown> & { metadata?: Record<string, unknown> }> }) => track.clips)
    .filter((clip: { metadata?: Record<string, unknown> }) => clip.metadata?.planLineId === lineId)
    .map((clip: Record<string, unknown> & { metadata?: Record<string, unknown> }) => ({
      id: clip.id, trackId: clip.trackId, startTime: clip.startTime, duration: clip.duration, inPoint: clip.inPoint, outPoint: clip.outPoint,
      part: clip.metadata?.planPart, layout: clip.metadata?.planLayout,
    }))
    .sort((a: PlacedClip, b: PlacedClip) => a.startTime - b.startTime);
}, lineId);

const timelineJson = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const state = useProjectStore.getState();
  return { tracks: JSON.stringify(state.project.timeline.tracks), undo: state.actionExecutor.getHistory().peekUndo()?.id ?? null };
});

const segStart = async (page: Page, lineId: string) => Number(await page.getByTestId(`plan-seg-${lineId}`).getAttribute("data-start"));

async function undoButton(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
}

test.describe.configure({ mode: "serial" });

test("the plan beside the cut: Plan tab, plan row, top bar, re-cut changed lines", async ({ page }) => {
  test.setTimeout(300_000);
  const shoot = makeShoot();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await openShoot(page, shoot);
    await buildCut(page);

    // ---- The Plan tab, next to All media and Lines --------------------------------------------------------------
    await page.getByTestId("media-plan").click();
    await expect(page.getByTestId("plan-tab")).toBeVisible();
    for (const id of ["L1", "L2", "L3", "L4", "L6"]) await expect(page.getByTestId(`plan-line-${id}`)).toHaveAttribute("data-mark", "match");
    await expect(page.getByTestId("plan-line-L5")).toHaveAttribute("data-mark", "none");
    await expect(page.getByTestId("plan-line-L1").getByTestId("plan-line-mark")).toHaveText("✓");
    await expect(page.getByTestId("plan-line-L5").getByTestId("plan-line-mark")).toHaveText("–");
    for (const button of await page.getByTestId("plan-tab").getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByTestId("plan-recut-changed")).toHaveCount(0);
    await expect(page.getByTestId("plan-edit-script")).toBeVisible();

    // ---- The plan row: one segment per placed line, labelled, over its clips -------------------------------------
    const labels: Record<string, string> = { L1: "Hook", L2: "1", L3: "2", L4: "3", L6: "End" };
    for (const [id, label] of Object.entries(labels)) {
      await expect(page.getByTestId(`plan-seg-${id}`)).toHaveText(label);
      const clips = await lineClips(page, id);
      expect(await segStart(page, id)).toBeCloseTo(Math.min(...clips.map((c) => c.startTime)), 3);
    }
    await expect(page.getByTestId("plan-seg-L5")).toHaveCount(0);

    // ---- Clicking a line moves the playhead to its start and selects its clips -------------------------------------
    await page.getByTestId("plan-line-L3").click();
    const l3 = await lineClips(page, "L3");
    // Read after the viewer's clock has had time to answer, so a playhead it puts back would show.
    await page.waitForTimeout(1000);
    const after = await page.evaluate(async () => {
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const { useUIStore } = await import("/src/stores/ui-store.ts" as string);
      return { at: useTimelineStore.getState().playheadPosition, selected: useUIStore.getState().selectedItems.map((item: { id: string }) => item.id) };
    });
    expect(after.at).toBeCloseTo(Math.min(...l3.map((c) => c.startTime)), 2);
    expect([...after.selected].sort()).toEqual(l3.map((c) => c.id).sort());
    await expect(page.getByTestId("plan-seg-L3")).toHaveAttribute("aria-current", "true");
    await expect(page.getByTestId("plan-line-L3")).toHaveAttribute("aria-current", "true");

    // ---- Hovering a line highlights its clips on the timeline -----------------------------------------------------
    await page.getByTestId("plan-line-L2").hover();
    const l2 = await lineClips(page, "L2");
    await expect(page.getByTestId("plan-hover-style")).toBeAttached();
    const outline = await page.locator(`[data-timeline-item-id="${l2[0].id}"]`).first().evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).toBe("solid");
    await page.getByTestId("plan-line-L5").hover();
    await expect(page.getByTestId("plan-hover-style")).toHaveCount(0);

    // ---- The top bar: Check against plan, with the count of open items -------------------------------------------
    const button = page.getByTestId("plan-check-button");
    await expect(button).toContainText("Check against plan");
    expect(Number(await page.getByTestId("plan-check-count").textContent())).toBeGreaterThan(0);

    // ---- The check only reads: a second of it running leaves the timeline and the undo stack as they were --------
    const still = await timelineJson(page);
    await page.waitForTimeout(1000);
    expect(await timelineJson(page)).toEqual(still);

    // ---- Moving a clip by hand moves its segment --------------------------------------------------------------------
    const end = await lineClips(page, "L6");
    const endStart = await segStart(page, "L6");
    for (const clip of end) await act(page, "clip/move", { clipId: clip.id, startTime: clip.startTime + 2 });
    await expect.poll(() => segStart(page, "L6"), { timeout: 5000 }).toBeCloseTo(endStart + 2, 3);
    await expect(page.getByTestId("plan-line-L6")).toHaveAttribute("data-mark", "match");

    // ---- Deleting a line's clips turns its mark to "–"; undo restores it --------------------------------------------
    await act(page, "clip/removeBatch", { clipIds: l3.map((c) => c.id) });
    await expect(page.getByTestId("plan-line-L3")).toHaveAttribute("data-mark", "none");
    await expect(page.getByTestId("plan-line-L3").getByTestId("plan-line-mark")).toHaveText("–");
    await expect(page.getByTestId("plan-seg-L3")).toHaveCount(0);
    await undoButton(page);
    await expect(page.getByTestId("plan-line-L3")).toHaveAttribute("data-mark", "match");
    await expect(page.getByTestId("plan-seg-L3")).toHaveCount(1);
    expect(await segStart(page, "L3")).toBeCloseTo(Math.min(...l3.map((c) => c.startTime)), 3);

    // ---- A layout changed in the plan after the cut: Re-cut changed lines appears, and re-cuts that line ------------
    await page.evaluate(async () => {
      const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
      await runPlanActions("Change a layout", [planAction("plan/setLayout", { lineId: "L4", layout: "face-full" })]);
    });
    await expect(page.getByTestId("plan-line-L4")).toHaveAttribute("data-mark", "differs");
    await expect(page.getByTestId("plan-seg-L4")).toHaveAttribute("data-mark", "differs");
    const before = { l1: await lineClips(page, "L1"), l2: await lineClips(page, "L2") };
    await page.getByTestId("plan-recut-changed").click();
    await expect(page.getByTestId("plan-recut-changed")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("plan-line-L4")).toHaveAttribute("data-mark", "match");
    const l4 = await lineClips(page, "L4");
    expect(l4.every((c) => c.layout === "face-full" && c.part === "speech")).toBe(true);
    expect(await lineClips(page, "L1")).toEqual(before.l1);
    expect(await lineClips(page, "L2")).toEqual(before.l2);

    expect(errors).toEqual([]);
  } finally {
    if (existsSync(shoot.dir)) rmSync(shoot.dir, { recursive: true, force: true });
  }
});
