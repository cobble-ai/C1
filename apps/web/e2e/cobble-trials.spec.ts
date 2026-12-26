import { readFileSync } from "node:fs";
import { expect, test, type Download } from "@playwright/test";
import { openEditor } from "./helpers";
import { FIXTURE_PATH } from "./global-setup";

/** Trial reels and the inspiration board, as a person uses them in the editor. */

test("a 2 × 2 test: four looping openings, results typed and pasted, the winner with its warning, and the export with trial-set.csv", async ({ page }) => {
  test.setTimeout(300_000);
  await openEditor(page);
  await page.evaluate(() => window.dispatchEvent(new Event("cobble:trial-reels")));
  const view = page.getByTestId("trial-reels-view");
  await expect(view.getByTestId("trial-new")).toBeVisible();

  await view.getByLabel("Hook options").fill("Question, Bold claim");
  await view.getByRole("checkbox", { name: "Length" }).check();
  await view.getByLabel("Length options").fill("20 s, 40 s");
  await expect(view.getByTestId("trial-new-count")).toHaveText("2 hooks × 2 lengths: 4 versions.");
  await view.getByRole("button", { name: "Make the versions" }).click();

  const cards = view.getByTestId("trial-card");
  await expect(cards).toHaveCount(4);
  await expect(view.getByTestId("trial-difference").first()).toHaveText("Hook: Question; Length: 20 s");
  // Each card loops its first 3 seconds: 30 frames at 10 a second.
  await expect(cards.first().getByTestId("variation-opening")).toHaveAttribute("data-frames", "30", { timeout: 120_000 });

  const typeIn = async (index: number, [views, watch, shares, saves]: number[]) => {
    const card = cards.nth(index);
    await card.getByTestId("trial-add-numbers").click();
    await card.getByLabel("Views").fill(String(views));
    await card.getByLabel("Average watch (s)").fill(String(watch));
    await card.getByLabel("Shares").fill(String(shares));
    await card.getByLabel("Saves").fill(String(saves));
    await card.getByLabel("Saves").blur();
  };
  await typeIn(0, [5200, 7.1, 40, 60]);
  await typeIn(1, [4800, 6.8, 30, 50]);
  await typeIn(2, [5100, 4.2, 20, 25]);
  // The fourth is pasted from the insights screen.
  await cards.nth(3).getByTestId("trial-add-numbers").click();
  await cards.nth(3).getByRole("button", { name: "Paste from Instagram" }).click();
  await cards.nth(3).getByLabel("Paste from Instagram insights").fill("Views\n490\nAverage watch time\n4 sec\nShares 2\nSaves\n3");
  await expect(cards.nth(3).getByLabel("Views")).toHaveValue("490");

  const verdicts = view.getByTestId("trial-verdicts");
  await expect(verdicts).toContainText("Question won on hook: 7.0 s average watch time against 4.2 s for Bold claim");
  // 40 s had only 5,290 views in all, but Bold claim · 40 s had 490: still enough per option; the length is a near tie.
  await expect(verdicts).toContainText(/length/);

  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  await view.getByTestId("trial-export").click();
  await expect.poll(() => downloads.length, { timeout: 240_000 }).toBe(5);
  const names = downloads.map((download) => download.suggestedFilename());
  expect(names.filter((name) => name.endsWith(".mp4"))).toHaveLength(4);
  expect(names).toContain("2-hooks-2-lengths-01-question-20-s.mp4");
  const csv = readFileSync((await downloads.find((download) => download.suggestedFilename() === "trial-set.csv")!.path())!, "utf8");
  expect(csv.split("\r\n")[0]).toBe("file,version,name,Hook,Length,what differs");
  expect(csv.split("\r\n")[1]).toMatch(/^2-hooks-2-lengths-01-question-20-s\.mp4,v\d+,Question · 20 s,Question,20 s,Hook: Question; Length: 20 s$/);
});

test("small numbers carry a warning and are not saved to the style", async ({ page }) => {
  test.setTimeout(180_000);
  await openEditor(page);
  await page.evaluate(() => window.dispatchEvent(new Event("cobble:trial-reels")));
  const view = page.getByTestId("trial-reels-view");
  await view.getByLabel("Hook options").fill("Question, Bold claim");
  await view.getByRole("button", { name: "Make the versions" }).click();
  const cards = view.getByTestId("trial-card");
  for (const [index, numbers] of [[0, [240, 6, 2, 1]], [1, [310, 4, 1, 1]]] as const) {
    const card = cards.nth(index);
    await card.getByTestId("trial-add-numbers").click();
    await card.getByLabel("Views").fill(String(numbers[0]));
    await card.getByLabel("Average watch (s)").fill(String(numbers[1]));
    await card.getByLabel("Shares").fill(String(numbers[2]));
    await card.getByLabel("Saves").fill(String(numbers[3]));
    await card.getByLabel("Saves").blur();
  }
  await expect(view.getByTestId("trial-warning")).toContainText("Too few views to trust: Question has 240, Bold claim has 310");
  await expect(view.getByRole("button", { name: "Save winners to my style" })).toBeDisabled();
  await expect(view.getByTestId("trial-next")).toHaveAttribute("title", /Run hook again/);
});

test("the inspiration board reads a saved reel into a card that can be corrected, and keeps a link without opening it", async ({ page }) => {
  test.setTimeout(240_000);
  await openEditor(page);
  const outside: string[] = [];
  page.on("request", (request) => { if (request.url().includes("instagram.com")) outside.push(request.url()); });
  await page.evaluate(() => window.dispatchEvent(new Event("cobble:inspiration")));
  const view = page.getByTestId("inspiration-view");
  await view.getByTestId("inspiration-file").setInputFiles(FIXTURE_PATH);
  const card = view.getByTestId("inspiration-card").first();
  await expect(card.getByLabel("Cuts a minute")).toBeVisible({ timeout: 180_000 });
  await expect(card.getByLabel("Length (s)")).not.toHaveValue("");
  await card.getByLabel("Hook").selectOption("story");
  await expect(card).toContainText("Changed by hand: hook");

  await view.getByLabel("Link").fill("https://www.instagram.com/reel/abc/");
  await view.getByLabel("Note").fill("great pacing");
  await view.getByRole("button", { name: "Keep link" }).click();
  await expect(view.getByTestId("inspiration-card")).toHaveCount(2);
  await expect(view.getByTestId("inspiration-card").nth(1)).toContainText("Kept as a link only. great pacing");
  await expect(view.getByTestId("inspiration-next")).toContainText("What to test next:");
  expect(outside).toEqual([]);

  await card.getByRole("button", { name: "Make a version with this hook" }).click();
  await expect(view.getByRole("status")).toContainText("Made a version that opens like");
});
