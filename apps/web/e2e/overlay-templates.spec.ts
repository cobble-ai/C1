import { expect, test, type Page } from "@playwright/test";
import { openBridged, type Mcp } from "./audit-lib";

/**
 * Motion overlays end to end, in real Chrome: each of the six templates and
 * one custom overlay is placed by the agent tools, then
 *  - the preview (read_frames) and the exported MP4 (read_export_frames,
 *    decoded from the file) show it inside its range and not outside it;
 *  - it survives a save (the project file) and a page reload;
 *  - a broken overlay shows its error and the export still finishes with the
 *    others drawn.
 * "Shows" means many pixels differ from the same frame without overlays.
 */

const TEMPLATES: Array<{ template: string; params: Record<string, unknown> }> = [
  { template: "title-card", params: { text: "Title here", y: 0.5 } },
  { template: "lower-third", params: { name: "Ada Lovelace", role: "Editor" } },
  { template: "counting-number", params: { to: 42, label: "clips", duration: 0.3, y: 0.5 } },
  { template: "key-phrase", params: { text: "Key phrase", y: 0.5 } },
  { template: "building-list", params: { items: ["One", "Two", "Three"], every: 0.05, y: 0.4 } },
  { template: "call-out", params: { label: "Here", x: 0.5, y: 0.5, radius: 0.15 } },
];

const CUSTOM = `function (t, params, size) {
  var r = size.height * 0.2;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size.width + '" height="' + size.height + '"><circle cx="' + size.width / 2 + '" cy="' + size.height / 2 + '" r="' + r + '" fill="' + params.color + '"/></svg>';
}`;

/** Pixels that differ by more than 48 in any channel between two JPEG frames, at 320 wide. */
function changed(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(async ({ a, b }) => {
    const pixels = async (data: string) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = Math.round((bitmap.height / bitmap.width) * 320);
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const [x, y] = [await pixels(a), await pixels(b)];
    let count = 0;
    for (let i = 0; i < Math.min(x.length, y.length); i += 4) {
      if (Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])) > 48) count += 1;
    }
    return count;
  }, { a, b });
}

async function frames(mcp: Mcp, tool: "read_frames" | "read_export_frames", times: number[]): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < times.length; i += 8) {
    const reply = await mcp.call(tool, { times: times.slice(i, i + 8) }, 120_000);
    expect(reply.images.length, reply.text).toBe(times.slice(i, i + 8).length);
    out.push(...reply.images);
  }
  return out;
}

async function exportNow(mcp: Mcp): Promise<string> {
  const reply = await mcp.call("export_versions", {}, 600_000);
  expect(reply.text, reply.text).toMatch(/^Done/);
  return reply.text;
}

interface Slot {
  name: string;
  start: number;
  duration: number;
  inside: number;
  outside: number;
}

/** One window per overlay, with a gap after each where nothing should show. */
function slots(length: number): Slot[] {
  const names = [...TEMPLATES.map((entry) => entry.template), "custom"];
  const width = Math.min(1.2, (length - 0.2) / names.length);
  return names.map((name, index) => {
    const start = 0.1 + index * width;
    const duration = width * 0.7;
    return { name, start, duration, inside: start + duration * 0.75, outside: start + duration + width * 0.15 };
  });
}

