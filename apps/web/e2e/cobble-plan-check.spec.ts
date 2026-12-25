import { existsSync, rmSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openFinding, showAllFindings } from "./check-kit";
import { buildCut, makeShoot, openShoot } from "./plan-shoot";

/**
 * The editor with the plan beside the cut (prompt 11, part 7) and the plan check (part 8), on the generated plan shoot
 * (plan-shoot.ts: six lines in six layouts, line 5 never filmed), built into a cut by the builder.
 *
 *  1. Plan tab marks, the plan row's segments, clicking a line seeks to it and selects its clips, hovering highlights
 *     them, a hand move moves the segment, deleting a line's clips turns its mark to "–" and undo restores it, the
 *     check never changes the timeline, "Re-cut changed lines" after a layout change, and a fully matching cut shows
 *     "Matches your plan".
 *  2. Each item type from a scripted edit, "Use the plan" re-cuts only that line (one undo step), Keep the cut, a
 *     click previews the line, the export dialog's line (export not blocked), and the plan_check agent tool.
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

test("the plan beside the cut: Plan tab, plan row, top bar, re-cut changed lines, a fully matching cut", async ({ page }) => {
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
    await expect(button).toContainText("Check the cut");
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

    // ---- A fully matching cut: take the unfilmed line out, answer the question, and mark Cobble's changes fine -----
    await button.click();
    const panel = page.getByTestId("plan-check-panel");
    await expect(panel).toBeVisible();
    await (await openFinding(panel.locator('[data-kind="missing"]'))).getByTestId("check-remove").click();
    await expect(panel.locator('[data-kind="missing"]')).toHaveCount(0);
    await expect(page.getByTestId("plan-line-L5")).toHaveCount(0);
    // On a busy computer the list can be drawn again under the click, so a press that did nothing is pressed again.
    const decision = panel.locator('[data-kind="decision"]');
    await expect(async () => {
      if ((await decision.count()) > 0) await (await openFinding(decision)).getByTestId("check-option-first").click({ timeout: 3_000 });
      await expect(decision).toHaveCount(0, { timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    for (let guard = 0; guard < 40; guard += 1) {
      const open = panel.locator('[data-kind="auto-change"][data-state="open"]');
      if ((await open.count()) === 0) break;
      await (await openFinding(open.first())).getByTestId("check-fine").click();
      await page.waitForTimeout(300);
    }
    await expect(panel.locator('[data-testid="check-item"][data-state="open"]')).toHaveCount(0);
    await expect(page.getByTestId("plan-check-summary")).toHaveText("Matches your plan");
    await expect(button).toHaveText("Check the cut");
    await expect(page.getByTestId("plan-check-count")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    if (existsSync(shoot.dir)) rmSync(shoot.dir, { recursive: true, force: true });
  }
});

test("the plan check: every item from a scripted edit, Use the plan on one line, Keep the cut, preview, export, plan_check", async ({ page }) => {
  test.setTimeout(300_000);
  const shoot = makeShoot();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await openShoot(page, shoot);
    await buildCut(page);

    // ---- Scripted hand edits, one per item type (line 5 is missing already) -----------------------------------------
    // Layout differs: line 3's B-roll deleted, so it shows the face.
    const l4 = await lineClips(page, "L4");
    await act(page, "clip/removeBatch", { clipIds: l4.filter((c) => c.part !== "speech").map((c) => c.id) });
    // Text not heard: the hook trimmed to its first third.
    const hook = (await lineClips(page, "L1")).filter((c) => c.part === "speech");
    await act(page, "clip/trim", { clipId: hook[hook.length - 1].id, outPoint: hook[hook.length - 1].inPoint + hook[hook.length - 1].duration / 3 });
    // A different clip (the person's): the end slipped to another stretch of the talking clip.
    const end = (await lineClips(page, "L6")).filter((c) => c.part === "speech");
    await act(page, "clip/slip", { clipId: end[0].id, delta: shoot.spans.L1.start - end[0].inPoint });
    // Order differs: line 2 moved after the end.
    const l3 = await lineClips(page, "L3");
    const cutEnd = await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      return Math.max(...useProjectStore.getState().project.timeline.tracks.flatMap((t: { clips: Array<{ startTime: number; duration: number }> }) => t.clips.map((c) => c.startTime + c.duration)));
    });
    const shift = cutEnd + 1 - Math.min(...l3.map((c) => c.startTime));
    await act(page, "clip/moveBatch", { moves: l3.map((c) => ({ clipId: c.id, startTime: c.startTime + shift })) });

    // ---- Cut vs your plan ------------------------------------------------------------------------------------------
    await page.getByTestId("plan-check-button").click();
    const panel = page.getByTestId("plan-check-panel");
    await expect(panel.getByRole("heading", { name: "Check the cut" })).toBeVisible();
    const card = (id: string) => panel.locator(`[data-item-id="${id}"]`);
    // One finding is open at first; the others are behind "N more", each with its name (prompt 28).
    await expect(panel.locator('[data-testid="check-item"][data-opened]')).toHaveCount(1);
    await showAllFindings(page);
    await openFinding(card("missing:L5"));
    await expect(card("missing:L5")).toContainText("Plan: “This sentence about penguins was never recorded.”");
    await expect(card("missing:L5")).toContainText("Cut: Not in the cut.");
    await expect(card("layout:L4")).toContainText("Line 3: Layout differs");
    await openFinding(card("layout:L4"));
    // All of them were asked for, so each shows its buttons at once.
    await expect(card("layout:L4")).toHaveAttribute("data-opened", "true");
    await expect(card("layout:L4")).toContainText("Plan: B-roll");
    await expect(card("layout:L4")).toContainText("Cut: Face, full frame");
    await expect(card("text:L1")).toContainText("The hook: Text not heard");
    await openFinding(card("text:L1"));
    await expect(card("text:L1")).toContainText("Plan: “Nobody tells you how long editing takes.”");
    await expect(card("clip:L6")).toHaveAttribute("data-state", "info");
    await openFinding(card("clip:L6"));
    await expect(card("clip:L6")).toContainText("Cut: talking.mp4 at");
    await expect(card("text:L6")).toHaveAttribute("data-state", "open");
    await openFinding(card("order:L3"));
    await expect(card("order:L3")).toContainText("Plan: After line 1.");
    await expect(card("order:L3")).toContainText("Cut: After the end.");
    expect(await panel.locator('[data-kind="auto-change"][data-state="open"]').count()).toBeGreaterThan(0);
    await expect(panel.locator('[data-kind="decision"]')).toHaveCount(1);
    await expect((await openFinding(panel.locator('[data-kind="decision"]'))).getByRole("button", { name: /^Use the/ })).toHaveCount(3);
    // Every one has something to do, besides its own heading (a button for all of them since prompt 28).
    for (const id of ["missing:L5", "layout:L4", "text:L1", "order:L3"]) expect(await (await openFinding(card(id))).locator("button:not(.cb-check-title)").count()).toBeGreaterThanOrEqual(1);
    expect(await (await openFinding(card("missing:L5"))).locator("button:not(.cb-check-title)").count()).toBeGreaterThanOrEqual(2);
    await openFinding(card("layout:L4"));
    await expect(card("layout:L4").getByTestId("check-keep")).toHaveText("Keep the cut");
    await expect(card("layout:L4").getByTestId("check-plan")).toHaveText("Use the plan");
    await openFinding(card("missing:L5"));
    await expect(card("missing:L5").getByTestId("check-remove")).toHaveText("Remove from plan");
    await expect(card("missing:L5").getByTestId("check-add")).toHaveText("Add a clip");
    const change = panel.locator('[data-kind="auto-change"][data-state="open"]').first();
    await openFinding(change);
    await expect(change.getByTestId("check-undo")).toHaveText("Undo it");
    await expect(change.getByTestId("check-fine")).toHaveText("Fine");
    const summary = (await page.getByTestId("plan-check-summary").textContent()) ?? "";
    expect(summary).toMatch(/^1 of 6 lines match\. 5 need a look, Cobble made \d+ changes? you didn't ask for, and 1 question is open\.$/);
    const openCount = await panel.locator('[data-testid="check-item"][data-state="open"]').count();
    await expect(page.getByTestId("plan-check-count")).toHaveText(String(openCount));
    await expect(panel.getByTestId("plan-check-matching")).toContainText("1 line matches the plan");
    for (const b of await panel.getByRole("button").all()) if (await b.isVisible()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // ---- Use the plan re-cuts that line only, as one undo step -------------------------------------------------------
    const others = { L1: await lineClips(page, "L1"), L2: await lineClips(page, "L2"), L3: await lineClips(page, "L3"), L6: await lineClips(page, "L6") };
    await (await openFinding(card("layout:L4"))).getByTestId("check-plan").click();
    await expect(card("layout:L4")).toHaveCount(0, { timeout: 30_000 });
    const fixed = await lineClips(page, "L4");
    expect(fixed.some((c) => c.part === "picture")).toBe(true);
    for (const [id, clips] of Object.entries(others)) expect(await lineClips(page, id), `${id} untouched`).toEqual(clips);
    await expect(card("text:L1")).toHaveAttribute("data-state", "open");
    await expect(card("order:L3")).toHaveAttribute("data-state", "open");
    await undoButton(page);
    await expect(card("layout:L4")).toBeVisible();
    expect((await lineClips(page, "L4")).some((c) => c.part === "picture")).toBe(false);
    await page.getByRole("button", { name: "Redo", exact: true }).first().click();
    await expect(card("layout:L4")).toHaveCount(0, { timeout: 30_000 });

    // ---- Keep the cut: the item stops counting, and shows with the lines that match ----------------------------------
    const countBefore = Number(await page.getByTestId("plan-check-count").textContent());
    await (await openFinding(card("order:L3"))).getByTestId("check-keep").click();
    await expect(card("order:L3")).toHaveAttribute("data-state", "kept");
    await expect(page.getByTestId("plan-check-count")).toHaveText(String(countBefore - 1));

    // ---- Clicking an item previews its line in the viewer ------------------------------------------------------------
    await card("text:L1").getByTestId("check-item-preview").click();
    const hookClips = await lineClips(page, "L1");
    const playing = await page.evaluate(async () => {
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      const { useUIStore } = await import("/src/stores/ui-store.ts" as string);
      const s = useTimelineStore.getState();
      return { at: s.playheadPosition, state: s.playbackState, selected: useUIStore.getState().selectedItems.map((i: { id: string }) => i.id) };
    });
    expect(playing.at).toBeGreaterThanOrEqual(Math.min(...hookClips.map((c) => c.startTime)) - 0.01);
    expect(playing.at).toBeLessThan(Math.max(...hookClips.map((c) => c.startTime + c.duration)) + 0.05);
    expect([...playing.selected].sort()).toEqual(hookClips.map((c) => c.id).sort());
    // It plays the line and stops at its end.
    await expect.poll(async () => page.evaluate(async () => {
      const { useTimelineStore } = await import("/src/stores/timeline-store.ts" as string);
      return useTimelineStore.getState().playbackState;
    }), { timeout: 15_000 }).not.toBe("playing");

    // ---- plan_check, the agent's tool: read-only, one summary line first ------------------------------------------------
    const still = await timelineJson(page);
    const reply = await page.evaluate(async () => {
      const { handleTool } = await import("/src/agent-bridge/session.ts" as string);
      return (await handleTool("plan_check", {})) as { text: string; isError?: boolean };
    });
    expect(reply.isError).toBeFalsy();
    const [first] = reply.text.split("\n");
    expect(first).toMatch(/^\d of 6 lines match\. \d need a look, Cobble made \d+ changes? you didn't ask for, and 1 question is open\.$/);
    expect(reply.text).toContain("Missing, line 4 (L5");
    expect(reply.text).toContain("Text not heard, the hook (L1");
    expect(reply.text).toContain("build_cut_for_line lineId L1");
    expect(reply.text).toMatch(/Info only, nothing to do[^]*Different clip, the end \(L6/);
    expect(await timelineJson(page)).toEqual(still);

    // ---- The export dialog: one line, never blocking -------------------------------------------------------------------
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "Export", exact: true }).first().click();
    const line = page.getByTestId("export-plan-line");
    await expect(line).toBeVisible();
    await expect(line).toHaveText(new RegExp(`^${Number(await page.getByTestId("plan-check-count").textContent())} things left to check·Review$`));
    await expect(page.getByRole("button", { name: "Export Video" })).toBeEnabled();
    await page.getByTestId("export-plan-review").click();
    await expect(line).toHaveCount(0);
    await expect(page.getByTestId("plan-check-panel")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    if (existsSync(shoot.dir)) rmSync(shoot.dir, { recursive: true, force: true });
  }
});
