import type { Page } from "@playwright/test";

/** Home's other ways to start are behind "+" (prompt 30). */
async function fromMore(page: Page, testId: string): Promise<void> {
  await page.getByTestId("home-more").click({ timeout: 60_000 });
  await page.getByTestId(testId).click();
}
export const openBlank = (page: Page): Promise<void> => fromMore(page, "home-new");
/** A new video to plan with nothing in it: the Plan screen. */
export const openPlan = (page: Page): Promise<void> => fromMore(page, "home-nothing");
export const openSample = (page: Page): Promise<void> => fromMore(page, "home-sample");
/** Rename, Duplicate, Delete and Open of one video, behind its "…". */
export async function videoMenu(page: Page, name: string, item: "Open" | "Rename" | "Duplicate" | "Delete"): Promise<void> {
  const card = page.getByTestId("project-card").filter({ hasText: name }).first();
  await card.getByTestId("project-more").click();
  await card.getByRole("menuitem", { name: item, exact: true }).click();
}
/** Opens a video from Home, whatever its next step is. */
export async function openVideo(page: Page, name: string): Promise<void> {
  const card = page.getByTestId("project-card").filter({ hasText: name }).first();
  const drafts = page.getByTestId("videos-empty");
  await card.or(drafts).first().waitFor({ timeout: 60_000 });
  // A video with nothing in it is behind "1 empty draft".
  if (!(await card.isVisible())) await drafts.click();
  await card.waitFor();
  await videoMenu(page, name, "Open");
}
/** Back to the video that is open: in the account menu (prompt 30). */
export async function backToEditor(page: Page): Promise<void> {
  await page.getByTestId("profile-menu").click();
  await page.getByTestId("menu-back").click();
}
