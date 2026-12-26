/**
 * Progress and failures in plain words: how far along, how long is left (from the rate actually measured, never a
 * guess made up front), and what to do when something goes wrong.
 */

import { hostedEditor } from "../hosted";
import { isDiskFull } from "../plain-errors";

/** Measures how fast a value (a fraction, or bytes) grows, over the last few seconds. */
export class RateMeter {
  private samples: Array<{ t: number; v: number }> = [];

  constructor(
    private readonly windowMs = 8_000,
    /** No estimate until this long has been measured: the first moments are rarely typical. */
    private readonly warmupMs = 1_500,
  ) {}

  reset(): void {
    this.samples = [];
  }

  add(value: number, now: number): void {
    const last = this.samples[this.samples.length - 1];
    if (last && value < last.v) this.samples = [];
    this.samples.push({ t: now, v: value });
    while (this.samples.length > 2 && now - this.samples[0].t > this.windowMs) this.samples.shift();
  }

  /** Units a second, or null until there is enough to go by. */
  rate(): number | null {
    if (this.samples.length < 2) return null;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const span = last.t - first.t;
    if (span < this.warmupMs || last.v <= first.v) return null;
    return ((last.v - first.v) / span) * 1000;
  }

  /** Seconds until the value reaches `total`, or null. */
  remaining(total: number): number | null {
    const rate = this.rate();
    const last = this.samples[this.samples.length - 1];
    if (rate === null || !last) return null;
    return Math.max(0, (total - last.v) / rate);
  }
}

/** "about 25 s", "about 3 min", "about 1 h 10 min". */
export function aboutTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 10) return `about ${Math.max(1, Math.round(seconds))} s`;
  if (seconds < 60) return `about ${Math.round(seconds / 5) * 5} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `about ${hours} h ${rest} min` : `about ${hours} h`;
}

export const megabytes = (bytes: number): number => Math.round(bytes / 1_000_000);

const percent = (fraction: number) => `${Math.min(100, Math.max(0, Math.floor(fraction * 100)))}%`;

export function transcribingMessage(name: string, fraction: number, remaining: number | null): string {
  const left = remaining === null ? "" : `, ${aboutTime(remaining)} left`;
  return `Transcribing ${name}: ${percent(fraction)}${left}`;
}

export const readingSoundMessage = (name: string, fraction: number | null): string =>
  fraction === null ? `Reading the sound of ${name}` : `Reading the sound of ${name}: ${percent(fraction)}`;

/** "Getting the speech model ready: 210 of 547 MB, about 20 s". */
export function modelMessage(received: number, total: number, remaining: number | null, lead = "Getting the speech model ready"): string {
  if (!(total > 0)) return `${lead}…`;
  const left = remaining === null ? "" : `, ${aboutTime(remaining)}`;
  return `${lead}: ${megabytes(received)} of ${megabytes(total)} MB${left}`;
}

/** A failure that is already written for the person. */
export class PlainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlainError";
  }
}

export const NO_SOUND = "This clip has no sound, so there is nothing to transcribe.";
export const OFFLINE = "This footage is offline. Relink it, then try again.";

const hosted = (): boolean => typeof window !== "undefined" && hostedEditor();

/** Any failure as one or two plain sentences that say what to do next. No stack traces, codes or library names. */
export function plainTranscribeError(error: unknown): string {
  if (error instanceof PlainError) return error.message;
  const name = typeof (error as { name?: unknown } | null)?.name === "string" ? (error as { name: string }).name : "";
  const code = (error as { code?: unknown } | null)?.code;
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (code === "no-audio" || name === "NoAudioTrackError" || /no (decodable )?audio|no sound|matches no streams|does not contain any stream/i.test(text)) {
    return NO_SOUND;
  }
  if (isDiskFull(error)) {
    return "There is not enough storage space for the speech model. Free some disk space, then try again.";
  }
  if (name === "RangeError" || /out of memory|allocation failed|array buffer allocation|memory access out of bounds|OOM/i.test(text)) {
    return hosted()
      ? "This clip is too long to transcribe in the browser. Start the bridge so this computer can do it, then try again."
      : "This clip is too long to transcribe in the browser. Start Cobble with pnpm cobble so it can transcribe on this computer, then try again.";
  }
  if (/fetch|network|download|load failed|failed to load|ERR_|offline|connection/i.test(text)) {
    return "The speech model could not be downloaded. Check your internet connection, then try again.";
  }
  if (/decode|could not be read|unsupported|codec|invalid data|demux/i.test(text)) {
    return "The sound of this clip could not be read. Try converting it to MP4 or WAV, then try again.";
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "There is no internet, and the speech model isn't on this computer yet. Go online once, then try again.";
  }
  return "Transcription stopped before it finished. Try again.";
}
