import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";

/**
 * Dragging a clip from one track to another, slowly, across and along the border between them: no track header may
 * move up or down while the drag is in progress (they "twitched" near the border).
 */
test.use({ viewport: { width: 1440, height: 640 } });

/** The top of every track header, by its Lock button. */
const headerTops = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('button[aria-label="Lock"], button[aria-label="Unlock"]')].map((b) => Math.round(b.getBoundingClientRect().top)));

/** A new project has only Main. These drags need the five tracks a project saved before has: Titles and B-roll above Main, Dialogue and Music below. */
const savedProjectTracks = (page: Page) => page.evaluate(async () => {
  const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
  const store = () => useProjectStore.getState();
  await store().addTrack("text", 0, { mode: "standard", name: "Titles" });
  await store().addTrack("video", 1, { mode: "standard", name: "B-roll" });
  await store().addTrack("audio", undefined, { mode: "standard", name: "Dialogue", role: "dialogue" });
  await store().addTrack("audio", undefined, { mode: "standard", name: "Music", role: "music" });
  return (store().project.timeline.tracks as Array<{ name: string }>).map((track) => track.name);
});

test("tracks stay still while a clip is dragged across the border between two tracks", async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page);
  const clip = page.locator('[data-clip-kind="video"]').first();
  await clip.waitFor();
  expect(await savedProjectTracks(page)).toEqual(["Titles", "B-roll", "Main", "Dialogue", "Music"]);
  await page.waitForTimeout(300);
  const box = (await clip.boundingBox())!;
  const before = await headerTops(page);
  expect(before.length).toBeGreaterThan(1);

  // Grab the clip, then move up a pixel at a time through the border with the track above, and wobble on it.
  const x = box.x + box.width / 2;
  let y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const seen = new Set<string>();
  const samples: number[][] = [];
  const path: number[] = [];
  for (let i = 0; i < 90; i++) path.push(-1);
  for (let i = 0; i < 40; i++) path.push(i % 2 ? 2 : -2);
  for (const dy of path) {
    y += dy;
    await page.mouse.move(x + 1, y);
    await page.waitForTimeout(16);
    const tops = await headerTops(page);
    samples.push(tops);
    seen.add(tops.join(","));
  }
  await page.mouse.up();
  const moved = samples.filter((tops) => tops.join(",") !== before.join(","));
  console.log(`[drag] header tops before ${before.join(",")}; distinct layouts during the drag: ${seen.size}; frames off the start: ${moved.length}/${samples.length}`);
  for (const layout of seen) console.log(`[drag]   ${layout}`);
  expect(seen.size, "the track headers moved during the drag").toBe(1);
  expect([...seen][0]).toBe(before.join(","));
});

test("pushing a clip to the bottom edge still scrolls the tracks", async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page);
  const clip = page.locator('[data-clip-kind="video"]').first();
  await clip.waitFor();
  expect(await savedProjectTracks(page)).toHaveLength(5);
  await page.waitForTimeout(300);
  const box = (await clip.boundingBox())!;
  const area = (await page.getByTestId("timeline-tracks-scroll").boundingBox())!;
  const before = await headerTops(page);
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  // Up out of the bottom zone first, then down to the very edge, and hold.
  await page.mouse.move(x + 1, area.y + area.height / 2, { steps: 8 });
  await page.mouse.move(x + 2, area.y + area.height - 2, { steps: 8 });
  await page.waitForTimeout(600);
  const after = await headerTops(page);
  await page.mouse.up();
  console.log(`[drag] edge: before ${before.join(",")}, after ${after.join(",")}`);
  expect(after[0]).toBeLessThan(before[0]);
});
