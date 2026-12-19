import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ENGINE_DIR,
  ENGINE_NAME,
  findWhisperCli,
  MODEL,
  ModelDownload,
  SpeechEngine,
  SpeechError,
  wavFile,
  whisperArgs,
  longestBare,
  wordsFromWhisperJson,
  type ModelSpec,
} from "./speech-engine";

const here = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, "fixtures/whisper-ten-seconds.json"), "utf8"));
const FAKE_CLI = join(here, "fixtures/fake-whisper-cli.mjs");
const temps: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "cobble-speech-test-"));
  temps.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe("words from whisper-cli -ojf", () => {
  const { words, segments } = wordsFromWhisperJson(FIXTURE, 10);

  it("makes one word per spoken word, with punctuation kept on the word", () => {
    expect(words.map((word) => word.text).join(" ")).toBe(
      "I spent 3 weeks building a camera that fits in my pocket. The first version kept overheating after 10 minutes.",
    );
    expect(words).toHaveLength(20);
  });

  it("joins tokens without a leading space into the word before", () => {
    expect(words.find((word) => word.text.startsWith("overhe"))?.text).toBe("overheating");
  });

  it("starts words at their DTW time (t_dtw × 10 ms), not the token offsets", () => {
    expect(words[0]).toMatchObject({ text: "I", start: 0.48 });
    expect(words.find((word) => word.text === "The")?.start).toBe(5.04);
  });

  it("ends each word by the next one, and caps a word before a pause", () => {
    for (let i = 0; i < words.length; i += 1) {
      expect(words[i].end).toBeGreaterThan(words[i].start);
      if (i + 1 < words.length) {
        expect(words[i].end).toBeLessThanOrEqual(words[i + 1].start);
        expect(words[i + 1].start).toBeGreaterThanOrEqual(words[i].start);
      }
    }
    // "pocket." is followed by a 1.6 s pause; it must not swallow it.
    const pocket = words.find((word) => word.text === "pocket.")!;
    expect(pocket.end - pocket.start).toBeLessThan(1);
    expect(words.at(-1)!.end).toBeLessThanOrEqual(10);
  });

  it("returns the segments in seconds", () => {
    expect(segments).toEqual([
      { text: "I spent 3 weeks building a camera that fits in my pocket.", start: 0, end: 5 },
      { text: "The first version kept overheating after 10 minutes.", start: 5, end: 10 },
    ]);
  });

  it("falls back to token offsets when DTW is missing, and survives empty input", () => {
    const json = { transcription: [{ text: " Hi there", offsets: { from: 1000, to: 2000 }, tokens: [
      { text: " Hi", offsets: { from: 1000, to: 1300 }, t_dtw: -1 },
      { text: " there", offsets: { from: 1300, to: 2000 }, t_dtw: -1 },
    ] }] };
    expect(wordsFromWhisperJson(json).words).toEqual([
      { text: "Hi", start: 1, end: 1.3 },
      { text: "there", start: 1.3, end: 1.85 },
    ]);
    expect(wordsFromWhisperJson(null)).toEqual({ words: [], segments: [] });
    expect(wordsFromWhisperJson({ transcription: [] }).words).toEqual([]);
  });
});

describe("the whisper-cli command", () => {
  it("uses DTW word times, no carried-over context and no VAD", () => {
    const args = whisperArgs("/m.bin", "/a.wav", "/out", "en");
    expect(args.join(" ")).toBe("-m /m.bin -f /a.wav -l en -ojf -of /out -np -pp -mc 0 -nfa -dtw large.v3.turbo");
    expect(args).not.toContain("--vad");
    expect(whisperArgs("/m.bin", ["/a.wav", "/b.wav"], ["/a", "/b"], "en").join(" ")).toBe(
      "-m /m.bin -f /a.wav -f /b.wav -l en -ojf -of /a -of /b -np -pp -mc 0 -nfa -dtw large.v3.turbo",
    );
  });

  it("writes a 16 kHz mono 16-bit WAV header", () => {
    const wav = wavFile(Buffer.alloc(3200));
    expect(wav.length).toBe(3244);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(40)).toBe(3200);
  });
});

