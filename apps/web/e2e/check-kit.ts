import { expect, type Locator, type Page } from "@playwright/test";

/** Check the cut, prompt 28: the first finding is open, the rest are behind "N more", and one is open at a time. */
export async function showAllFindings(page: Page): Promise<void> {
  const more = page.getByTestId("check-more");
  // Findings come in one after another while the words load, so the button can be a moment late.
  await more.waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
  await pressMore(page);
}
async function pressMore(page: Page): Promise<void> {
  const more = page.getByTestId("check-more");
  if (await more.isVisible()) await more.click();
}
/** Opens a finding of the plan lens (what the plan and the cut have, and what to do), and gives it back. */
export async function openFinding(card: Locator): Promise<Locator> {
  await expect(async () => {
    await pressMore(card.page());
    expect(await card.count()).toBe(1);
  }).toPass({ timeout: 10_000 });
  if ((await card.getAttribute("data-opened")) === null) await card.getByRole("button").first().click();
  return card;
}
