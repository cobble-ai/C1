import { NoAudioTrackError } from "@openreel/core/media/ffmpeg-fallback";

/**
 * The sound of a clip as 16 kHz mono samples for speech recognition, without ever holding it at the source rate.
 * First mediabunny streams and resamples packet by packet; if it cannot read the file, ffmpeg.wasm writes 16 kHz mono
 * straight out (`-ac 1 -ar 16000`). On the desktop app the native decoder is used as before.
 */
export interface SpeechAudio {
  samples: Float32Array;
  duration: number;
}

export { NoAudioTrackError };

export interface SpeechAudioOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

const aborted = () => new DOMException("Aborted", "AbortError");

export async function loadSpeechAudio(blob: Blob, options: SpeechAudioOptions = {}): Promise<SpeechAudio> {
  const { nativeMediaAvailable } = await import("@openreel/core/media/native-media-bridge");
  if (nativeMediaAvailable()) return loadThroughAudioContext(blob, options);

  const { decodeSpeechSamplesStreaming } = await import("@openreel/core/media/decode-speech-streaming");
  const streamed = await decodeSpeechSamplesStreaming(blob, options);
  if (options.signal?.aborted) throw aborted();
  if (streamed.status === "ok") return { samples: streamed.samples, duration: streamed.duration };
  if (streamed.status === "none") throw new NoAudioTrackError();

  const { getFFmpegFallback, SPEECH_SAMPLE_RATE } = await import("@openreel/core/media/ffmpeg-fallback");
  const samples = await getFFmpegFallback().extractSpeechPcm(blob, 0, {
    onProgress: (progress) => options.onProgress?.(progress.progress),
  });
  if (options.signal?.aborted) throw aborted();
  return { samples, duration: samples.length / SPEECH_SAMPLE_RATE };
}

async function loadThroughAudioContext(blob: Blob, options: SpeechAudioOptions): Promise<SpeechAudio> {
  const [{ loadAudioBuffer }, { audioBufferToWhisperSamples }] = await Promise.all([
    import("../../utils/load-audio-buffer"),
    import("../../utils/whisper-audio"),
  ]);
  const context = new AudioContext();
  try {
    const buffer = await loadAudioBuffer(context, blob, { onProgress: (p) => options.onProgress?.(p.progress) });
    if (!buffer) throw new Error("The sound of this clip could not be read.");
    return { samples: audioBufferToWhisperSamples(buffer), duration: buffer.duration };
  } finally {
    void context.close().catch(() => undefined);
  }
}

/**
 * Float samples as 16-bit PCM, a slice at a time with a pause between slices so a long clip never holds the page for
 * more than a few milliseconds.
 */
export async function toInt16Pcm(samples: Float32Array, signal?: AbortSignal, slice = 1 << 20): Promise<Int16Array> {
  const out = new Int16Array(samples.length);
  for (let from = 0; from < samples.length; from += slice) {
    if (signal?.aborted) throw aborted();
    const to = Math.min(samples.length, from + slice);
    for (let i = from; i < to; i++) {
      const value = samples[i];
      const clamped = value > 1 ? 1 : value < -1 ? -1 : value;
      out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    if (to < samples.length) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return out;
}
