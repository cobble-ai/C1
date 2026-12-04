import { expect, test } from "@playwright/test";
import { startPhoneLink } from "../../../packages/phone-link/src/server";
import { GPU_ARGS } from "./env";
import { openEditor } from "./helpers";
import { allowPhoneLink, freePort, openPhoneLink } from "./audit-lib";

test.use({
  launchOptions: {
    args: [...GPU_ARGS, "--disable-features=WebRtcHideLocalIpsWithMdns"],
  },
});

/** A real WAV file of `bytes` bytes (16-bit mono silence), so the editor can import it. */
function silentWav(bytes: number): Buffer {
  const out = Buffer.alloc(bytes);
  const data = bytes - 44;
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(bytes - 8, 4);
  out.write("WAVEfmt ", 8, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(48_000, 24);
  out.writeUInt32LE(96_000, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(data, 40);
  return out;
}

/** Two browser contexts: this computer and a phone on the same machine. */
test("a phone sends a file to the editor over the local link", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  // A free port, never the real 47322 (AUDIT.md G3). The link is turned on, as its flag does.
  const link = await startPhoneLink({ port: await freePort(), advertiseHost: "127.0.0.1", editorOrigins: [new URL(baseURL!).origin] });
  const phone = await browser.newContext();
  try {
    await allowPhoneLink(page);
    await openEditor(page, undefined, `/?phonePort=${link.port}&bridgePort=${await freePort()}`);
    await openPhoneLink(page);
    await expect(page.getByTestId("phone-link-url")).toHaveText(link.url, { timeout: 20_000 });
    const phonePage = await phone.newPage();
    await phonePage.goto(link.url);
    const bytes = 2 * 1024 * 1024;
    const started = Date.now();
    await phonePage.locator("#files").setInputFiles({
      name: "roll.wav",
      mimeType: "audio/wav",
      buffer: silentWav(bytes),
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
    // Nothing is in the project until the person adds it.
    const media = () => page.evaluate(() => (window as any).__openreelE2E.project.getState().project.mediaLibrary.items.map((item: any) => item.name) as string[]);
    expect(await media()).not.toContain("roll.wav");
    await page.getByTestId("phone-link-waiting").getByRole("button", { name: "Add to project" }).click();
    await expect.poll(media, { timeout: 20_000 }).toContain("roll.wav");
  } finally {
    await phone.close();
    await link.close();
  }
});