// The on-device engine is Mac only; finding it uses executable shell stubs.
describe.skipIf(process.platform === "win32")("finding whisper-cli", () => {
  it("prefers COBBLE_WHISPER_CLI, then the built one, then PATH", () => {
    const root = temp();
    const built = join(root, ".cobble/engine", ENGINE_DIR, "build/bin");
    mkdirSync(built, { recursive: true });
    const onPath = temp();
    writeFileSync(join(onPath, "whisper-cli"), "#!/bin/sh\n");
    chmodSync(join(onPath, "whisper-cli"), 0o755);
    expect(findWhisperCli(root, { PATH: "/nowhere" })).toBeNull();
    expect(findWhisperCli(root, { PATH: `/nowhere:${onPath}` })).toBe(join(onPath, "whisper-cli"));
    writeFileSync(join(built, "whisper-cli"), "#!/bin/sh\n");
    chmodSync(join(built, "whisper-cli"), 0o755);
    expect(findWhisperCli(root, { PATH: onPath })).toBe(join(built, "whisper-cli"));
    expect(findWhisperCli(root, { PATH: onPath, COBBLE_WHISPER_CLI: FAKE_CLI })).toBe(FAKE_CLI);
    expect(findWhisperCli(root, { PATH: onPath, COBBLE_WHISPER_CLI: "/nope/whisper-cli" })).toBeNull();
  });
});

// ---------------------------------------------------------------- download

const BLOB = Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 7) % 251));
const sha1 = (buf: Buffer) => createHash("sha1").update(buf).digest("hex");

interface FakeHost {
  server: Server;
  url: string;
  ranges: (string | undefined)[];
  /** Cut the next response off after this many bytes. */
  cutAfter: number | null;
  ignoreRange: boolean;
}

async function fakeHost(body: Buffer): Promise<FakeHost> {
  const host: FakeHost = { server: createServer(), url: "", ranges: [], cutAfter: null, ignoreRange: false };
  host.server.on("request", (req, res) => {
    host.ranges.push(req.headers.range);
    const match = /^bytes=(\d+)-$/.exec(req.headers.range ?? "");
    const from = match && !host.ignoreRange ? Number(match[1]) : 0;
    const part = body.subarray(from);
    res.writeHead(match && !host.ignoreRange ? 206 : 200, { "content-length": String(part.length) });
    if (host.cutAfter !== null) {
      const cut = host.cutAfter;
      host.cutAfter = null;
      res.write(part.subarray(0, cut), () => setTimeout(() => res.destroy(), 20));
      return;
    }
    res.end(part);
  });
  await new Promise<void>((resolve) => host.server.listen(0, "127.0.0.1", resolve));
  host.url = `http://127.0.0.1:${(host.server.address() as AddressInfo).port}/model.bin`;
  return host;
}

