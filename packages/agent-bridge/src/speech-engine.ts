import { dropSilentWords, frameLevels, snapEnds, snapStarts, speechSpans } from "./word-onsets";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, createReadStream, createWriteStream, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * The on-device speech engine: whisper.cpp's command-line program, run by the
 * companion on this computer with Metal. Audio is written to a private temp
 * folder, read by the program, and deleted. Nothing is sent anywhere. The only
 * download is the model file, once, into <root>/.cobble/models/.
 */

export const WHISPER_VERSION = "1.9.6";
export const ENGINE_NAME = `whisper.cpp ${WHISPER_VERSION}`;
export const ENGINE_DIR = `whisper.cpp-${WHISPER_VERSION}`;

export interface ModelSpec {
  name: string;
  url: string;
  bytes: number;
  sha1: string;
}

export const MODEL: ModelSpec = {
  name: "ggml-large-v3-turbo-q5_0.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
  bytes: 574_041_195,
  sha1: "e050f7970618a659205450ad97eb95a18d69c9ee",
};

export const SAMPLE_RATE = 16_000;
/** About two and a half hours of 16 kHz, 16-bit mono. */
export const MAX_AUDIO_SECONDS = 2.5 * 60 * 60;
export const MAX_PCM_BYTES = MAX_AUDIO_SECONDS * SAMPLE_RATE * 2;
/** Shorter than this is not speech worth running the model for. */
const MIN_AUDIO_SECONDS = 0.1;

export interface Word {
  text: string;
  start: number;
  end: number;
}
export interface Segment {
  text: string;
  start: number;
  end: number;
}
export interface Transcript {
  words: Word[];
  segments: Segment[];
}

export class SpeechError extends Error {
  constructor(
    message: string,
    readonly code: "engine-missing" | "model-missing" | "audio-empty" | "audio-too-long" | "crashed" | "cancelled" | "busy",
  ) {
    super(message);
    this.name = "SpeechError";
  }
}

// ---------------------------------------------------------------- finding it

function executable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** COBBLE_WHISPER_CLI, then the one `pnpm cobble` built, then whisper-cli on PATH. */
export function findWhisperCli(root: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const named = env.COBBLE_WHISPER_CLI;
  if (named) return executable(named) ? named : null;
  const built = join(root, ".cobble", "engine", ENGINE_DIR, "build", "bin", "whisper-cli");
  if (executable(built)) return built;
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "whisper-cli");
    if (executable(candidate)) return candidate;
  }
  return null;
}

export function modelDir(root: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.COBBLE_MODEL_DIR || join(root, ".cobble", "models");
}

// ---------------------------------------------------------------- words

interface WhisperToken {
  text: string;
  offsets: { from: number; to: number };
  t_dtw?: number;
}
interface WhisperSegment {
  text: string;
  offsets: { from: number; to: number };
  tokens?: WhisperToken[];
}

const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "").length;

/**
 * Words from whisper-cli's `-ojf` JSON. A token's start is its DTW time
 * (`t_dtw`, in 10 ms steps). A token that begins with a space starts a new
 * word; any other token continues the word before it. Control tokens ("[_BEG_]",
 * "[_TT_250]") are skipped. A word ends where the next begins, but no later than
 * a length-based cap, so a pause after it is not counted as speech.
 */
export function wordsFromWhisperJson(json: unknown, audioSeconds = Infinity): Transcript {
  const segmentsIn = ((json as { transcription?: WhisperSegment[] } | null)?.transcription ?? []) as WhisperSegment[];
  const segments: Segment[] = [];
  const starts: { text: string; start: number }[] = [];
  for (const segment of segmentsIn) {
    const text = (segment.text ?? "").trim();
    if (text) segments.push({ text, start: segment.offsets.from / 1000, end: Math.min(segment.offsets.to / 1000, audioSeconds) });
    let current: { text: string; start: number } | null = null;
    for (const token of segment.tokens ?? []) {
      if (token.text.startsWith("[_")) continue;
      const dtw = typeof token.t_dtw === "number" && token.t_dtw >= 0 ? token.t_dtw * 10 : token.offsets.from;
      const start = dtw / 1000;
      if (token.text.startsWith(" ") || !current) {
        current = { text: token.text.trimStart(), start };
        starts.push(current);
      } else current.text += token.text;
    }
  }
  const words: Word[] = [];
  let last = 0;
  for (let i = 0; i < starts.length; i += 1) {
    const { text, start: raw } = starts[i];
    if (!text.trim() || letters(text) === 0) {
      // Punctuation alone: stick it to the word before.
      if (words.length) words[words.length - 1].text += text.trim();
      continue;
    }
    const start = Math.min(Math.max(raw, last), audioSeconds);
    const next = starts.slice(i + 1).find((word) => letters(word.text) > 0);
    const cap = start + Math.min(1.2, 0.2 + 0.07 * letters(text));
    let end = Math.min(cap, next ? Math.max(next.start, start) : Infinity, audioSeconds);
    if (end - start < 0.02) end = Math.min(start + 0.02, next ? Math.max(next.start, start + 0.02) : start + 0.02);
    words.push({ text: text.trim(), start: round(start), end: round(end) });
    last = start;
  }
  return { words, segments };
}

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

