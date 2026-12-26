import { test } from "@playwright/test";
import { connect } from "./buddy-kit";
import { CARL, IDEA, STUDIED, VIDEOS, seedHome } from "./p30-kit";
const OUT = process.env.P30_SHOTS ?? "";
/** Pictures of Home beside the mockups, when P30_SHOTS says where to put them. */
test("the two mockups", async ({ page }) => {
  test.skip(!OUT, "P30_SHOTS says where the pictures go");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/ig/thumb*", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="168" height="224"><rect width="168" height="224" fill="#2D3440"/><rect width="168" height="101" fill="#6E8FB3"/></svg>' }));
  const port = await seedHome(page, { memory: [CARL], ideas: [IDEA], studied: [STUDIED], videos: VIDEOS });
  const { companion } = await connect(page, port, [], []);
  await page.waitForTimeout(2500);
  await page.mouse.move(2, 890);
  await page.screenshot({ path: `${OUT}/G1-app.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: `${OUT}/G1-app-1280.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId("row-ask").first().click();
  await page.mouse.move(2, 890);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/G2-app.png` });
  await companion.close();
});
