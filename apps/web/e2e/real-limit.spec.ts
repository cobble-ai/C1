import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startBridgeHttp } from "../../../packages/agent-bridge/src/http";
import { PairingGate } from "../../../packages/agent-bridge/src/pairing";
import { EditorRelay } from "../../../packages/agent-bridge/src/relay";
import { SpeechEngine } from "../../../packages/agent-bridge/src/speech-engine";
import { freePort, Mcp } from "./cobble-bridge";

/**
 * The limit test (prompt 10, part 3a): every action the person's real brief needs, tried through the agent's own
 * tools on their real footage, in a new project. Each is recorded as works, fails (with what the tool said) or no
 * tool. It never runs in the suite: it needs COBBLE_REAL_FILES (absolute footage paths, one per line) and
 * COBBLE_REAL_OUT (a folder outside the repo). Results are written there, never to the repo.
 */
const FILES = process.env.COBBLE_REAL_FILES ?? "";
const OUT = process.env.COBBLE_REAL_OUT ?? "";
const ROOT = new URL("../../../", import.meta.url).pathname.replace(/\/$/, "");
test.skip(!FILES || !OUT, "needs COBBLE_REAL_FILES and COBBLE_REAL_OUT");

type Outcome = "works" | "fails" | "no tool";
interface Row { id: string; action: string; tool: string; outcome: Outcome; said: string }

const SR = 25;
const frame = (n: number) => n / SR;

async function media(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    return Object.fromEntries((useProjectStore.getState().project.mediaLibrary.items as Array<{ id: string; name: string }>).map((item) => [item.name, item.id]));
  });
}

async function clipsNow(page: Page): Promise<Array<{ id: string; mediaId: string; track: string; trackType: string; start: number }>> {
  return page.evaluate(async () => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    return (useProjectStore.getState().project.timeline.tracks as Array<{ id: string; type: string; clips: Array<{ id: string; mediaId: string; startTime: number }> }>)
      .flatMap((track) => track.clips.map((clip) => ({ id: clip.id, mediaId: clip.mediaId, track: track.id, trackType: track.type, start: clip.startTime })));
  });
}