describe("model download", () => {
  let host: FakeHost;
  beforeEach(async () => {
    host = await fakeHost(BLOB);
  });
  afterEach(() => host.server.close());
  const spec = (over: Partial<ModelSpec> = {}): ModelSpec => ({ name: "model.bin", url: host.url, bytes: BLOB.length, sha1: sha1(BLOB), ...over });

  it("downloads, checks the SHA-1 and takes the real name", async () => {
    const dir = temp();
    const download = new ModelDownload(spec(), dir);
    expect(download.present()).toBe(false);
    await download.start();
    expect(download.present()).toBe(true);
    expect(readFileSync(join(dir, "model.bin")).equals(BLOB)).toBe(true);
    expect(existsSync(join(dir, "model.bin.part"))).toBe(false);
    expect(download.state()).toMatchObject({ downloading: false, received: BLOB.length, total: BLOB.length });
  });

  it("resumes a cut-off download with Range", async () => {
    const dir = temp();
    const download = new ModelDownload(spec(), dir);
    host.cutAfter = 50_000;
    await download.start();
    expect(download.present()).toBe(false);
    expect(download.state().problem).toMatch(/carries on where it stopped/);
    const kept = statSync(join(dir, "model.bin.part")).size;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(BLOB.length);
    await download.start();
    expect(host.ranges).toEqual([undefined, `bytes=${kept}-`]);
    expect(download.present()).toBe(true);
    expect(readFileSync(join(dir, "model.bin")).equals(BLOB)).toBe(true);
    expect(download.state().problem).toBeUndefined();
  });

  it("starts over when the server ignores Range", async () => {
    const dir = temp();
    writeFileSync(join(dir, "model.bin.part"), BLOB.subarray(0, 1000));
    host.ignoreRange = true;
    await new ModelDownload(spec(), dir).start();
    expect(readFileSync(join(dir, "model.bin")).equals(BLOB)).toBe(true);
  });

  it("deletes a file whose SHA-1 is wrong and says so", async () => {
    const dir = temp();
    const download = new ModelDownload(spec({ sha1: "0".repeat(40) }), dir);
    await download.start();
    expect(download.present()).toBe(false);
    expect(existsSync(join(dir, "model.bin"))).toBe(false);
    expect(existsSync(join(dir, "model.bin.part"))).toBe(false);
    expect(download.state().problem).toMatch(/damaged/);
  });

  it("runs one download at a time and reports progress while it runs", async () => {
    const dir = temp();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slowFetch: typeof fetch = async (input, init) => {
      await gate;
      return fetch(input, init);
    };
    const download = new ModelDownload(spec(), dir, slowFetch);
    const first = download.start();
    const second = download.start();
    expect(second).toBe(first);
    expect(download.state()).toMatchObject({ downloading: true, total: BLOB.length });
    release();
    await first;
    expect(host.ranges).toHaveLength(1);
    expect(download.present()).toBe(true);
    await download.start();
    expect(host.ranges).toHaveLength(1);
  });

  it("says plainly when there is no connection", async () => {
    const download = new ModelDownload(spec({ url: "http://127.0.0.1:1/model.bin" }), temp());
    await download.start();
    expect(download.state().problem).toMatch(/no connection/);
  });
});

// ---------------------------------------------------------------- the engine, with a stand-in whisper-cli

function engineWith(options: { model?: boolean; cli?: string | null } = {}) {
  const root = temp();
  const models = join(root, "models");
  mkdirSync(models);
  const model: ModelSpec = { name: "m.bin", url: "http://127.0.0.1:1/", bytes: 4, sha1: "x" };
  if (options.model !== false) writeFileSync(join(models, "m.bin"), "abcd");
  const engine = new SpeechEngine({ root, env: { COBBLE_MODEL_DIR: models }, model, whisperCli: options.cli === undefined ? FAKE_CLI : options.cli });
  return { engine, root };
}
/** Sound with a gap every 100 ms: loud enough that no word counts as invented over silence. */
const pcm = (seconds: number) => {
  const samples = new Int16Array(Math.round(seconds * 16000));
  for (let i = 0; i < samples.length; i += 1) samples[i] = i % 1600 < 800 ? Math.round(Math.sin(i / 8) * 8000) : 0;
  return Buffer.from(samples.buffer);
};
const logFile = () => join(temp(), "log.ndjson");
const runs = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);

