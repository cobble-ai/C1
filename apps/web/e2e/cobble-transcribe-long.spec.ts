import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { importInput } from "./helpers";

/**
 * Reading the sound of a 30-minute clip for transcription, in real Chrome, with the renderer's memory measured.
 * Opt in: COBBLE_LONG_AUDIO=1 (needs ffmpeg on PATH; the clip is made once in the temp folder). COBBLE_LONG_AUDIO_OLD=1
 * also runs the old route (48 kHz stereo WAV, decodeAudioData, 16 kHz copy) in a second tab for comparison; that
 * one is expected to use far more memory, or to crash its tab.
 */
const MINUTES = Number(process.env.COBBLE_LONG_AUDIO_MINUTES ?? 30);

function makeClip(): string {
  const dir = join(tmpdir(), "cobble-long-audio");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `long-${MINUTES}min.mov`);
  if (existsSync(path)) return path;
  const seconds = String(MINUTES * 60);
  execFileSync("ffmpeg", [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `testsrc2=s=640x360:r=25:d=${seconds}`,
    "-f", "lavfi", "-i", `sine=f=180:r=48000:d=${seconds}`,
    "-f", "lavfi", "-i", `anoisesrc=r=48000:a=0.05:d=${seconds}`,
    "-filter_complex", "[1][2]amix=inputs=2,volume=2,aformat=channel_layouts=stereo[a]",
    "-map", "0:v", "-map", "[a]",
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30",
    "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
    path,
  ]);
  return path;
}

/** Resident memory of this test browser's renderer processes (by pid, from CDP), in MB, sampled until stopped. */
async function sampleRenderers(page: Page): Promise<{ stop: () => { peakMb: number; baseMb: number } }> {
  const session = await page.context().browser()!.newBrowserCDPSession();
  const { processInfo } = (await session.send("SystemInfo.getProcessInfo")) as { processInfo: Array<{ type: string; id: number }> };
  const pids = processInfo.filter((info) => info.type === "renderer").map((info) => String(info.id));
  const read = () => {
    const out = execFileSync("ps", ["-o", "rss=", "-p", pids.join(",")]).toString();
    return out.split("\n").reduce((sum, line) => sum + (Number(line.trim()) || 0), 0) / 1024;
  };
  const baseMb = read();
  let peakMb = baseMb;
  const timer = setInterval(() => (peakMb = Math.max(peakMb, read())), 250);
  return { stop: () => (clearInterval(timer), { peakMb, baseMb }) };
}

type Hook = { __openreelE2E: { project: { getState(): { project: { mediaLibrary: { items: Array<{ name: string; blob?: Blob | null }> } } } } } };

async function openWith(page: Page, clip: string): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
  await importInput(page).setInputFiles(clip);
  await page.getByLabel(/^Select media long-/).waitFor({ timeout: 120_000 });
}