// ---------------------------------------------------------------- the model download

export interface DownloadState {
  downloading: boolean;
  received: number;
  total: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
  problem?: string;
}

/**
 * One background download of the model, resumable: bytes go to `<name>.part`,
 * a later start asks for the rest with Range, and the finished file is checked
 * against its SHA-1 before it takes the real name.
 */
export class ModelDownload {
  private running: Promise<void> | null = null;
  private received = 0;
  private startedAt = 0;
  private startedFrom = 0;
  private problem: string | undefined;
  private abort: AbortController | null = null;

  constructor(
    private readonly spec: ModelSpec,
    private readonly dir: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get file(): string {
    return join(this.dir, this.spec.name);
  }
  get partFile(): string {
    return `${this.file}.part`;
  }

  present(): boolean {
    try {
      return statSync(this.file).size === this.spec.bytes;
    } catch {
      return false;
    }
  }

  state(): DownloadState {
    const downloading = this.running !== null;
    let received = this.present() ? this.spec.bytes : this.received;
    if (!downloading && !this.present()) {
      try {
        received = statSync(this.partFile).size;
      } catch {
        received = 0;
      }
    }
    const elapsed = (Date.now() - this.startedAt) / 1000;
    const bytesPerSecond = downloading && elapsed > 0.5 ? Math.round((this.received - this.startedFrom) / elapsed) : 0;
    const etaSeconds = downloading && bytesPerSecond > 0 ? Math.ceil((this.spec.bytes - received) / bytesPerSecond) : null;
    return { downloading, received, total: this.spec.bytes, bytesPerSecond, etaSeconds, ...(this.problem ? { problem: this.problem } : {}) };
  }

  /** Starts it if the model is missing and nothing is downloading. Resolves when this download ends. */
  start(): Promise<void> {
    if (this.present()) return Promise.resolve();
    if (this.running) return this.running;
    this.problem = undefined;
    this.running = this.run()
      .catch((error: unknown) => {
        this.problem = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        this.running = null;
        this.abort = null;
      });
    return this.running;
  }

  stop(): void {
    this.abort?.abort();
  }

  private async run(): Promise<void> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    let have = 0;
    try {
      have = statSync(this.partFile).size;
    } catch {
      have = 0;
    }
    if (have > this.spec.bytes) {
      rmSync(this.partFile, { force: true });
      have = 0;
    }
    this.abort = new AbortController();
    this.received = have;
    this.startedFrom = have;
    this.startedAt = Date.now();
    if (have < this.spec.bytes) {
      let response: Response;
      try {
        response = await this.fetchImpl(this.spec.url, {
          headers: have > 0 ? { range: `bytes=${have}-` } : {},
          signal: this.abort.signal,
          redirect: "follow",
        });
      } catch {
        throw new Error("The speech model could not be downloaded: no connection. Check the internet connection and press Prepare again; it carries on where it stopped.");
      }
      if (response.status === 416 && have > 0) {
        // The server says we already have it all (or the part is wrong). Check it below.
      } else if (response.status !== 200 && response.status !== 206) {
        throw new Error(`The speech model could not be downloaded (the server answered ${response.status}). Try again later.`);
      } else {
        const resumed = response.status === 206;
        if (!resumed) {
          have = 0;
          this.received = 0;
          this.startedFrom = 0;
        }
        if (!response.body) throw new Error("The speech model could not be downloaded: the server sent nothing. Try again.");
        const out = createWriteStream(this.partFile, { flags: resumed ? "a" : "w", mode: 0o600 });
        const body = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>);
        body.on("data", (chunk: Buffer) => {
          this.received += chunk.length;
        });
        try {
          await pipeline(body, out);
        } catch {
          throw new Error("The speech model download stopped part way. Press Prepare again; it carries on where it stopped.");
        }
      }
    }
    const size = statSync(this.partFile).size;
    const sha1 = await hashFile(this.partFile);
    if (size !== this.spec.bytes || sha1 !== this.spec.sha1) {
      rmSync(this.partFile, { force: true });
      this.received = 0;
      throw new Error("The downloaded speech model was damaged, so it was deleted. Press Prepare to download it again.");
    }
    renameSync(this.partFile, this.file);
    this.received = this.spec.bytes;
  }
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha1");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

