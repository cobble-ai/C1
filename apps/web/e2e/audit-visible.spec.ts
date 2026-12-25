import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Download, type Page } from "@playwright/test";
import { addEditingTracks, diffSnaps, openEditor, press, readState, seek, snapStable, showExtras } from "./helpers";
import { firstClip, freePort, blockReservedPorts, openBridged, Mcp } from "./audit-lib";
import { expectPaired, readBridgeToken } from "./cobble-bridge";

// These controls are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

/**
 * Audit: each test checks what the person sees or gets, or what the tool told
 * the agent, against what really happened. A failing test is a finding. The
 * assertions describe the behaviour the product claims, so they should pass
 * once the bug is fixed. See docs/AUDIT.md.
 */

const PROGRAM = 'canvas[aria-label^="Program frame"]';

/** Redraw the paused preview at `time` and keep its pixels under `key`. */
async function pictureAt(page: Page, time: number, key: string): Promise<void> {
  await seek(page, time + 0.5);
  await seek(page, time);
  await snapStable(page, key);
}

interface Hook {
  __openreelE2E: { project: { getState(): Record<string, any> }; ui: { getState(): Record<string, any> } };
}

const subtitles = (page: Page) =>
  page.evaluate(() => (window as unknown as Hook).__openreelE2E.project.getState().project.timeline.subtitles ?? []);

/** The id of the project's own text track, which sits above the video. */
async function titlesTrack(mcp: Mcp): Promise<string> {
  const found = /Track (\S+) “[^”]*” \(text/.exec((await mcp.call("read_timeline")).text);
  if (!found) throw new Error("the project has no text track");
  return found[1];
}

/** Give the imported clip a source transcript, as the Footage panel would after Transcribe. */
async function loadTranscript(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const path = "/src/stores/source-transcript-store.ts";
    const module = await import(/* @vite-ignore */ path);
    const media = (window as unknown as Hook).__openreelE2E.project.getState().project.mediaLibrary.items[0];
    const words = ["The", "camera", "has", "a", "bright", "screen."].map((text, index) => ({
      text,
      start: 0.2 + index * 0.4,
      end: 0.5 + index * 0.4,
    }));
    module.getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "audit", transcript: { words } } } });
  });
}

/** The merged UI keeps the versions bar in the Versions panel of the left rail. */
async function versionsBar(page: Page) {
  const bar = page.getByTestId("versions-bar");
  if (!(await bar.isVisible())) await page.getByRole("navigation", { name: "Editor tools" }).getByRole("button", { name: "Versions", exact: true }).click();
  await bar.waitFor();
  return bar;
}

