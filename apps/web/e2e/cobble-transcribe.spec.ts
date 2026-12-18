import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { freePort } from "./cobble-bridge";
import { importInput } from "./helpers";

/**
 * Transcribing footage with the companion's speech engine, against a fake companion that speaks its HTTP API
 * (GET /speech, POST /speech/prepare, POST /speech/transcribe with NDJSON back). It never runs a real model, and
 * the browser's own model may not be downloaded: requests to the model host are refused.
 */

const RATE = 16_000;

/** A 16 kHz mono WAV with speech-loud bursts at the given seconds. */
function wav(path: string, seconds: number, bursts: Array<[number, number]>): string {
  const frames = seconds * RATE;
  const pcm = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) {
    const t = i / RATE;
    const on = bursts.some(([from, to]) => t >= from && t < to);
    const value = on ? 0.3 * Math.sin(2 * Math.PI * 180 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t)) : 0;
    pcm.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  writeFileSync(path, Buffer.concat([header, pcm]));
  return path;
}

interface FakeCompanion {
  server: Server;
  /** Seconds of PCM in each transcription asked for. */
  jobs: number[];
  /** Clips of this many seconds fail while set. */
  failSeconds: number | null;
  /** When set, the model is missing until asked for, then arrives 120 MB a status check. */
  download?: { asked: boolean; received: number };
}

const READY = {
  ready: true,
  engine: "whisper.cpp 1.9.6",
  model: { name: "ggml-large-v3-turbo-q5_0", bytes: 547_000_000, present: true, downloading: false, received: 547_000_000, total: 547_000_000, etaSeconds: null },
};

function statusOf(fake: FakeCompanion) {
  const download = fake.download;
  if (!download || download.received >= READY.model.bytes) return READY;
  const left = READY.model.bytes - download.received;
  return {
    ready: false,
    engine: null,
    model: { ...READY.model, present: false, downloading: download.asked, received: download.received, etaSeconds: download.asked ? Math.round(left / 15e6) : null },
  };
}

function startFakeCompanion(port: number, origin: string, download = false): Promise<FakeCompanion> {
  const fake: FakeCompanion = { server: null as unknown as Server, jobs: [], failSeconds: null, ...(download ? { download: { asked: false, received: 0 } } : {}) };
  const cors = (res: ServerResponse) => {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type, authorization");
    res.setHeader("access-control-allow-private-network", "true");
  };
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    cors(res);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (url.pathname === "/speech" || url.pathname === "/speech/prepare") {
      if (fake.download) {
        if (url.pathname === "/speech/prepare") fake.download.asked = true;
        else if (fake.download.asked) fake.download.received = Math.min(READY.model.bytes, fake.download.received + 120_000_000);
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(statusOf(fake)));
    }
    if (url.pathname === "/speech/transcribe" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const seconds = Math.round(Buffer.concat(chunks).length / 2 / RATE);
      fake.jobs.push(seconds);
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      // About four seconds of work, reported as it goes.
      for (let step = 1; step <= 12; step++) {
        res.write(`${JSON.stringify({ type: "progress", fraction: step / 13 })}\n`);
        await new Promise((resolve) => setTimeout(resolve, 330));
        if (fake.failSeconds === seconds && step === 4) {
          res.end(`${JSON.stringify({ type: "error", message: "whisper_full failed: -7" })}\n`);
          return;
        }
      }
      const words = [
        { text: " This", start: 1.0, end: 1.3 },
        { text: " clip", start: 1.3, end: 1.7 },
        { text: " is", start: 1.7, end: 1.9 },
        { text: " here.", start: 1.9, end: 2.6 },
      ];
      res.end(`${JSON.stringify({ type: "result", words, seconds: 4, engine: "whisper.cpp 1.9.6" })}\n`);
      return;
    }
    res.writeHead(404).end();
  };
  fake.server = createServer((req, res) => void handle(req, res).catch(() => res.destroy()));
  // The editor's bridge also tries a WebSocket here: refuse it.
  fake.server.on("upgrade", (_req, socket) => socket.destroy());
  return new Promise((resolve) => fake.server.listen(port, "127.0.0.1", () => resolve(fake)));
}

