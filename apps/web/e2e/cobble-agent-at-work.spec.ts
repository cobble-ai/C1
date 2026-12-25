import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion, type Companion, type Mcp } from "./cobble-bridge";

/** Prompt 24: the status words left the chat. What the agent last did, as the activity store holds it. */
const lastWork = (page: Page) => page.evaluate(async () => {
  const { useAgentActivity } = await import("/src/stores/agent-activity-store.ts" as string);
  const { useVersions } = await import("/src/stores/versions-store.ts" as string);
  const request = useAgentActivity.getState().last;
  if (!request) return "";
  const set = useVersions.getState().set;
  const name = request.versionId === set.currentId ? "" : `${set.versions.find((v: { id: string }) => v.id === request.versionId)?.name ?? ""}: `;
  return `${name}${request.summary}.`;
});
/** Prompt 24: "Show the agent's cursor" moved to Settings; the same switch, set as Settings sets it. */
const setAnimate = (page: Page, on: boolean) => page.evaluate(async (value) => {
  const { useAgentActivity } = await import("/src/stores/agent-activity-store.ts" as string);
  useAgentActivity.getState().setAnimate(value);
}, on);

/** The agent at work: it moves only for real tool calls, never blocks a person, and is never in an export. */

interface Moved { id: string; ms: number; target: string }

async function start(page: Page): Promise<{ companion: Companion; mcp: Mcp }> {
  const port = await freePort();
  // Write down every animation the page starts for the agent.
  await page.addInitScript(() => {
    const seen: Moved[] = [];
    (window as unknown as { moved: Moved[] }).moved = seen;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const id = typeof options === "object" ? options?.id ?? "" : "";
      if (id.startsWith("cobble-agent")) seen.push({ id, ms: Number((options as KeyframeAnimationOptions).duration), target: (this as HTMLElement).dataset.timelineItemId ?? this.tagName });
      return animate.call(this, frames, options);
    };
  });
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  await expectPaired(page);
  return { companion, mcp: companion.mcp("one") };
}

const moved = (page: Page) => page.evaluate(() => (window as unknown as { moved: Moved[] }).moved.splice(0));
const clips = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  return (useProjectStore.getState().project.timeline.tracks as any[]).flatMap((track) => track.clips).map((clip) => ({ id: clip.id as string, start: clip.startTime as number, duration: clip.duration as number }))
    .sort((a: { start: number }, b: { start: number }) => a.start - b.start);
});
// A text track's id, or a new id: a new project has only Main, and edit_add_overlay makes the track it names.
const track = async (mcp: Mcp) => /Track (\S+) “[^”]*” \(text/.exec(await mcp.call("read_timeline"))?.[1] ?? "titles";
const cursor = (page: Page) => page.getByTestId("agent-cursor");

test("clips slide, new things fade in, and a cursor goes to them, only for real calls", async ({ page }) => {
  test.setTimeout(180_000);
  const { companion, mcp } = await start(page);
  try {
    await page.waitForTimeout(1500);
    expect(await moved(page)).toEqual([]);
    await expect(cursor(page)).toHaveCount(0);

    const [whole] = await clips(page);
    expect(await mcp.call("edit_split", { clipId: whole.id, time: 2 })).toMatch(/^Done/);
    await expect(cursor(page)).toBeVisible();
    await expect(cursor(page)).toHaveAttribute("data-tool", "edit_split");
    await expect(cursor(page)).toHaveText("Split a clip");
    await expect.poll(() => lastWork(page)).toContain("Split a clip.");
    await page.waitForTimeout(300);
    await moved(page);

    const [left, right] = await clips(page);
    expect(await mcp.call("edit_delete", { clipIds: [left.id], ripple: true })).toMatch(/^Done/);
    await page.waitForTimeout(400);
    const slides = await moved(page);
    expect(slides).toEqual([{ id: "cobble-agent-slide", ms: expect.any(Number), target: right.id }]);
    expect(slides[0].ms).toBeLessThanOrEqual(300);
    // Cobble stands on the timeline's bar above the clip that moved (prompt 28), covers no clip, and takes no clicks.
    const box = (await page.locator(`[data-timeline-item-id="${right.id}"]`).boundingBox())!;
    const at = await cursor(page).evaluate((element) => { const { left: x, top: y, bottom } = element.getBoundingClientRect(); return { x, y, bottom, events: getComputedStyle(element).pointerEvents }; });
    expect(at.events).toBe("none");
    expect(at.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(at.x).toBeLessThanOrEqual(box.x + box.width + 1);
    const bar = (await page.getByTestId("timeline-head").boundingBox())!;
    expect(at.y).toBeGreaterThanOrEqual(bar.y - 1);
    expect(at.y).toBeLessThanOrEqual(bar.y + bar.height + 1);
    expect(at.bottom).toBeLessThanOrEqual(box.y + 1);

    const added = await mcp.call("edit_add_overlay", { kind: "text", trackId: await track(mcp), startTime: 0.5, duration: 2, text: "Hello" });
    expect(added).toMatch(/^Done/);
    await page.waitForTimeout(400);
    expect((await moved(page)).map((item) => item.id)).toContain("cobble-agent-fade");

    // A read changes nothing, so nothing moves. Neither does time passing.
    await mcp.call("read_timeline");
    await page.waitForTimeout(1500);
    expect(await moved(page)).toEqual([]);
    // With no calls the cursor goes away.
    await expect(cursor(page)).toHaveCount(0, { timeout: 10_000 });
    // A person's own edit is not shown as the agent's.
    await page.evaluate(async () => {
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      await useProjectStore.getState().undo();
    });
    await page.waitForTimeout(500);
    expect(await moved(page)).toEqual([]);
  } finally {
    await companion.close();
  }
});

test("a person can drag and click while the agent is working", async ({ page }) => {
  test.setTimeout(180_000);
  const { companion, mcp } = await start(page);
  try {
    const [whole] = await clips(page);
    await mcp.call("edit_trim", { clipId: whole.id, outPoint: 2 });
    let working = true;
    const busy = (async () => {
      for (let volume = 1; working; volume = volume > 0.5 ? volume - 0.1 : 1) await mcp.call("edit_volume", { clipId: whole.id, volume: Number(volume.toFixed(1)) });
    })();
    await expect(cursor(page)).toBeVisible();
    const item = page.locator(`[data-timeline-item-id="${whole.id}"]`);
    const box = (await item.boundingBox())!;
    await item.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await expect(item).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await clips(page))[0].start).toBeGreaterThan(0.5);
    working = false;
    await busy;
    expect((await clips(page))[0].start).toBeGreaterThan(0.5);
  } finally {
    await companion.close();
  }
});