test.describe("the five riskiest gaps", () => {
  test.setTimeout(180_000);

  test("R1 export versions: the files the reply names reach the person as playable video", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      const downloads: Download[] = [];
      page.on("download", (download) => downloads.push(download));
      await bridge.mcp.call("create_version", { name: "Question hook" });
      const reply = await bridge.mcp.call("export_versions", { versionIds: ["v1", "v2"] });
      await page.waitForTimeout(5_000);
      const fromTool = downloads.map((download) => download.suggestedFilename());
      console.log(`[R1] tool reply: ${reply.text}`);
      console.log(`[R1] files delivered by the tool: ${JSON.stringify(fromTool)}`);

      downloads.length = 0;
      const bar = await versionsBar(page);
      await bar.getByRole("button", { name: "More for versions" }).click();
      await bar.getByRole("button", { name: "Export these" }).click();
      await page.waitForTimeout(3_000);
      const fromButton: Array<{ name: string; head: string; isMp4: boolean }> = [];
      for (const download of downloads) {
        const bytes = readFileSync(await download.path());
        fromButton.push({
          name: download.suggestedFilename(),
          head: bytes.subarray(0, 60).toString("utf8"),
          isMp4: bytes.subarray(4, 8).toString("ascii") === "ftyp",
        });
      }
      console.log(`[R1] files delivered by the "Export these" button: ${JSON.stringify(fromButton)}`);

      expect.soft(reply.text.startsWith("Done") ? fromTool.length : 1, "the reply says Done and names files, so files must arrive").toBeGreaterThan(0);
      const videos = fromButton.filter((file) => file.name.endsWith(".mp4"));
      expect.soft(videos.length, "the button offers .mp4 files").toBeGreaterThan(0);
      expect.soft(videos.filter((file) => !file.isMp4).map((file) => file.name), "every .mp4 the button saves must be an MP4").toEqual([]);
    } finally {
      await bridge.close();
    }
  });

  test("R2 code overlay: after Done, the overlay is in the picture", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await addEditingTracks(page); // a new project has only Main; this title goes on the Titles track
      await pictureAt(page, 1, "clean");
      await pictureAt(page, 1, "clean-again");
      expect((await diffSnaps(page, "clean", "clean-again")).changed, "control: the paused picture is stable").toBe(0);

      const reply = await bridge.mcp.call("create_code_overlay", { example: "title-card", start: 0, duration: 5 });
      console.log(`[R2] reply: ${reply.text}`);
      expect(reply.text).toMatch(/^Done\. Placed/);
      const id = /Placed (\S+)/.exec(reply.text)![1];
      await pictureAt(page, 1, "overlay");
      const overlayPixels = (await diffSnaps(page, "clean", "overlay")).changed;
      const onTimeline = await page.locator(`[data-timeline-item-id="${id}"]`).count();
      const listed = (await bridge.mcp.call("read_timeline")).text.includes(id);

      const text = await bridge.mcp.call("edit_add_overlay", { kind: "text", trackId: await titlesTrack(bridge.mcp), startTime: 0, duration: 5, text: "CONTROL TITLE" });
      expect(text.text).toMatch(/^Done/);
      await pictureAt(page, 1, "text");
      expect((await diffSnaps(page, "clean", "text")).changed, "control: an ordinary text overlay does change the picture").toBeGreaterThan(0);

      console.log(`[R2] pixels changed by the code overlay: ${overlayPixels}; timeline items: ${onTimeline}; listed by read_timeline: ${listed}`);
      expect.soft(overlayPixels, "pixels changed in the preview").toBeGreaterThan(0);
      expect.soft(onTimeline, "DEMO.md: move or delete it on the timeline").toBeGreaterThan(0);
      expect.soft(listed, "the agent can read it back").toBe(true);
    } finally {
      await bridge.close();
    }
  });

  test("R3 versions: text added in version B is gone from the picture on version A", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await addEditingTracks(page); // a new project has only Main; this title goes on the Titles track
      await pictureAt(page, 1, "a-before");
      expect((await bridge.mcp.call("create_version", { name: "Titled" })).text).toMatch(/^Done/);
      const added = await bridge.mcp.call("edit_add_overlay", { kind: "text", trackId: await titlesTrack(bridge.mcp), startTime: 0, duration: 5, text: "ONLY IN VERSION B" });
      expect(added.text).toMatch(/^Done/);
      await pictureAt(page, 1, "b");
      expect((await diffSnaps(page, "a-before", "b")).changed, "control: B shows the text").toBeGreaterThan(0);

      const switched = await bridge.mcp.call("switch_version", { versionId: "v1" });
      console.log(`[R3] reply: ${switched.text}`);
      await pictureAt(page, 1, "a-after");
      const leftOver = (await diffSnaps(page, "a-before", "a-after")).changed;
      const timeline = (await bridge.mcp.call("read_timeline")).text;
      console.log(`[R3] pixels differing from A before the fork: ${leftOver}; read_timeline on v1 mentions B's text: ${timeline.includes("ONLY IN VERSION B")}`);
      expect.soft(leftOver, "version A looks as it did").toBe(0);
      expect.soft(timeline, "version A's timeline").not.toContain("ONLY IN VERSION B");
    } finally {
      await bridge.close();
    }
  });

  test("R4 one request is one undo, with the pause a real model leaves between tools", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      const clip = firstClip((await bridge.mcp.call("read_timeline")).text);
      expect((await bridge.mcp.call("edit_volume", { clipId: clip.id, volume: 0.2 })).text).toMatch(/^Done/);
      await page.waitForTimeout(2_000);
      expect((await bridge.mcp.call("edit_speed", { clipId: clip.id, speed: 1.25 })).text).toMatch(/^Done/);
      await page.waitForTimeout(2_000);
      await press(page, "Meta+z");
      const after = (await bridge.mcp.call("read_timeline")).text;
      console.log(`[R4] after one Cmd+Z: ${/Clip .*/.exec(after)?.[0]}`);
      expect.soft(after, "speed is back").toMatch(/speed 1\./);
      expect.soft(after, "volume is back too: both edits were one request").toMatch(/volume 1,/);
    } finally {
      await bridge.close();
    }
  });

  test("R5 opening line: after Done, something the viewer can see or hear has changed", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await bridge.mcp.call("create_version", { name: "Question hook" });
      const before = await readState(page);
      const cuesBefore = await subtitles(page);
      await pictureAt(page, 0.5, "before-opening");
      const reply = await bridge.mcp.call("edit_opening", { opening: "What if the screen was the product?" });
      console.log(`[R5] reply: ${reply.text}`);
      await pictureAt(page, 0.5, "after-opening");
      const after = await readState(page);
      const pixels = (await diffSnaps(page, "before-opening", "after-opening")).changed;
      const changed =
        pixels > 0 ||
        JSON.stringify(after.tracks) !== JSON.stringify(before.tracks) ||
        JSON.stringify(await subtitles(page)) !== JSON.stringify(cuesBefore);
      console.log(`[R5] pixels changed: ${pixels}; timeline or captions changed: ${changed}`);
      expect(reply.text.startsWith("Done") ? changed : true, "Done was said, so the cut must differ").toBe(true);
    } finally {
      await bridge.close();
    }
  });
});

