import { expect, test } from "@playwright/test";
import { startPhoneLink } from "../../../packages/phone-link/src/server";
import { GPU_ARGS } from "./env";
import { openEditor } from "./helpers";

test.use({
  launchOptions: {
    args: [...GPU_ARGS, "--disable-features=WebRtcHideLocalIpsWithMdns"],
  },
});

/** Two browser contexts: this computer and a phone on the same machine. */
test("a phone sends a file to the editor over the local link", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const link = await startPhoneLink({ port: 47322, advertiseHost: "127.0.0.1" });
  const phone = await browser.newContext();
  try {
    await openEditor(page);
    await expect(page.getByTestId("phone-link-url")).toHaveText(link.url, { timeout: 20_000 });
    const phonePage = await phone.newPage();
    await phonePage.goto(link.url);
    const bytes = 2 * 1024 * 1024;
    const started = Date.now();
    await phonePage.locator("#files").setInputFiles({
      name: "roll.wav",
      mimeType: "audio/wav",
      buffer: Buffer.alloc(bytes, 1),
    });
    await expect.poll(
      () => page.getByTestId("phone-link-received").getAttribute("data-bytes"),
      { timeout: 60_000 },
    ).toBe(String(bytes));
    const seconds = (Date.now() - started) / 1000;
    const megabytesPerSecond = bytes / seconds / (1024 * 1024);
    console.log(`[phone-link] ${megabytesPerSecond.toFixed(1)} MB/s on this computer, ${seconds.toFixed(2)}s for ${(bytes / (1024 * 1024)).toFixed(0)} MB`);
    expect(megabytesPerSecond).toBeGreaterThan(0);
    await expect(page.getByTestId("phone-link-received")).toHaveAttribute("data-name", "roll.wav");
  } finally {
    await phone.close();
    await link.close();
  }
});
