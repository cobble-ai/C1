import { existsSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { freePort } from "./cobble-bridge";

/**
 * Prompt 20, part 8: where the time goes when a reel is studied, measured in the browser on this computer. Not part
 * of the usual run: P20_SPEED_VIDEO=<a 30 s video> turns it on; P20_SPEED_OUT=<file> saves the numbers as JSON.
 * Studies the same video twice in one page: the first includes loading the speech model, the second doesn't.
 */
const VIDEO = process.env.P20_SPEED_VIDEO ?? "";

test("study speed: a 30 s reel, model cold then warm", async ({ page }) => {
  test.skip(!VIDEO || !existsSync(VIDEO), "set P20_SPEED_VIDEO to a video file");
  test.setTimeout(1_200_000);
  const lines: string[] = [];
  page.on("console", (message) => { if (message.text().startsWith("[study-timing]")) lines.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${await freePort()}`);
  await page.getByTestId("home-plan-video").click({ timeout: 60_000 });
  await page.getByTestId("script-start-inspiration").click();
  const pane = page.getByTestId("ig-pane");
  for (const round of [1, 2]) {
    const started = Date.now();
    await pane.getByTestId("ig-file").setInputFiles(VIDEO);
    await expect(pane.getByTestId("ig-studied")).toHaveCount(round, { timeout: 900_000 });
    await expect.poll(() => lines.filter((line) => line.includes("total")).length, { timeout: 900_000 }).toBe(round);
    lines.push(`[study-timing] round ${round} wall ${Date.now() - started} ms`);
    // Proof the transcriber really ran: the words it heard.
    const said = await page.evaluate(() => {
      const items = (window as unknown as { __openreelE2E: { inspiration: { getState: () => { items: Array<{ transcript?: string }> } } } }).__openreelE2E.inspiration.getState().items;
      return items[items.length - 1]?.transcript ?? "";
    });
    lines.push(`[study-timing] round ${round} transcript ${said.split(/\s+/).filter(Boolean).length} words: ${said.slice(0, 160)}`);
    expect(said.length).toBeGreaterThan(20);
  }
  console.log(lines.join("\n"));
  if (process.env.P20_SPEED_OUT) writeFileSync(process.env.P20_SPEED_OUT, JSON.stringify(lines, null, 2));
});