describe("transcription", () => {
  afterEach(() => {
    delete process.env.FAKE_WHISPER_MODE;
    delete process.env.FAKE_WHISPER_LOG;
  });

  it("reports ready only with both the engine and the model", () => {
    expect(engineWith().engine.status()).toMatchObject({ ready: true, engine: ENGINE_NAME, model: { name: "m.bin", present: true } });
    const noCli = engineWith({ cli: null }).engine.status();
    expect(noCli).toMatchObject({ ready: false, engine: null });
    expect(noCli.problem).toMatch(/not set up/);
    const noModel = engineWith({ model: false }).engine.status();
    expect(noModel).toMatchObject({ ready: false, model: { present: false } });
    expect(noModel.problem).toMatch(/downloads by itself/);
  });

  it("returns words and progress, and deletes the temp audio", async () => {
    const log = logFile();
    process.env.FAKE_WHISPER_LOG = log;
    const progress: number[] = [];
    const result = await engineWith().engine.transcribe(pcm(10), { onProgress: (fraction) => progress.push(fraction) });
    expect(result.engine).toBe(ENGINE_NAME);
    expect(result.words[0]).toMatchObject({ text: "I", start: 0.5 });
    expect(result.segments).toHaveLength(2);
    expect(progress.slice(0, 3)).toEqual([0.045, 0.36, 0.72]);
    expect(progress.at(-1)).toBe(1);
    for (let i = 1; i < progress.length; i += 1) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
    const [run] = runs(log);
    expect(run.wav).toBe(true);
    const wav: string = run.args[run.args.indexOf("-f") + 1];
    expect(wav.startsWith(tmpdir())).toBe(true);
    expect(existsSync(wav)).toBe(false);
    expect(existsSync(join(wav, ".."))).toBe(false);
    expect(run.args).toContain("-nfa");
  });

  it("reads again, each on its own and in one run, the stretches of speech the first pass left without words", async () => {
    const log = logFile();
    process.env.FAKE_WHISPER_LOG = log;
    // Speech, 2 s of silence, speech. The stand-in engine's words cover only the first seconds, as whisper does
    // when it folds a repeated attempt into the one before.
    const speech = new Int16Array(pcm(10).buffer.slice(0));
    speech.fill(0, 4 * 16000, 6 * 16000);
    const result = await engineWith().engine.transcribe(Buffer.from(speech.buffer));
    const [whole, again] = runs(log);
    expect(runs(log)).toHaveLength(2);
    expect(whole.args.filter((arg: string) => arg === "-f")).toHaveLength(1);
    const files = again.args.filter((arg: string) => arg === "-f").length;
    expect(files).toBeGreaterThanOrEqual(1);
    expect(again.args.filter((arg: string) => arg === "-of")).toHaveLength(files);
    expect(result.words.some((word) => word.start >= 5.8)).toBe(true);
    for (let i = 1; i < result.words.length; i += 1) expect(result.words[i].start).toBeGreaterThanOrEqual(result.words[i - 1].start);
  });

  it("does not read again speech the first pass covered", () => {
    const words = [{ text: "a", start: 0, end: 0.9 }, { text: "b", start: 1.0, end: 2.0 }];
    expect(longestBare(words, { start: 0, end: 2 })).toBeCloseTo(0.1, 5);
    expect(longestBare(words, { start: 0, end: 3 })).toBeCloseTo(1, 5);
    expect(longestBare([], { start: 1, end: 2.5 })).toBeCloseTo(1.5, 5);
  });

  it("refuses with a next step: no engine, no model, no audio", async () => {
    await expect(engineWith({ cli: null }).engine.transcribe(pcm(1))).rejects.toMatchObject({ code: "engine-missing" });
    await expect(engineWith({ model: false }).engine.transcribe(pcm(1))).rejects.toMatchObject({ code: "model-missing", message: expect.stringMatching(/still downloading/) });
    await expect(engineWith().engine.transcribe(Buffer.alloc(0))).rejects.toMatchObject({ code: "audio-empty" });
  });

  it("explains a crash", async () => {
    process.env.FAKE_WHISPER_MODE = "crash";
    const error = await engineWith().engine.transcribe(pcm(1)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SpeechError);
    expect((error as SpeechError).code).toBe("crashed");
    expect((error as SpeechError).message).toMatch(/stopped unexpectedly \(exit 3\): error: failed to allocate buffer/);
    process.env.FAKE_WHISPER_MODE = "nojson";
    await expect(engineWith().engine.transcribe(pcm(1))).rejects.toMatchObject({ code: "crashed", message: expect.stringMatching(/without a transcript/) });
  });

  it("runs one job at a time", async () => {
    const log = logFile();
    process.env.FAKE_WHISPER_LOG = log;
    const { engine } = engineWith();
    const order: string[] = [];
    await Promise.all([
      engine.transcribe(pcm(1)).then(() => order.push("a")),
      engine.transcribe(pcm(1)).then(() => order.push("b")),
      engine.transcribe(Buffer.alloc(0)).catch(() => order.push("empty")),
      engine.transcribe(pcm(1)).then(() => order.push("c")),
    ]);
    expect(order).toEqual(["a", "b", "empty", "c"]);
    const [first, second] = runs(log);
    // The second started after the first had finished (its 3 × 20 ms of progress).
    expect(second.at - first.at).toBeGreaterThanOrEqual(50);
  });

  it("cancel kills the process and cleans up", async () => {
    const log = logFile();
    process.env.FAKE_WHISPER_LOG = log;
    process.env.FAKE_WHISPER_MODE = "slow";
    const controller = new AbortController();
    const job = engineWith().engine.transcribe(pcm(2), { signal: controller.signal, onProgress: () => controller.abort() });
    await expect(job).rejects.toMatchObject({ code: "cancelled" });
    const [run] = runs(log);
    expect(() => process.kill(run.pid, 0)).toThrow();
    expect(existsSync(run.args[run.args.indexOf("-f") + 1])).toBe(false);
  });
});

