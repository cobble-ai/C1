import { expect, test, type Page } from "@playwright/test";
import { checkHosts, recordHosts } from "./host-audit";
import { MODEL_HOST_PORT, startModelHost } from "./model-host";

/**
 * The hosted build (prompt 12, part 1): its headers as Cloudflare Pages sends them, and the speech models loading
 * from a model host that answers like our R2 bucket (CORS for our origin, no CORP) under COEP require-corp.
 * Runs only against `wrangler pages dev` on a build made with VITE_COBBLE_MODEL_BASE=http://127.0.0.1:48611/models/
 * (OPENREEL_E2E_PAGES_DIST); see reference/p12-report.md for the command.
 */
test.skip(!process.env.OPENREEL_E2E_PAGES_DIST, "needs the production build under wrangler pages dev (OPENREEL_E2E_PAGES_DIST)");
test.describe.configure({ mode: "serial" });

async function open(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("openreel-onboarding-complete", "true");
    localStorage.setItem("openreel-mograph-tour-complete", "true");
  });
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as { __openreelE2E?: unknown }).__openreelE2E), undefined, { timeout: 60_000 });
}

/** Load the fast model in the app's own worker, then transcribe the sample talking-head clip with it. */
const loadAndTranscribe = (page: Page) => page.evaluate(async () => {
  const hook = (window as unknown as { __openreelE2E: { speech: () => Promise<typeof import("../src/services/source-transcripts/browser-whisper")> } }).__openreelE2E;
  const whisper = await hook.speech();
  try {
    await whisper.preloadBrowserModel("fast");
  } catch (error) {
    whisper.closeWhisperWorker();
    return { loaded: false, error: error instanceof Error ? error.message : String(error), text: "" };
  }
  const bytes = await (await fetch("/sample/talking-head.mp4")).arrayBuffer();
  const decoded = await new AudioContext({ sampleRate: 16_000 }).decodeAudioData(bytes);
  const samples = decoded.getChannelData(0).slice(0, 16_000 * 20);
  const result = await whisper.transcribeInBrowser(samples, { spans: [{ start: 0, end: samples.length / 16_000 }], model: "fast", language: "en" });
  whisper.closeWhisperWorker();
  return { loaded: true, error: "", text: result.chunks.map((chunk) => chunk.text).join(" ").trim() };
});

test("the site sends Cobble's headers, and the page is cross-origin isolated", async ({ page, baseURL }, info) => {
  const hosts = recordHosts(page);
  const response = await page.request.get("/");
  const headers = response.headers();
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  expect(headers["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(headers["x-robots-tag"]).toBe("noindex, nofollow");
  expect(headers["permissions-policy"]).toContain("loopback-network=(self)");
  expect((await page.request.get("/robots.txt")).ok()).toBe(true);
  const failed: string[] = [];
  page.on("requestfailed", (request) => failed.push(`${request.url()} ${request.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.url()} ${r.status()}`); });
  await open(page);
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
  // Every font, worker and WASM file the home screen asks for loads under these headers.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(failed).toEqual([]);
  checkHosts(hosts, new URL(baseURL!).origin, info);
});

test("the speech model loads from the model host with CORS and no CORP, and transcribes the sample", async ({ page, baseURL }, info) => {
  test.setTimeout(300_000);
  const origin = new URL(baseURL!).origin;
  const host = await startModelHost({ origins: [origin] });
  const hosts = recordHosts(page);
  try {
    await open(page);
    const result = await loadAndTranscribe(page);
    console.log(`[models] ${JSON.stringify({ ...result, files: host.requests.filter((r) => r.status === 200).map((r) => r.path) })}`);
    expect(result.error).toBe("");
    expect(result.loaded).toBe(true);
    expect(result.text.split(/\s+/).length).toBeGreaterThan(3);
    const fetched = host.requests.filter((r) => r.status === 200).map((r) => r.path);
    expect(fetched.some((path) => path.endsWith("encoder_model_q4.onnx"))).toBe(true);
    expect(host.requests.every((r) => r.origin === origin)).toBe(true);
    checkHosts(hosts, origin, info);
  } finally {
    await host.close();
  }
});

test("without CORS on the model host the model does not load, and the reason is not silent", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const origin = new URL(baseURL!).origin;
  // A fresh browser cache would be needed to see this after a good load: block the cache with a new context's storage.
  await page.context().clearCookies();
  const host = await startModelHost({ origins: [origin], cors: false, port: MODEL_HOST_PORT });
  try {
    await open(page);
    await page.evaluate(() => caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key)))));
    const result = await loadAndTranscribe(page);
    expect(result.loaded).toBe(false);
    expect(result.error).not.toBe("");
  } finally {
    await host.close();
  }
});
