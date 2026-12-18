import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers";

/**
 * The wheel (or a pinch) zooms the viewer and the timeline around the pointer, and the ruler's ticks follow the zoom.
 */
type Hook = { __openreelE2E: Record<string, { getState(): any }> };
test.use({ viewport: { width: 1440, height: 900 } });

const centre = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** The ruler's major step in seconds, and the pixels between two labelled ticks. */
const ruler = (page: Page) => page.evaluate(() => {
  const el = document.querySelector<HTMLElement>("[data-timeline-ruler]")!;
  const majors = [...el.querySelectorAll<HTMLElement>('[data-ruler-tick="major"]')].map((tick) => tick.getBoundingClientRect().left);
  return { step: Number(el.dataset.majorStep), spacing: Math.round(majors[1] - majors[0]), majors: majors.length, minors: el.querySelectorAll('[data-ruler-tick="minor"]').length };
});

test("wheel zooms the viewer and the timeline, and the ruler ticks follow", async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);

  // Viewer: Fit, then the wheel zooms in, and the label says by how much; a click returns to Fit.
  const zoom = page.getByTestId("viewer-zoom");
  await expect(zoom).toHaveText("Fit");
  const picture = await centre(page, ".workspace-preview-area");
  await page.mouse.move(picture.x, picture.y);
  for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, -100);
  await expect(zoom).toHaveText(/^\d+%$/);
  expect(Number((await zoom.textContent())!.replace("%", ""))).toBeGreaterThan(100);
  await zoom.click();
  await expect(zoom).toHaveText("Fit");

  // Timeline: tick marks only, at least 90 px between labels.
  const before = await ruler(page);
  expect(before.majors).toBeGreaterThan(1);
  expect(before.minors).toBeGreaterThan(before.majors);
  expect(before.spacing).toBeGreaterThanOrEqual(89);
  const pps = () => page.evaluate(() => (window as unknown as Hook).__openreelE2E.timeline.getState().pixelsPerSecond as number);
  const ppsBefore = await pps();

  // Ctrl + wheel over the tracks zooms in around the pointer: the moment under it stays under it.
  const tracks = page.getByTestId("timeline-tracks-scroll");
  const box = (await tracks.boundingBox())!;
  const pointer = { x: box.x + box.width * 0.6, y: box.y + 30 };
  const timeUnderPointer = () => page.evaluate(({ x }) => {
    const el = document.querySelector<HTMLElement>('[data-testid="timeline-tracks-scroll"]')!;
    const pps = (window as unknown as Hook).__openreelE2E.timeline.getState().pixelsPerSecond as number;
    return (x - el.getBoundingClientRect().left + el.scrollLeft) / pps;
  }, pointer);
  await page.mouse.move(pointer.x, pointer.y);
  const anchor = await timeUnderPointer();
  await page.keyboard.down("Control");
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(pps).toBeGreaterThan(ppsBefore * 3);
  await page.waitForTimeout(300);
  expect(Math.abs((await timeUnderPointer()) - anchor)).toBeLessThan(0.1);

  const after = await ruler(page);
  expect(after.step).toBeLessThan(before.step);
  expect(after.spacing).not.toBe(before.spacing);
  expect(after.spacing).toBeGreaterThanOrEqual(89);

  // And back out: the ticks get coarser again.
  await page.keyboard.down("Control");
  for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 100);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await ruler(page)).step).toBeGreaterThan(after.step);
});