// ---------------------------------------------------------------- the real thing, when it is here

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const realCli = findWhisperCli(repoRoot);
const realModelDir = process.env.COBBLE_MODEL_DIR || join(repoRoot, ".cobble/models");
const realModel = existsSync(join(realModelDir, MODEL.name));
const clip = process.env.COBBLE_TEST_AUDIO || join(repoRoot, "eval/runs/p8/clips/five-minutes.mp4");
const ffmpeg = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"].find((path) => existsSync(path));
const missing = [!realCli && "whisper-cli (build it with node scripts/cobble-engine.mjs, or set COBBLE_WHISPER_CLI)", !realModel && `the model in ${realModelDir} (or set COBBLE_MODEL_DIR)`, !existsSync(clip) && `test audio ${clip} (or set COBBLE_TEST_AUDIO)`, !ffmpeg && "ffmpeg"].filter(Boolean);
if (missing.length) console.log(`[speech] skipping the real whisper-cli test: missing ${missing.join(", ")}.`);

describe.skipIf(missing.length > 0)("the real whisper-cli", () => {
  it("transcribes 10 s of speech with word times near the script", async () => {
    const audio = execFileSync(ffmpeg!, ["-loglevel", "error", "-i", clip, "-t", "10", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 64 * 1024 * 1024 });
    const engine = new SpeechEngine({ root: repoRoot });
    const result = await engine.transcribe(audio);
    const text = result.words.map((word) => word.text.toLowerCase()).join(" ");
    console.log(`[speech] real whisper-cli: ${result.words.length} words in ${result.seconds.toFixed(2)} s`);
    expect(text).toContain("camera that fits in my pocket");
    expect(result.words.length).toBeGreaterThan(10);
    if (clip.endsWith("five-minutes.mp4")) {
      // truth.json: sentence 1 at 0.4 s, sentence 2 at 4.963 s.
      expect(Math.abs(result.words[0].start - 0.4)).toBeLessThan(0.35);
      const second = result.words.find((word) => word.text === "The")!;
      expect(Math.abs(second.start - 4.963)).toBeLessThan(0.35);
    }
  }, 120_000);
});
