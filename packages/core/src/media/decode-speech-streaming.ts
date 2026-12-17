import { nativeMediaAvailable } from "./native-media-bridge";

/**
 * The sound of one track as 16 kHz mono samples, the form speech recognition reads, streamed through mediabunny.
 *
 * Each decoded packet is mixed down and resampled into one preallocated 16 kHz buffer, then closed. Nothing at the
 * source rate is ever held whole: for a 30-minute 48 kHz stereo clip the only large allocation is the 115 MB output,
 * where the old route (ffmpeg.wasm 48 kHz stereo float WAV, then decodeAudioData, then a 16 kHz copy) held the file,
 * a 690 MB WAV, a 690 MB AudioBuffer and the copy at once, and crashed the tab.
 *
 * `none` means the file has no audio track; `unsupported` means use the ffmpeg route.
 */
export type SpeechDecodeResult =
  | { status: "ok"; samples: Float32Array; duration: number }
  | { status: "none" }
  | { status: "unsupported" };

export const SPEECH_RATE = 16_000;
/** Longest sound decoded (4 hours is 920 MB of samples; longer clips are refused before anything is allocated). */
export const MAX_SPEECH_SECONDS = 4 * 3600;

/**
 * Mixes packets down to mono and resamples them (linear) into one 16 kHz buffer as they arrive. The last sample of a
 * packet is kept, so output samples that fall between two packets are still interpolated.
 */
export class SpeechResampler {
  readonly output: Float32Array;
  /** Next output index not yet written. */
  private next = 0;
  private lastValue = 0;
  private lastTime = -Infinity;
  /** Reused for every packet's mix-down, so decoding leaves no garbage behind it. */
  private scratch = new Float32Array(0);
  written = 0;

  constructor(seconds: number) {
    this.output = new Float32Array(Math.max(0, Math.ceil(seconds * SPEECH_RATE)));
  }

  /**
   * Add one packet. `planes` holds one Float32Array per channel, all `frames` long, starting at `timestamp` seconds
   * at `rate` frames per second.
   */
  push(planes: readonly Float32Array[], frames: number, rate: number, timestamp: number): void {
    if (frames <= 0 || planes.length === 0) return;
    const channels = planes.length;
    if (channels > 1 && this.scratch.length < frames) this.scratch = new Float32Array(frames);
    const mono = channels === 1 ? planes[0] : this.scratch;
    if (channels > 1) {
      mono.fill(0, 0, frames);
      for (let c = 0; c < channels; c++) {
        const plane = planes[c];
        for (let i = 0; i < frames; i++) mono[i] += plane[i];
      }
      for (let i = 0; i < frames; i++) mono[i] /= channels;
    }
    const out = this.output;
    // The previous packet's last sample stands at position -1 when this packet follows it closely.
    const joined = Math.abs(this.lastTime + 1 / rate - timestamp) < 2 / rate;
    let j = Math.max(this.next, Math.ceil((timestamp - (joined ? 1 / rate : 0)) * SPEECH_RATE - 1e-9));
    for (; j < out.length; j++) {
      const position = (j / SPEECH_RATE - timestamp) * rate;
      if (position > frames - 1) break;
      if (position < 0) {
        out[j] = joined ? this.lastValue + (mono[0] - this.lastValue) * (position + 1) : mono[0];
        continue;
      }
      const left = Math.floor(position);
      const right = Math.min(frames - 1, left + 1);
      out[j] = mono[left] + (mono[right] - mono[left]) * (position - left);
    }
    this.next = Math.max(this.next, j);
    this.written = Math.max(this.written, this.next);
    this.lastValue = mono[frames - 1];
    this.lastTime = timestamp + (frames - 1) / rate;
  }
}

const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function decodeSpeechSamplesStreaming(
  file: File | Blob,
  options: { audioTrackIndex?: number; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<SpeechDecodeResult> {
  if (nativeMediaAvailable()) return { status: "unsupported" };
  let input: { [Symbol.dispose]?: () => void } | null = null;
  try {
    const { Input, ALL_FORMATS, BlobSource, AudioSampleSink } = await import("mediabunny");
    const opened = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    input = opened as unknown as { [Symbol.dispose]?: () => void };
    const tracks = await opened.getAudioTracks();
    if (tracks.length === 0) {
      // A file mediabunny can read whose only tracks are pictures has no sound. One it cannot read goes to ffmpeg.
      const video = await opened.getVideoTracks().catch(() => []);
      return video.length > 0 ? { status: "none" } : { status: "unsupported" };
    }
    const track = tracks[options.audioTrackIndex ?? 0];
    if (!track || track.numberOfChannels < 1) return { status: "unsupported" };
    if (!(await track.canDecode())) return { status: "unsupported" };
    const duration = await track.computeDuration();
    if (!(duration > 0) || duration > MAX_SPEECH_SECONDS) return { status: "unsupported" };

    const resampler = new SpeechResampler(duration);
    const sink = new AudioSampleSink(track);
    let planes: Float32Array[] = [];
    let views: Float32Array[] = [];
    let sliceStart = performance.now();
    for await (const sample of sink.samples()) {
      try {
        if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const frames = sample.numberOfFrames;
        const channels = sample.numberOfChannels;
        if (planes.length !== channels || planes[0].length < frames) {
          planes = Array.from({ length: channels }, () => new Float32Array(frames));
          views = [];
        }
        if (views.length !== channels || views[0].length !== frames) views = planes.map((plane) => plane.subarray(0, frames));
        for (let c = 0; c < channels; c++) sample.copyTo(views[c], { planeIndex: c, format: "f32-planar" });
        resampler.push(views, frames, sample.sampleRate, sample.timestamp);
      } finally {
        sample.close();
      }
      // Keep the page responsive: hand control back about every 30 ms of work.
      if (performance.now() - sliceStart > 30) {
        options.onProgress?.(Math.min(1, resampler.written / Math.max(1, resampler.output.length)));
        await yieldToPage();
        sliceStart = performance.now();
      }
    }
    if (resampler.written === 0) return { status: "unsupported" };
    options.onProgress?.(1);
    return { status: "ok", samples: resampler.output, duration };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { status: "unsupported" };
  } finally {
    try {
      input?.[Symbol.dispose]?.();
    } catch {
      // Closing is best effort.
    }
  }
}