test("reads the sound of a 30-minute clip at 16 kHz without holding it at 48 kHz", async ({ page, context }) => {
  test.skip(process.env.COBBLE_LONG_AUDIO !== "1", "opt-in: set COBBLE_LONG_AUDIO=1");
  test.setTimeout(30 * 60_000);
  const clip = makeClip();
  console.log(`[long-audio] clip ${(statSync(clip).size / 1e6).toFixed(0)} MB, ${MINUTES} min`);
  await openWith(page, clip);
  // Let the editor finish its own work on the new clip (waveform, thumbnails), so it is not measured here.
  await page.waitForTimeout(Number(process.env.COBBLE_LONG_AUDIO_SETTLE_MS ?? 15_000));

  const sampler = await sampleRenderers(page);
  const result = await page.evaluate(async () => {
    const media = (window as unknown as Hook).__openreelE2E.project.getState().project.mediaLibrary.items.find((item) => item.name.startsWith("long-"));
    const blob = media?.blob;
    if (!blob) throw new Error("no blob");
    // Load the code first, so compiling it is not counted as work on the sound.
    const { loadSpeechAudio, toInt16Pcm } = await import("/src/services/source-transcripts/speech-audio.ts");
    await import("/node_modules/.vite/deps/mediabunny.js").catch(() => undefined);
    const tasks: Array<[number, number]> = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push([Math.round(entry.startTime), Math.round(entry.duration)]);
    });
    observer.observe({ type: "longtask", buffered: false });
    const started = performance.now();
    const beats: number[] = [];
    const audio = await loadSpeechAudio(blob, { onProgress: () => beats.push(Math.round(performance.now() - started)) });
    const read = performance.now();
    const pcm = await toInt16Pcm(audio.samples);
    const converted = performance.now();
    const { findSpeechSpans } = await import("/src/utils/speech-spans.ts");
    const spanStart = performance.now();
    const spans = findSpeechSpans(audio.samples, 16_000);
    const spanMs = performance.now() - spanStart;
    await new Promise((resolve) => setTimeout(resolve, 100));
    observer.disconnect();
    return {
      samples: audio.samples.length,
      duration: audio.duration,
      pcmBytes: pcm.byteLength,
      readSeconds: (read - started) / 1000,
      convertSeconds: (converted - read) / 1000,
      spans: spans.length,
      spanMs: Math.round(spanMs),
      longTasks: tasks.map(([at, ms]) => `${ms} ms at +${at - Math.round(started)} ms`),
      longestTaskMs: Math.max(0, ...tasks.map(([, ms]) => ms)),
      firstBeatMs: beats[0],
      lastBeatMs: beats[beats.length - 1],
      widestGapMs: beats.reduce((gap, at, i) => (i ? Math.max(gap, at - beats[i - 1]) : gap), 0),
    };
  });
  const memory = sampler.stop();
  const gc = await page.context().newCDPSession(page);
  await gc.send("HeapProfiler.collectGarbage");
  const after = await sampleRenderers(page);
  await page.waitForTimeout(1_000);
  console.log(`[long-audio] renderer RSS after garbage collection: ${after.stop().baseMb.toFixed(0)} MB`);
  console.log(`[long-audio] new route: ${JSON.stringify(result)}; renderer RSS ${memory.baseMb.toFixed(0)} MB before, peak ${memory.peakMb.toFixed(0)} MB`);
  expect(result.samples).toBeGreaterThan(MINUTES * 60 * 16_000 * 0.99);
  expect(result.pcmBytes).toBe(result.samples * 2);
  // 115 MB of 16 kHz samples and 58 MB of PCM, plus the editor: far from the 2 GB+ the old route reached.
  expect(memory.peakMb - memory.baseMb).toBeLessThan(600);
  // Reading in slices keeps the page responsive.
  expect(result.longestTaskMs).toBeLessThan(150);

  if (process.env.COBBLE_LONG_AUDIO_OLD !== "1") return;
  const old = await context.newPage();
  await openWith(old, clip);
  const oldSampler = await sampleRenderers(old);
  const crashed = new Promise<string>((resolve) => old.on("crash", () => resolve("crashed")));
  const outcome = await Promise.race([
    crashed,
    old.evaluate(async () => {
      const media = (window as unknown as Hook).__openreelE2E.project.getState().project.mediaLibrary.items.find((item) => item.name.startsWith("long-"));
      const { loadAudioBuffer } = await import("/src/utils/load-audio-buffer.ts");
      const { audioBufferToWhisperSamples } = await import("/src/utils/whisper-audio.ts");
      const context = new AudioContext();
      const buffer = await loadAudioBuffer(context, media!.blob!);
      const samples = buffer ? audioBufferToWhisperSamples(buffer) : null;
      return `decoded ${samples?.length ?? 0} samples`;
    }).catch((error: Error) => `failed: ${error.message.slice(0, 120)}`),
  ]);
  const oldMemory = oldSampler.stop();
  console.log(`[long-audio] old route: ${outcome}; renderer RSS ${oldMemory.baseMb.toFixed(0)} MB before, peak ${oldMemory.peakMb.toFixed(0)} MB`);
});