test.describe("further visible-result checks", () => {
  test.setTimeout(180_000);

  test("F1 a companion that quits mid-request leaves the person's own undo intact", async ({ page }) => {
    await blockReservedPorts(page.context());
    const port = await freePort();
    await openEditor(page, undefined, `/?bridgePort=${port}`);
    const chip = page.getByTestId("agent-bridge-chip");
    const token = await readBridgeToken(page);
    // The shipped entry point, run the way an agent runs it: closing stdin is the agent quitting.
    const root = fileURLToPath(new URL("../../../packages/agent-bridge/", import.meta.url));
    const companion = spawn(process.execPath, [`${root}node_modules/tsx/dist/cli.mjs`, "src/main.ts", "--port", String(port)], {
      cwd: root,
      // The documented way since the M5 fix: token and editor origin in the environment.
      env: { ...process.env, COBBLE_BRIDGE_TOKEN: token, COBBLE_EDITOR_ORIGIN: new URL(page.url()).origin },
      stdio: ["pipe", "ignore", "pipe"],
    });
    try {
      await expectPaired(page);
      const mcp = new Mcp(`http://127.0.0.1:${port}/mcp`, token);
      const clip = firstClip((await mcp.call("read_timeline")).text);
      expect((await mcp.call("edit_volume", { clipId: clip.id, volume: 0.2 })).text).toMatch(/^Done/);
      const gone = once(companion, "exit");
      companion.stdin!.end();
      await gone;
      await expect(chip).not.toHaveAttribute("data-bridge", "paired", { timeout: 10_000 });
      await page.waitForTimeout(2_000);
      const addMarker = (label: string) =>
        page.evaluate((name) => (window as unknown as Hook).__openreelE2E.project.getState().addMarker(1, name), label);
      await addMarker("mine one");
      await page.waitForTimeout(600);
      await addMarker("mine two");
      await page.waitForTimeout(600);
      await press(page, "Meta+z");
      const left = await page.evaluate(() => {
        const project = (window as unknown as Hook).__openreelE2E.project.getState().project;
        return {
          markers: (project.timeline.markers ?? []).map((marker: { label: string }) => marker.label),
          volume: project.timeline.tracks.flatMap((track: { clips: Array<{ volume: number }> }) => track.clips)[0]?.volume,
        };
      });
      console.log(`[F1] after one Cmd+Z: ${JSON.stringify(left)}`);
      expect.soft(left.markers, "one undo removes only the last thing the person did").toEqual(["mine one"]);
      expect.soft(left.volume, "the agent's earlier edit is not swept away with it").toBe(0.2);
    } finally {
      if (companion.exitCode === null) companion.kill("SIGTERM");
    }
  });

  test("F2 versions bar: clicking a version puts that cut on the timeline", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      const clip = firstClip((await bridge.mcp.call("read_timeline")).text);
      await bridge.mcp.call("create_version", { name: "Shorter" });
      expect((await bridge.mcp.call("edit_trim", { clipId: clip.id, outPoint: clip.duration / 2 })).text).toMatch(/^Done/);
      await (await versionsBar(page)).getByRole("button", { name: /^Main/ }).click();
      await page.waitForTimeout(1_000);
      const shown = (await readState(page)).tracks.flatMap((track) => track.clips)[0];
      console.log(`[F2] clip duration on screen after clicking Main: ${shown.duration}s (Main is ${clip.duration}s)`);
      expect(shown.duration).toBeCloseTo(clip.duration, 1);
    } finally {
      await bridge.close();
    }
  });

  test("F3 first captions: when they appear on the timeline, the reply says Done", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await loadTranscript(page);
      expect((await bridge.mcp.call("read_transcript")).text, "control: the editor sees the transcript").toContain("Source transcript");
      const reply = await bridge.mcp.call("edit_captions", { wordsPerCaption: 3 });
      const cues = await subtitles(page);
      console.log(`[F3] reply: ${reply.text}; captions now on the timeline: ${JSON.stringify(cues.map((cue: { text: string }) => cue.text))}`);
      expect(cues.length, "control: captions were created").toBeGreaterThan(0);
      expect(reply.text).toMatch(/^Done/);
    } finally {
      await bridge.close();
    }
  });

  test("F4 undoing a caption style says it worked when it did", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await page.evaluate(() =>
        (window as unknown as Hook).__openreelE2E.project.getState().executeAction({
          type: "subtitle/setAll",
          id: crypto.randomUUID(),
          timestamp: Date.now(),
          params: { subtitles: [{ id: "cue-1", text: "bright screen", startTime: 0.2, endTime: 2 }] },
        }),
      );
      await page.waitForTimeout(500);
      const styled = await bridge.mcp.call("edit_captions", { style: "bold" });
      expect(styled.text).toMatch(/^Done/);
      const withStyle = JSON.stringify(await subtitles(page));
      await page.waitForTimeout(2_000);
      const reply = await bridge.mcp.call("undo");
      const reverted = JSON.stringify(await subtitles(page)) !== withStyle;
      console.log(`[F4] reply: ${reply.text}; the style actually reverted: ${reverted}`);
      expect(reverted, "control: the undo changed the captions").toBe(true);
      expect(reply.text).toMatch(/^Done/);
    } finally {
      await bridge.close();
    }
  });

  test("F5 diff_versions names a caption style that differs", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await loadTranscript(page);
      await bridge.mcp.call("edit_captions", { wordsPerCaption: 3, style: "bold" });
      await page.waitForTimeout(500);
      await bridge.mcp.call("create_version", { name: "Cinematic captions" });
      const styled = await bridge.mcp.call("edit_captions", { style: "cinematic" });
      expect(styled.text).toMatch(/^Done/);
      const diff = (await bridge.mcp.call("diff_versions")).text;
      console.log(`[F5] diff_versions: ${diff}`);
      expect(diff).toMatch(/captions differ/i);
    } finally {
      await bridge.close();
    }
  });

  test("F6 read_frames shows the agent the captions the person sees", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await pictureAt(page, 1, "bare");
      const screenBefore = await page.locator(PROGRAM).screenshot();
      const frameBefore = (await bridge.mcp.call("read_frames", { times: [1] })).images[0];
      await loadTranscript(page);
      await bridge.mcp.call("edit_captions", { wordsPerCaption: 3, style: "bold" });
      expect((await subtitles(page)).length, "control: captions exist").toBeGreaterThan(0);
      await pictureAt(page, 1, "captioned");
      const screenAfter = await page.locator(PROGRAM).screenshot();
      const frameAfter = (await bridge.mcp.call("read_frames", { times: [1] })).images[0];
      console.log(`[F6] the person's view changed: ${!screenBefore.equals(screenAfter)}; the agent's frame changed: ${frameBefore !== frameAfter}`);
      expect(screenBefore.equals(screenAfter), "control: captions are visible to the person").toBe(false);
      expect(frameAfter, "the agent's frame includes them").not.toBe(frameBefore);
    } finally {
      await bridge.close();
    }
  });

  test("F7 play_range: after Done, the playhead moves and the picture changes", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await pictureAt(page, 1.7, "still");
      const reply = await bridge.mcp.call("play_range", { start: 1.7, end: 2.6 });
      expect(reply.text).toMatch(/^Done/);
      const heads: number[] = [];
      for (let sample = 0; sample < 6; sample += 1) {
        await page.waitForTimeout(150);
        heads.push((await readState(page)).playhead);
      }
      console.log(`[F7] playhead samples: ${heads.map((head) => head.toFixed(2)).join(", ")}`);
      expect(new Set(heads.map((head) => head.toFixed(2))).size).toBeGreaterThan(2);
    } finally {
      await bridge.close();
    }
  });

  test("F8 export_project: after Done, the export dialog is on screen and nothing was saved", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      let saved = 0;
      page.on("download", () => (saved += 1));
      const reply = await bridge.mcp.call("export_project");
      expect(reply.text).toMatch(/^Done/);
      await expect(page.getByRole("dialog").getByRole("button", { name: /Export Video|Add to queue/ }).first()).toBeVisible();
      expect(saved).toBe(0);
    } finally {
      await bridge.close();
    }
  });

  test("F9 text added on a track the tool had to create is visible after Done", async ({ page }) => {
    const bridge = await openBridged(page);
    try {
      await pictureAt(page, 1, "bare");
      const reply = await bridge.mcp.call("edit_add_overlay", { kind: "text", trackId: "agent-titles", startTime: 0, duration: 5, text: "FIFTY THOUSAND USERS" });
      console.log(`[F9] reply: ${reply.text}`);
      expect(reply.text).toMatch(/^Done/);
      await pictureAt(page, 1, "titled");
      const pixels = (await diffSnaps(page, "bare", "titled")).changed;
      console.log(`[F9] pixels changed in the preview: ${pixels}`);
      expect(pixels).toBeGreaterThan(0);
    } finally {
      await bridge.close();
    }
  });
});
