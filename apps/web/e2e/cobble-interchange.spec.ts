import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Download, type Page } from "@playwright/test";
import { openEditor } from "./helpers";
import { expectPaired, freePort, startCompanion, type Companion, type Mcp } from "./cobble-bridge";

/** Timelines in and out through the agent's tools, against the real editor and companion. */

async function start(page: Page): Promise<{ companion: Companion; mcp: Mcp }> {
  const port = await freePort();
  await openEditor(page, undefined, `/?bridgePort=${port}`);
  const companion = await startCompanion(page, port);
  await expectPaired(page);
  return { companion, mcp: companion.mcp("one") };
}

async function exported(page: Page, mcp: Mcp, format: string): Promise<{ reply: string; files: Map<string, string> }> {
  const files = new Map<string, string>();
  const seen: Promise<void>[] = [];
  const onDownload = (download: Download) => {
    seen.push(download.path().then((path) => void files.set(download.suggestedFilename(), readFileSync(path!, "utf8"))));
  };
  page.on("download", onDownload);
  const reply = await mcp.call("export_timeline", { format });
  await expect.poll(() => seen.length).toBeGreaterThan(0);
  await Promise.all(seen);
  page.off("download", onDownload);
  return { reply, files };
}

const clipCount = (page: Page) =>
  page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    return (useProjectStore.getState().project.timeline.tracks as Array<{ clips: unknown[] }>).reduce((n, track) => n + track.clips.length, 0);
  });

test("export FCPXML, OTIO and Premiere XML, and bring one back in with one undo", async ({ page }) => {
  test.setTimeout(240_000);
  const { companion, mcp } = await start(page);
  try {
    const before = await clipCount(page);
    const fcp = await exported(page, mcp, "fcpxml");
    expect(fcp.reply).toMatch(/^Done\. Saved .*\.fcpxml as downloads, in FCPXML/);
    const [name, text] = [...fcp.files.entries()].find(([file]) => file.endsWith(".fcpxml"))!;
    expect(text).toMatch(/<fcpxml version="1\.\d+"/);

    const otio = await exported(page, mcp, "otio");
    expect([...otio.files.values()][0]).toMatch(/"OTIO_SCHEMA": "Timeline\.1"/);
    const xml = await exported(page, mcp, "xmeml");
    expect([...xml.files.keys()].some((file) => file.endsWith(".xml"))).toBe(true);

    // Without apply nothing changes; the window opens for the person.
    const looked = await mcp.call("import_timeline", { filename: name, text });
    expect(looked).toMatch(/Nothing changed yet\. The import window is open/);
    expect(looked).toMatch(/Found: .*\(by (id|name)\)/);
    await expect(page.getByRole("dialog", { name: "Import timeline" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    const done = await mcp.call("import_timeline", { filename: name, text, apply: true });
    expect(done).toMatch(/^Done\. Imported, replacing the timeline; one undo puts it back\./);
    expect(await clipCount(page)).toBe(before);
  } finally {
    await companion.close();
  }
});

test("footage renamed since is found by its length; footage that is not here is listed and asked for", async ({ page }) => {
  test.setTimeout(240_000);
  const { companion, mcp } = await start(page);
  try {
    const otio = await exported(page, mcp, "otio");
    const [name, text] = [...otio.files.entries()][0];
    // Give every file another name, and drop any id that would link it directly.
    const renamed = text.replace(/"target_url": "[^"]*\/([^"/]+)"/g, '"target_url": "file:///elsewhere/renamed-$1"').replace(/"name": "([^"]+\.(mp4|mov|webm|wav))"/g, '"name": "renamed-$1"').replace(/"mediaItemId": "[^"]*",?/g, "");
    const reply = await mcp.call("import_timeline", { filename: name, text: renamed });
    expect(reply).toMatch(/\(by duration\)/);
    await page.getByRole("button", { name: "Cancel" }).click();

    // A real OpenTimelineIO sample (Apache-2.0, see __fixtures__/samples/SOURCES.md): its footage is not in this project.
    const sample = readFileSync(fileURLToPath(new URL("../../../packages/core/src/interchange/__fixtures__/samples/otio-simple_cut.otio", import.meta.url)), "utf8");
    const missing = await mcp.call("import_timeline", { filename: "simple_cut.otio", text: sample, apply: true });
    expect(missing).toMatch(/Missing: /);
    expect(missing).toMatch(/Nothing changed yet/);
    const dialog = page.getByRole("dialog", { name: "Import timeline" });
    await expect(dialog.getByTestId("import-unmatched")).toContainText(/files? (is|are) missing/);
    await expect(dialog.getByText("Find…").first()).toBeVisible();
  } finally {
    await companion.close();
  }
});
