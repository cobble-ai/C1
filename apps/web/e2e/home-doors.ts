import type { Page } from "@playwright/test";

/** Home's other ways to start are behind "…" (prompt 28). */
async function fromMore(page: Page, testId: string): Promise<void> {
  await page.getByTestId("home-more").click({ timeout: 60_000 });
  await page.getByTestId(testId).click();
}
export const openBlank = (page: Page): Promise<void> => fromMore(page, "home-new");
export const openSample = (page: Page): Promise<void> => fromMore(page, "home-sample");
/** Rename, Duplicate, Delete and Open of one video, behind its "…". */
export async function videoMenu(page: Page, name: string, item: "Open" | "Rename" | "Duplicate" | "Delete"): Promise<void> {
  const card = page.getByTestId("project-card").filter({ hasText: name }).first();
  await card.getByTestId("project-more").click();
  await card.getByRole("menuitem", { name: item, exact: true }).click();
}
/** Opens a video from Home: its picture is the button. */
export async function openVideo(page: Page, name: string): Promise<void> {
  await page.getByTestId("project-card").getByRole("button", { name: `Open ${name}`, exact: true }).first().click({ timeout: 60_000 });
}