test("limit test: the brief's actions on the real footage", async ({ page }) => {
  test.setTimeout(40 * 60_000);
  mkdirSync(OUT, { recursive: true });
  const files = readFileSync(FILES, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  const rows: Row[] = [];
  const port = await freePort();
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto(`/?bridgePort=${port}`);
  // Home: start a new project (prompt 10, part 4 removed the format picker).
  const fresh = page.getByRole("button", { name: "New project", exact: true }).first();
  if (await fresh.waitFor({ timeout: 30_000 }).then(() => true, () => false)) await fresh.click();
  const token = (await page.getByTestId("agent-bridge-token").first().textContent({ timeout: 60_000 }) ?? "").trim();
  const gate = new PairingGate();
  gate.arm(token);
  const relay = new EditorRelay(gate);
  const speech = new SpeechEngine({ root: ROOT });
  const http = await startBridgeHttp({ port, gate, relay, editorOrigins: [new URL(page.url()).origin], speech });
  const mcp = new Mcp(`http://127.0.0.1:${port}/mcp`, token, "limit-test");
  const known = new Set<string>();

  async function attempt(id: string, action: string, tool: string, args: Record<string, unknown> | (() => Promise<Record<string, unknown>>), ok?: (said: string) => boolean | Promise<boolean>): Promise<string> {
    let said = "";
    let outcome: Outcome;
    if (!known.has(tool)) {
      rows.push({ id, action, tool, outcome: "no tool", said: "" });
      return "";
    }
    try {
      said = await mcp.call(tool, typeof args === "function" ? await args() : args, 600_000);
      const failed = /^(Not done|Can't tell|Input validation error|MCP error)/.test(said) || /^Error/.test(said);
      outcome = failed ? "fails" : ok && !(await ok(said)) ? "fails" : "works";
    } catch (error) {
      said = error instanceof Error ? error.message : String(error);
      outcome = /not found|unknown tool/i.test(said) ? "no tool" : "fails";
    }
    rows.push({ id, action, tool, outcome, said: said.split("\n")[0].slice(0, 300) });
    // The whole reply, for diagnosis: in OUT, outside the repo.
    mkdirSync(join(OUT, "said"), { recursive: true });
    writeFileSync(join(OUT, "said", `${id}.txt`), said);
    return said;
  }

  try {
    await expect(page.getByTestId("agent-bridge-chip")).toHaveAttribute("data-connected", "true", { timeout: 60_000 }).catch(() => undefined);
    // Which tools the agent is offered.
    const listed = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    }).then((response) => response.text());
    for (const match of listed.matchAll(/"name":"([a-z_]+)"/g)) known.add(match[1]);
    writeFileSync(join(OUT, "tools.json"), JSON.stringify([...known].sort(), null, 2));

    // Setup.
    await attempt("1", "New project at 1440x1080, 25 fps", "create_project", { name: "Limit test (Cobble)", width: 1440, height: 1080, fps: 25 });
    await attempt("1b", "Project size and frame rate", "set_project", { width: 1440, height: 1080, fps: 25 });
    await attempt("2", "Import footage by path, referenced in place", "import_media", { paths: files });
    if (Object.keys(await media(page)).length < files.length) {
      // Without the tool, the person adds the footage so the rest can be tried.
      await page.getByTestId("chat-attach-input").setInputFiles(files);
      await expect.poll(async () => Object.keys(await media(page)).length, { timeout: 300_000 }).toBeGreaterThanOrEqual(files.length);
    }
    const ids = await media(page);
    const id = (part: string) => Object.entries(ids).find(([name]) => name.includes(part))?.[1] ?? "";
    await attempt("3", "Rename a file (FAKE HOOK)", "rename_media", { mediaId: id("IMG_7462"), name: "FAKE HOOK" });
    await attempt("4", "Mark a file reference only (never on the timeline)", "rename_media", { mediaId: id("Just launch"), name: "Caleb", referenceOnly: true }, async () => {
      const refused = await mcp.call("edit_add_clip", { mediaId: id("Just launch"), trackId: "Main", startTime: 30 }).catch((error) => String(error));
      return /reference only/i.test(refused);
    });
    await attempt("5", "Read every clip's words", "read_transcript", { statusOnly: true, wait: 300 }, (said) => /all done/.test(said));

    // Audio.
    await attempt("6", "Place a clip from a source range (C286 5.28–8.25 at R0)", "edit_add_clip", { mediaId: id("C286"), trackId: "Main", startTime: 0, sourceIn: 5.28, sourceOut: 8.25 }, async () => {
      const clip = (await clipsNow(page)).find((item) => item.mediaId === id("C286"));
      const inPoint = await page.evaluate(async (clipId) => {
        const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
        return (useProjectStore.getState().project.timeline.tracks as Array<{ clips: Array<{ id: string; inPoint: number }> }>).flatMap((track) => track.clips).find((item) => item.id === clipId)?.inPoint;
      }, clip?.id ?? "");
      return Math.abs((inPoint ?? 0) - 5.28) < 0.02;
    });
    await attempt("7", "Sound from a separate WAV on an audio track", "edit_add_clip", { mediaId: id("C290.wav"), trackId: "Dialogue", startTime: 3.03, sourceIn: 4.02, sourceOut: 5.46 });
    await attempt("8", "Picture-only clip (C290 video) placed", "edit_add_clip", { mediaId: id("C290.mov"), trackId: "Main", startTime: 2.98, sourceIn: 3.2, sourceOut: 4.6 });
    const c290 = async () => (await clipsNow(page)).find((item) => item.mediaId === id("C290.mov"))?.id ?? "";
    await attempt("9", "Unlink (detach) a clip's audio", "edit_detach_audio", async () => ({ clipId: await c290() }));
    await attempt("10", "Mute a clip", "edit_volume", async () => ({ clipId: await c290(), volume: 0 }));
    await attempt("11", "Uniform speed 0.9186", "edit_speed", async () => ({ clipId: await c290(), speed: 0.9186 }));
    await attempt("12", "Nudge a clip by one frame", "edit_reorder", async () => ({ clipId: await c290(), startTime: 2.98 + frame(1) }));
    await attempt("13", "Music from a video file's sound, on the Music track", "edit_add_clip", { mediaId: id("ScreenRecording_12-15"), trackId: "Music", startTime: 0, sourceIn: 10 });
    const music = async () => (await clipsNow(page)).find((item) => item.trackType === "audio" && item.mediaId === id("ScreenRecording_12-15"))?.id ?? "";
    await attempt("14", "Find drum hits in the music", "detect_beats", { mediaId: id("ScreenRecording_12-15") }, (said) => /\d/.test(said));
    await attempt("15", "Volume keyframes with easing", "set_keyframes", async () => ({ clipId: await music(), property: "volume", points: [{ time: 0, value: -14 }, { time: 7.01, value: -14 }, { time: 7.13, value: -7 }], easeFrames: 3 }));
    await attempt("16", "Light denoise on a voice", "denoise_audio", async () => ({ clipId: (await clipsNow(page)).find((item) => item.mediaId === id("C286"))?.id ?? "", amount: 0.3 }));
    await attempt("17", "Match the loudness of the voice pieces", "match_loudness", async () => ({ clipIds: (await clipsNow(page)).filter((item) => item.mediaId === id("C286") || item.mediaId === id("C290.wav")).map((item) => item.id), targetLufs: -16 }));

    // Picture.
    const c286 = async () => (await clipsNow(page)).find((item) => item.mediaId === id("C286"))?.id ?? "";
    await attempt("18", "Crop insets, then fill the canvas", "edit_transform", async () => ({ clipId: await c286(), crop: { left: 0, right: 0, top: 0.2891, bottom: 0.2891 }, fit: "fill" }));
    await attempt("19", "Zoom and centre a clip", "edit_transform", async () => ({ clipId: await c286(), zoom: 1.15, center: { x: 0.5, y: 0.56 } }));
    await attempt("20", "Zoom keyframed across a shot", "set_keyframes", async () => ({ clipId: await c286(), property: "zoom", points: [{ time: 0, value: 1.3 }, { time: 0.52, value: 1.45 }] }));
    await attempt("21", "Freeze frame of 4 frames", "edit_freeze_frame", { mediaId: id("C302"), sourceTime: 36, frames: 4, trackId: "Main", startTime: 10 });
    await attempt("22", "Still on top", "edit_add_clip", { mediaId: id("Image 14-12"), trackId: "B-roll", startTime: 5.27, duration: 1.74 });
    const still = async () => (await clipsNow(page)).find((item) => item.mediaId === id("Image 14-12"))?.id ?? "";
    await attempt("23", "Still's size, position and rotation", "edit_transform", async () => ({ clipId: await still(), widthShare: 0.58, center: { x: 0.4, y: 0.46 }, rotation: -3 }));
    await attempt("24", "Drop shadow on a still", "apply_effect", async () => ({ clipId: await still(), effect: "drop-shadow", params: { blur: 24, opacity: 0.4 } }));
    await attempt("25", "Duplicate a clip (for the privacy blur)", "edit_duplicate_clip", async () => ({ clipId: await still() }));
    await attempt("26", "Blur a cropped region locked over a still", "apply_effect", async () => ({ clipId: await still(), effect: "blur", params: { radius: 25 } }));
    await attempt("27", "Text with a named font, colour, shadow and exact frames", "add_texts", {
      texts: [{ text: "FOUR", start: 0, end: frame(18), font: "Playfair Display", bold: true, italic: true, color: "#F4DE43", shadow: { blur: 12, opacity: 0.35 }, widthShare: 0.6, center: { x: 0.5, y: 0.5 } }],
    });
    await attempt("28", "Change a text's words and style", "update_text", async () => {
      const textId = await page.evaluate(async () => {
        const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
        // Text clips live on project.textClips, not in the tracks' clips.
        const state = useProjectStore.getState();
        const texts = (state.project.textClips?.length ? state.project.textClips : state.getFullProject().textClips ?? []) as Array<{ id: string }>;
        return texts[0]?.id ?? "";
      });
      return { clipId: textId, text: "FOUR MONTHS", end: frame(18) };
    });
    await attempt("29", "Captions: system font, white, slight shadow, bottom, 2-3 words", "edit_captions", { style: "minimal", position: "bottom", wordsPerCaption: 3 });
    await attempt("30", "Captions hide while other text is up", "edit_captions", { hideUnderText: true });

    // Colour.
    await attempt("31", "Grade: temperature, tint, exposure, contrast, highlights, shadows, whites, blacks, saturation", "apply_color", async () => ({ clipIds: [await c286()], temperature: 300, tint: 4, exposure: 0.1, contrast: 1.1, highlights: -0.4, shadows: -0.1, whites: -0.2, blacks: -0.1, saturation: 0.85 }));
    await attempt("32", "Hue-range saturation (blues 210 to 0.65)", "apply_color", async () => ({ clipIds: [await c286()], hueSaturation: [{ hue: 210, satScale: 0.65 }] }));
    await attempt("33", "Copy a grade to other clips", "copy_clip_settings", async () => ({ fromClipId: await c286(), toClipIds: [await c290()], what: ["color"] }));
    await attempt("34", "Read colour stats to match shots", "inspect_color", { time: 1 }, (said) => /\d/.test(said));

    // Looking.
    await attempt("35", "Look at frames at given times", "read_frames", { times: [0.5, 3.5] });
    await attempt("36", "Look at a zoomed region of a frame", "read_frames", { times: [1], region: { x: 0.3, y: 0.4, width: 0.3, height: 0.3 } }, (said) => /region|zoom|the part at/i.test(said));
    await attempt("37", "Look at a source file's frames (not on the timeline)", "inspect_media", { mediaId: id("C302"), times: [36], region: { x: 0.3, y: 0.4, width: 0.3, height: 0.3 } });

    // End and export.
    await attempt("38", "Cut to black at R14.60: the music ends there", "edit_trim", async () => ({ clipId: await music(), outPoint: 10 + 14.6 }), async () => {
      const ends = await page.evaluate(async () => {
        const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
        return (useProjectStore.getState().project.timeline.tracks as Array<{ type: string; clips: Array<{ startTime: number; duration: number }> }>).filter((track) => track.type === "audio").flatMap((track) => track.clips).map((clip) => clip.startTime + clip.duration);
      });
      return ends.some((end) => Math.abs(end - 14.6) < 0.05);
    });
    await attempt("39", "Export settings: 1440x1080, 25 fps, 20 Mbps, AAC 320 kbps, -14 LUFS, peaks under -1 dB", "export_project", { width: 1440, height: 1080, fps: 25, videoBitrateMbps: 20, audioBitrateKbps: 320, loudnessLufs: -14, peakDb: -1, dryRun: true }, (said) => /1440/.test(said) && /25 ?fps/i.test(said) && /320/.test(said));
  } finally {
    writeFileSync(join(OUT, "limit.json"), JSON.stringify(rows, null, 2));
    const counts = rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row.outcome]: (all[row.outcome] ?? 0) + 1 }), {});
    writeFileSync(join(OUT, "limit.md"), [`| # | Action | Tool | Outcome | What it said |`, `| --- | --- | --- | --- | --- |`, ...rows.map((row) => `| ${row.id} | ${row.action} | ${row.tool} | ${row.outcome} | ${row.said.replace(/\|/g, "/")} |`), "", JSON.stringify(counts)].join("\n"));
    speech.download.stop();
    await Promise.race([http.close(), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }
});