// ---------------------------------------------------------------- the engine

export interface SpeechStatus {
  ready: boolean;
  engine: string | null;
  model: {
    name: string;
    bytes: number;
    present: boolean;
    downloading: boolean;
    received: number;
    total: number;
    bytesPerSecond: number;
    etaSeconds: number | null;
  };
  problem?: string;
}

export interface TranscribeOptions {
  language?: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface TranscribeResult extends Transcript {
  /** Engine wall time, in seconds. */
  seconds: number;
  engine: string;
}

/** A WAV header in front of 16 kHz, 16-bit, mono PCM. */
export function wavFile(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** The flags that measured best: word times from DTW (needs -nfa), no carried-over context, no VAD. */
export function whisperArgs(model: string, wav: string | string[], outBase: string | string[], language: string): string[] {
  // One run for many files: the model loads once, and each file gets its own -of, by position.
  const wavs = Array.isArray(wav) ? wav : [wav];
  const outs = Array.isArray(outBase) ? outBase : [outBase];
  return ["-m", model, ...wavs.flatMap((file) => ["-f", file]), "-l", language, "-ojf", ...outs.flatMap((file) => ["-of", file]), "-np", "-pp", "-mc", "0", "-nfa", "-dtw", "large.v3.turbo"];
}

const LANGUAGE = /^(auto|[a-z]{2,3})$/;

/** The longest part of a stretch of speech, in seconds, with no word over it. */
export function longestBare(words: readonly Word[], span: { start: number; end: number }): number {
  let at = span.start;
  let longest = 0;
  for (const word of [...words].sort((x, y) => x.start - y.start)) {
    if (word.end <= at || word.start >= span.end) continue;
    longest = Math.max(longest, Math.min(word.start, span.end) - at);
    at = Math.max(at, word.end);
  }
  return Math.max(longest, span.end - at, 0);
}

export class SpeechEngine {
  readonly download: ModelDownload;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly cli: () => string | null;
  private readonly spec: ModelSpec;
  private readonly engineMissing: string;

  /** `engineMissing`: what to say when whisper.cpp isn't here. The one-file bridge has no `pnpm cobble` to point at. */
  constructor(options: { root: string; env?: NodeJS.ProcessEnv; model?: ModelSpec; fetchImpl?: typeof fetch; whisperCli?: string | null; engineMissing?: string }) {
    const env = options.env ?? process.env;
    this.engineMissing = options.engineMissing ?? "The on-device speech engine is not set up. Run pnpm cobble again in Terminal to set it up; until then the browser transcribes.";
    this.spec = options.model ?? MODEL;
    this.download = new ModelDownload(this.spec, modelDir(options.root, env), options.fetchImpl);
    this.cli = options.whisperCli !== undefined ? () => options.whisperCli ?? null : () => findWhisperCli(options.root, env);
  }

  status(): SpeechStatus {
    const cli = this.cli();
    const present = this.download.present();
    const state = this.download.state();
    let problem: string | undefined;
    if (!cli) problem = this.engineMissing;
    else if (state.problem) problem = state.problem;
    else if (!present && !state.downloading) problem = `The speech model is not downloaded yet (${Math.round(this.spec.bytes / 1e6)} MB, once). It downloads by itself when the editor opens.`;
    return {
      ready: Boolean(cli) && present,
      engine: cli ? ENGINE_NAME : null,
      model: {
        name: this.spec.name,
        bytes: this.spec.bytes,
        present,
        downloading: state.downloading,
        received: state.received,
        total: state.total,
        bytesPerSecond: state.bytesPerSecond,
        etaSeconds: state.etaSeconds,
      },
      ...(problem ? { problem } : {}),
    };
  }

  /** Starts the model download if it is missing. Does not wait for it. */
  prepare(): SpeechStatus {
    if (!this.download.present()) void this.download.start();
    return this.status();
  }

  /** One job at a time: later calls wait for earlier ones. */
  transcribe(pcm: Buffer, options: TranscribeOptions = {}): Promise<TranscribeResult> {
    const job = this.queue.then(() => this.run(pcm, options));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async run(pcm: Buffer, options: TranscribeOptions): Promise<TranscribeResult> {
    if (options.signal?.aborted) throw new SpeechError("Cancelled.", "cancelled");
    const cli = this.cli();
    if (!cli) throw new SpeechError(this.engineMissing, "engine-missing");
    if (!this.download.present()) throw new SpeechError("The speech model is still downloading. Transcription starts by itself when it is ready.", "model-missing");
    const seconds = pcm.length / 2 / SAMPLE_RATE;
    if (pcm.length < MIN_AUDIO_SECONDS * SAMPLE_RATE * 2) throw new SpeechError("There is no audio to transcribe. Check the clip has sound.", "audio-empty");
    if (pcm.length > MAX_PCM_BYTES) throw new SpeechError("The audio is longer than two and a half hours. Split it and transcribe the parts.", "audio-too-long");
    const language = options.language && LANGUAGE.test(options.language) ? options.language : "en";
    const even = pcm.length % 2 === 0 ? pcm : pcm.subarray(0, pcm.length - 1);

    const samples = even.byteOffset % 2 === 0
      ? new Int16Array(even.buffer, even.byteOffset, even.length / 2)
      : new Int16Array(new Uint8Array(even).buffer);
    const levels = frameLevels(samples, SAMPLE_RATE);
    const dir = await mkdtemp(join(tmpdir(), "cobble-speech-"));
    const started = Date.now();
    try {
      // Pass 1: the whole clip in one go (fast: the model reads 30 s at a time).
      const whole = { start: 0, end: seconds };
      const first = await this.pass(cli, dir, "all", even, [whole], language, options, 0, 0.9);
      // Pass 2: whisper folds a repeated attempt into the one before it, so stretches of speech that pass 1 left
      // without words (a second take, a false start) are read again, each on its own (word-onsets.ts speechSpans).
      // Clean speech has none, and costs nothing more.
      // A folded attempt leaves sound with no words over it: 0.85 s or more on the retakes shoot. Ordinary speech
      // leaves only short gaps between estimated word ends, so it is not read again.
      const inner = (span: { start: number; end: number }) => ({ start: span.start + 0.15, end: span.end - 0.15 });
      const missed = speechSpans(levels).filter((span) => longestBare(first.words, inner(span)) >= 0.5);
      if (process.env.COBBLE_SPEECH_DEBUG) console.error(`speech: pass 1 ${((Date.now() - started) / 1000).toFixed(1)} s, ${missed.length} stretches read again`);
      let transcript = first;
      if (missed.length) {
        const again = await this.pass(cli, dir, "again", even, missed, language, options, 0.9, 0.99);
        const inside = (t: number) => missed.some((span) => t >= span.start && t < span.end);
        transcript = {
          words: [...first.words.filter((word) => !inside(word.start)), ...again.words].sort((x, y) => x.start - y.start),
          segments: [...first.segments.filter((segment) => !inside(segment.start)), ...again.segments].sort((x, y) => x.start - y.start),
        };
      }
      options.onProgress?.(1);
      // DTW starts come late and ends run on; move each to where its sound begins and ends (word-onsets.ts).
      const words = snapEnds(snapStarts(dropSilentWords(transcript.words, levels), levels), levels);
      return { ...transcript, words, seconds: (Date.now() - started) / 1000, engine: ENGINE_NAME };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** One whisper-cli run over `spans` of the audio, one file each, with the words put back at clip time. */
  private async pass(
    cli: string,
    dir: string,
    name: string,
    pcm: Buffer,
    spans: { start: number; end: number }[],
    language: string,
    options: TranscribeOptions,
    from: number,
    to: number,
  ): Promise<Transcript> {
    const wavs: string[] = [];
    const outs: string[] = [];
    const total = pcm.length / 2 / SAMPLE_RATE;
    for (const [i, span] of spans.entries()) {
      const whole = span.start <= 0 && span.end >= total;
      const part = whole ? pcm : pcm.subarray(Math.floor(span.start * SAMPLE_RATE) * 2, Math.min(pcm.length, Math.ceil(span.end * SAMPLE_RATE) * 2));
      wavs.push(join(dir, `${name}-${String(i).padStart(4, "0")}.wav`));
      outs.push(join(dir, `${name}-${String(i).padStart(4, "0")}`));
      await writeFile(wavs[i], wavFile(part), { mode: 0o600 });
    }
    const progress = options.onProgress;
    await this.runChild(cli, whisperArgs(this.download.file, wavs, outs, language), {
      ...options,
      onProgress: progress && ((fraction) => progress(+(from + (to - from) * fraction).toFixed(4))),
    }, spans.map((span) => span.end - span.start));
    const transcript: Transcript = { words: [], segments: [] };
    for (const [i, span] of spans.entries()) {
      let json: unknown;
      try {
        json = JSON.parse(await readFile(`${outs[i]}.json`, "utf8"));
      } catch {
        throw new SpeechError("The speech engine stopped without a transcript. Press Retry. If it happens again, run node scripts/cobble-engine.mjs in Terminal.", "crashed");
      }
      const part = wordsFromWhisperJson(json, span.end - span.start);
      for (const word of part.words) transcript.words.push({ ...word, start: round(word.start + span.start), end: round(word.end + span.start) });
      for (const segment of part.segments) transcript.segments.push({ ...segment, start: round(segment.start + span.start), end: round(segment.end + span.start) });
    }
    return transcript;
  }

  /** `lengths`: seconds of each input file, in order, so progress runs once from 0 to 1 across them all. */
  private runChild(cli: string, args: string[], options: TranscribeOptions, lengths: number[] = [1]): Promise<void> {
    return new Promise((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new SpeechError("Cancelled.", "cancelled"));
        return;
      }
      let child: ChildProcess;
      try {
        child = spawn(cli, args, { stdio: ["ignore", "ignore", "pipe"] });
      } catch {
        reject(new SpeechError("The speech engine could not be started. Rebuild it with node scripts/cobble-engine.mjs.", "crashed"));
        return;
      }
      let cancelled = false;
      const cancel = () => {
        cancelled = true;
        child.kill("SIGKILL");
      };
      options.signal?.addEventListener("abort", cancel, { once: true });
      // Cancelled while the audio was being written: the listener above will never fire.
      if (options.signal?.aborted) cancel();
      let tail = "";
      let lastFraction = -1;
      // whisper-cli reports each file from 0 to 100%; a drop means the next file began.
      const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
      let file = 0;
      let done = 0;
      let lastPercent = -1;
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        tail = (tail + chunk).slice(-4000);
        for (const match of chunk.matchAll(/progress\s*=\s*(\d+)%/g)) {
          const percent = Number(match[1]);
          if (percent < lastPercent && file < lengths.length - 1) {
            done += lengths[file];
            file += 1;
          }
          lastPercent = percent;
          // 1 is sent once the transcript is read.
          const fraction = Math.min(0.99, +((done + (lengths[file] ?? 0) * (percent / 100)) / total).toFixed(4));
          if (fraction > lastFraction) {
            lastFraction = fraction;
            options.onProgress?.(fraction);
          }
        }
      });
      child.on("error", () => {
        options.signal?.removeEventListener("abort", cancel);
        reject(new SpeechError("The speech engine could not be started. Rebuild it with node scripts/cobble-engine.mjs.", "crashed"));
      });
      child.on("close", (code, signal) => {
        options.signal?.removeEventListener("abort", cancel);
        if (cancelled) reject(new SpeechError("Cancelled.", "cancelled"));
        else if (code === 0) resolve();
        else {
          const why = /error[^\n]*/i.exec(tail)?.[0]?.slice(0, 200);
          reject(new SpeechError(`The speech engine stopped unexpectedly (${signal ?? `exit ${code}`})${why ? `: ${why}` : ""}. Try again; if it keeps happening, rebuild it with node scripts/cobble-engine.mjs.`, "crashed"));
        }
      });
    });
  }
}