test.describe("motion overlays", () => {
  test.setTimeout(600_000);

  test("every template and a custom overlay show in the preview and the exported file, only in their range, and survive save and reload", async ({ page: first, browser }) => {
    let page = first;
    let bridge = await openBridged(page);
    const length = await page.evaluate(() => (window as unknown as { __openreelE2E: { project: { getState(): { project: { timeline: { duration: number } } } } } }).__openreelE2E.project.getState().project.timeline.duration);
    const plan = slots(length);
    console.log(`[overlays] timeline ${length}s; windows ${plan.map((slot) => `${slot.name} ${slot.start.toFixed(2)}+${slot.duration.toFixed(2)}`).join(", ")}`);
    const times = plan.flatMap((slot) => [slot.inside, slot.outside]);
    let saved = "";
    try {
      const cleanPreview = await frames(bridge.mcp, "read_frames", times);
      await exportNow(bridge.mcp);
      const cleanExport = await frames(bridge.mcp, "read_export_frames", times);

      for (const [index, entry] of TEMPLATES.entries()) {
        const reply = await bridge.mcp.call("place_overlay_template", { ...entry, start: plan[index].start, duration: plan[index].duration });
        expect(reply.text, reply.text).toMatch(/^Done/);
      }
      const custom = await bridge.mcp.call("create_code_overlay", { code: CUSTOM, params: { color: "#ffffff" }, start: plan[6].start, duration: plan[6].duration });
      expect(custom.text, custom.text).toMatch(/^Done/);
      const listed = await bridge.mcp.call("list_code_overlays");
      expect(listed.text.split("\n")).toHaveLength(7);
      expect(listed.text).not.toContain("FAILED");

      const preview = await frames(bridge.mcp, "read_frames", times);
      const exportReply = await exportNow(bridge.mcp);
      expect(exportReply).not.toContain("failed");
      const exported = await frames(bridge.mcp, "read_export_frames", times);

      const rows: string[] = [];
      for (const [index, slot] of plan.entries()) {
        const at = (list: string[], clean: string[], k: number) => changed(page, list[2 * index + k], clean[2 * index + k]);
        const row = {
          previewIn: await at(preview, cleanPreview, 0),
          previewOut: await at(preview, cleanPreview, 1),
          exportIn: await at(exported, cleanExport, 0),
          exportOut: await at(exported, cleanExport, 1),
        };
        rows.push(`${slot.name}: preview ${row.previewIn} in / ${row.previewOut} out; export ${row.exportIn} in / ${row.exportOut} out`);
        expect.soft(row.previewIn, `${slot.name} shows in the preview at ${slot.inside.toFixed(2)}s`).toBeGreaterThan(150);
        expect.soft(row.exportIn, `${slot.name} shows in the exported file at ${slot.inside.toFixed(2)}s`).toBeGreaterThan(150);
        expect.soft(row.previewOut, `${slot.name} is gone from the preview at ${slot.outside.toFixed(2)}s`).toBeLessThan(40);
        expect.soft(row.exportOut, `${slot.name} is gone from the exported file at ${slot.outside.toFixed(2)}s`).toBeLessThan(40);
      }
      console.log(`[overlays] changed pixels (of ${320 * 180}):\n  ${rows.join("\n  ")}`);

      // Save: the project file, as the serializer writes it.
      saved = await page.evaluate(() => {
        const e = (window as unknown as { __openreelE2E: { project: { getState(): { project: unknown } }; ProjectSerializer: new (storage: unknown) => { exportToJson(project: unknown): string } } }).__openreelE2E;
        return new e.ProjectSerializer({}).exportToJson(e.project.getState().project);
      });
      expect(JSON.parse(saved).project.codeOverlays).toHaveLength(7);
    } finally {
      await bridge.close();
    }

    // Reload: a fresh browser context and page, the same footage, the saved file opened.
    const context = await browser.newContext({ baseURL: new URL(first.url()).origin });
    page = await context.newPage();
    bridge = await openBridged(page);
    try {
      await page.evaluate((text) => {
        const e = (window as unknown as { __openreelE2E: { project: { getState(): any }; ProjectSerializer: new (storage: unknown) => { importFromJson(json: string): any } } }).__openreelE2E;
        const live = e.project.getState().project.mediaLibrary.items[0];
        const imported = new e.ProjectSerializer({}).importFromJson(text);
        const items = imported.mediaLibrary.items.map((item: { id: string }) => ({ ...live, id: item.id }));
        e.project.getState().loadProject({ ...imported, mediaLibrary: { ...imported.mediaLibrary, items } });
      }, saved);
      const listed = await bridge.mcp.call("list_code_overlays");
      console.log(`[overlays] after reload: ${listed.text.replace(/\n/g, " | ").slice(0, 400)}`);
      expect(listed.text.split("\n")).toHaveLength(7);
      await expect(page.locator('[data-testid="code-overlay-timeline-item"]')).toHaveCount(7);
      const preview = await frames(bridge.mcp, "read_frames", [plan[0].inside, plan[6].inside]);
      await bridge.mcp.call("remove_code_overlay", { id: /^(\S+)/.exec(listed.text)![1] });
      const fewer = await frames(bridge.mcp, "read_frames", [plan[0].inside]);
      const removed = await changed(page, preview[0], fewer[0]);
      console.log(`[overlays] after reload, removing the title card changed ${removed} pixels`);
      expect(removed, "the reloaded title card was in the picture").toBeGreaterThan(150);
    } finally {
      await bridge.close();
      await context.close();
    }
  });

  test("a broken overlay shows its error, draws nothing, and the export still finishes with the others", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      const good = await bridge.mcp.call("place_overlay_template", { template: "title-card", params: { text: "Still here", y: 0.5 }, start: 0, duration: 2 });
      expect(good.text).toMatch(/^Done/);
      // A broken overlay as a saved project could hold it: it fails on every frame.
      await page.evaluate(async () => {
        const store = (window as unknown as { __openreelE2E: { project: { getState(): { executeAction(action: unknown): Promise<unknown>; project: { codeOverlays?: unknown[] } } } } }).__openreelE2E.project;
        await store.getState().executeAction({
          type: "codeOverlay/setAll",
          id: "broken-overlay",
          timestamp: Date.now(),
          params: { overlays: [...(store.getState().project.codeOverlays ?? []), { id: "broken", start: 0, duration: 2, code: "function () { throw new Error('boom from the overlay'); }", params: {} }] },
        });
      });
      const exportReply = await exportNow(bridge.mcp);
      console.log(`[broken] export: ${exportReply}`);
      expect(exportReply).toContain("boom from the overlay");
      const listed = await bridge.mcp.call("list_code_overlays");
      const why = await bridge.mcp.call("read_overlay_error", { id: "broken" });
      console.log(`[broken] list: ${listed.text} | error: ${why.text}`);
      expect(listed.text).toMatch(/broken .*FAILED: boom from the overlay/);
      expect(why.text).toContain("boom from the overlay");
      await expect(page.locator('[data-timeline-item-id="broken"]')).toHaveAttribute("aria-label", /failed/);
      // The title card is in the exported file; the broken overlay did not stop it.
      const withBoth = await frames(bridge.mcp, "read_export_frames", [1]);
      await bridge.mcp.call("remove_code_overlay", { id: /^(\S+)/.exec(listed.text)![1] });
      await exportNow(bridge.mcp);
      const withoutTitle = await frames(bridge.mcp, "read_export_frames", [1]);
      const titlePixels = await changed(page, withBoth[0], withoutTitle[0]);
      console.log(`[broken] title card pixels in the export next to the broken overlay: ${titlePixels}`);
      expect(titlePixels).toBeGreaterThan(150);
    } finally {
      await bridge.close();
    }
  });
});