test("transcribes with the companion's engine, shows progress with an estimate, and one failed clip can be retried", async ({ page, context, baseURL }) => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), "cobble-transcribe-"));
  const good = wav(join(dir, "interview.wav"), 6, [[1, 2.6]]);
  const bad = wav(join(dir, "broll-voice.wav"), 9, [[1, 2.6], [4, 5]]);
  const port = await freePort();
  const fake = await startFakeCompanion(port, new URL(baseURL!).origin);
  // The browser's own model must never be fetched in this test: the companion does the work.
  const modelRequests: string[] = [];
  await context.route(/huggingface\.co|hf\.co/, (route) => {
    modelRequests.push(route.request().url());
    return route.abort();
  });
  try {
    await page.addInitScript(() => {
      localStorage.setItem("openreel-onboarding-complete", "true");
      localStorage.setItem("openreel-mograph-tour-complete", "true");
    });
    await page.goto(`/?bridgePort=${port}`);
    await page.getByRole("button", { name: "New project" }).click();
    await page.locator('canvas[aria-label^="Program frame"]').waitFor({ timeout: 60_000 });
    await importInput(page).setInputFiles([good, bad]);
    await page.getByLabel("Select media interview.wav").waitFor({ timeout: 60_000 });
    await page.getByLabel("Select media broll-voice.wav").waitFor({ timeout: 60_000 });

    // Lines: the Media card's view of the clips of each spoken line.
    await page.getByTestId("media-lines").click({ timeout: 60_000 });
    const panel = page.getByTestId("takes-panel");
    const row = (name: string) => panel.getByTestId("takes-media").filter({ hasText: name });

    // The failing clip goes first, so the other one waits behind it.
    fake.failSeconds = 9;
    for (const name of ["broll-voice.wav", "interview.wav"]) {
      const button = row(name).getByTestId("takes-transcribe");
      await expect(button).toBeEnabled({ timeout: 60_000 });
      await button.click();
    }
    await expect(row("interview.wav").getByTestId("takes-progress")).toHaveText("Waiting");

    // The failure is said in plain words, with a next step.
    const failure = row("broll-voice.wav").getByTestId("takes-error");
    await expect(failure).toBeVisible({ timeout: 60_000 });
    const words = (await failure.innerText()).trim();
    console.log(`[transcribe] failed clip says: ${words}`);
    expect(words).toMatch(/^Cobble's speech engine on this computer stopped, and the browser could not take over: .*try again\.$/i);
    expect(words).not.toMatch(/whisper_full|-7|Error|at \w+ \(|\.js|ERR_/);

    // The other clip still goes ahead, with progress and an estimate measured as it runs.
    const progress = row("interview.wav").getByTestId("takes-progress");
    await expect(progress).toHaveText(/^Transcribing interview\.wav: \d+%, about \d+ s left$/, { timeout: 30_000 });
    await expect(row("interview.wav").getByTestId("takes-done")).toHaveText(/^Transcribed with whisper\.cpp 1\.9\.6 on this computer in \d+ s\.$/, { timeout: 30_000 });
    await expect(panel.getByTestId("take-line").first()).toBeVisible();
    const doneBefore = await row("interview.wav").innerText();

    // Retry the one that failed, by itself.
    fake.failSeconds = null;
    const retry = row("broll-voice.wav").getByTestId("takes-transcribe");
    await expect(retry).toHaveText("Retry");
    await retry.click();
    await expect(row("broll-voice.wav").getByTestId("takes-progress")).toHaveText(/^Transcribing broll-voice\.wav: \d+%/, { timeout: 30_000 });
    await expect(row("broll-voice.wav").getByTestId("takes-done")).toHaveText(/whisper\.cpp 1\.9\.6 on this computer/, { timeout: 30_000 });
    await expect(row("broll-voice.wav").getByTestId("takes-error")).toHaveCount(0);
    expect(await row("interview.wav").innerText()).toBe(doneBefore);

    // Every job went to the companion: the failed clip twice in all (fail, retry), the other once.
    expect(fake.jobs.filter((seconds) => seconds === 9)).toHaveLength(2);
    expect(fake.jobs.filter((seconds) => seconds === 6)).toHaveLength(1);
    console.log(`[transcribe] companion jobs (seconds): ${fake.jobs.join(", ")}; model requests refused: ${modelRequests.length}`);
    // The one failure fell back to the browser once, which was refused its model, and nothing else asked for it.
    expect(new Set(modelRequests.map((url) => new URL(url).hostname)).size).toBeLessThanOrEqual(1);
  } finally {
    await new Promise((resolve) => fake.server.close(resolve));
    fake.server.closeAllConnections();
  }
});

test("the first-run screen gets the speech model in the background and shows how far it is", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const port = await freePort();
  const fake = await startFakeCompanion(port, new URL(baseURL!).origin, true);
  try {
    await page.addInitScript(() => localStorage.setItem("openreel-onboarding-complete", "true"));
    await page.goto(`/?firstRun=1&bridgePort=${port}`);
    await expect(page.getByRole("dialog", { name: "Set up Cobble" })).toBeVisible({ timeout: 30_000 });
    const line = page.getByTestId("first-run-speech");
    // Nothing is downloaded until the person says yes.
    await expect(line).toHaveText(/^Speech model: not on this computer yet\. Transcripts need it: 547 MB, downloaded once from Hugging Face\./, { timeout: 15_000 });
    expect(fake.download?.asked).toBe(false);
    await page.getByRole("button", { name: "Get it now" }).click();
    await expect(line).toHaveText(/^Speech model: \d+ of 547 MB, about \d+ s left$/, { timeout: 15_000 });
    // Nothing waits for it: the steps are there to be done meanwhile.
    await expect(page.getByTestId("first-run-sample").getByRole("button", { name: "Choose files" })).toBeEnabled();
    await expect(line).toHaveText("Speech model: Ready", { timeout: 15_000 });
    expect(fake.download?.asked).toBe(true);
  } finally {
    await new Promise((resolve) => fake.server.close(resolve));
    fake.server.closeAllConnections();
  }
});