test("the off switch and the reduced-motion setting turn it off, and work on another version is not shown here", async ({ page }) => {
  test.setTimeout(180_000);
  const { companion, mcp } = await start(page);
  try {
    const [whole] = await clips(page);
    const shift = async (versionId?: string) => {
      const reply = await mcp.call("edit_reorder", { clipId: whole.id, startTime: 1 + Math.random(), ...(versionId ? { versionId } : {}) });
      expect(reply).toMatch(/^Done/);
      await page.waitForTimeout(400);
      return moved(page);
    };
    expect((await shift()).map((item) => item.id)).toEqual(["cobble-agent-slide"]);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(300);
    expect(await shift()).toEqual([]);
    await expect(cursor(page)).toHaveCount(0);
    await expect.poll(() => lastWork(page)).toContain("Moved a clip.");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(300);
    expect(await shift()).toHaveLength(1);

    await setAnimate(page, false);
    expect(await shift()).toEqual([]);
    await expect(cursor(page)).toHaveCount(0);
    await setAnimate(page, true);
    expect(await shift()).toHaveLength(1);

    // Two variations are worked on off screen: no cursor here for them, and their line says which.
    await mcp.call("create_variations", { variations: [{ spec: "a", name: "Alpha" }, { spec: "b", name: "Beta" }] });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(7_000);
    expect(await shift("v2")).toEqual([]);
    expect(await shift("v3")).toEqual([]);
    await expect(cursor(page)).toHaveCount(0);
    await expect.poll(() => lastWork(page)).toContain("Beta: Moved a clip.");
    // On screen, only that version's own cursor.
    await page.getByTestId("version-picker").click();
    await page.getByTestId("open-variations").click();
    await page.locator('[data-version-id="v3"]').getByRole("button", { name: "Play it all" }).click();
    await shift("v3");
    await shift("v2");
    await expect(cursor(page)).toHaveCount(1);
    await expect(cursor(page)).toHaveAttribute("data-version-id", "v3");
  } finally {
    await companion.close();
  }
});

test("an export is the same with the agent's work showing or not", async ({ page }) => {
  test.setTimeout(240_000);
  const { companion, mcp } = await start(page);
  try {
    const [whole] = await clips(page);
    await mcp.call("edit_trim", { clipId: whole.id, outPoint: 1.5 });
    await mcp.call("edit_opening", { opening: "Same either way" });
    const exported = () => page.evaluate(async () => {
      const { exportProjectMp4 } = await import("/src/agent-bridge/export-mp4.ts" as string);
      const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
      const { blob } = await exportProjectMp4(useProjectStore.getState().getFullProject());
      const made = ((window as any).made ??= []) as Uint8Array[];
      return made.push(new Uint8Array(await blob.arrayBuffer()));
    });
    /** Where two exports differ. */
    const differ = (a: number, b: number) => page.evaluate(([one, two]) => {
      const made = (window as any).made as Uint8Array[];
      if (made[one].length !== made[two].length) return ["length"];
      const at: Array<number | string> = [];
      made[one].forEach((byte, index) => { if (byte !== made[two][index]) at.push(index); });
      return at.slice(0, 1000);
    }, [a, b]);
    await setAnimate(page, false);
    await exported();
    await exported();
    await page.waitForTimeout(1100);
    await exported();
    await setAnimate(page, true);
    await mcp.call("read_timeline");
    await expect(cursor(page)).toBeVisible();
    const exporting = exported();
    for (let i = 0; i < 4; i += 1) await mcp.call("edit_volume", { clipId: whole.id, volume: 1 });
    await exporting;
    // The encoder stamps when it ran: a handful of bytes that differ between any two exports. Everything else is the same.
    const stamp = new Set([...await differ(0, 1), ...await differ(0, 2)]);
    expect(stamp.size, "control: two exports differ only in the stamp").toBeLessThan(16);
    const change = await differ(0, 3);
    console.log(`[export] with it off, two exports differ in bytes [${[...stamp].join(", ")}]; off and on differ in [${change.join(", ")}]`);
    expect(change.length).toBeLessThan(16);
    for (const at of change) expect([...stamp].some((known) => Math.abs(Number(known) - Number(at)) < 8), `byte ${at}`).toBe(true);
  } finally {
    await companion.close();
  }
});
