import { nativeMediaAvailable, extractAudioWavViaNative } from "./native-media-bridge";
import { decodeAudioBufferStreaming } from "./decode-audio-streaming";

interface ExtractAudioProgressOptions {
  onProgress?: (progress: { phase?: string; progress: number }) => void;
  /** Output channels (default 2; the browser keeps a mono source mono). A 5.1 sequence asks for the source's own channels, up to 6. */
  channels?: number;
  /** Silence is added at the end up to this length: a file's sound can stop a little before its picture. Browser only. */
  minSeconds?: number;
}

/** What ffmpeg writes on the other routes: 48 kHz 32-bit float samples. */
const WAV_RATE = 48_000;
const WAV_BLOCK_FRAMES = 1 << 16;

/** A 32-bit float WAV of the buffer, written in blocks so no second full copy is held in one array. */
function floatWavBlob(buffer: AudioBuffer, minSeconds = 0): Blob {
  const { numberOfChannels: channels, sampleRate } = buffer;
  const length = Math.max(buffer.length, Math.ceil(minSeconds * sampleRate - 1e-6));
  const dataBytes = length * channels * 4;
  const header = new DataView(new ArrayBuffer(44));
  const ascii = (at: number, text: string) => [...text].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF"); header.setUint32(4, 36 + dataBytes, true); ascii(8, "WAVE");
  ascii(12, "fmt "); header.setUint32(16, 16, true); header.setUint16(20, 3, true); // 3 = IEEE float
  header.setUint16(22, channels, true); header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * channels * 4, true); header.setUint16(32, channels * 4, true); header.setUint16(34, 32, true);
  ascii(36, "data"); header.setUint32(40, dataBytes, true);
  const planes = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  const parts: BlobPart[] = [header.buffer as ArrayBuffer];
  for (let start = 0; start < length; start += WAV_BLOCK_FRAMES) {
    const frames = Math.min(WAV_BLOCK_FRAMES, length - start);
    const block = new Float32Array(frames * channels);
    for (let c = 0; c < channels; c++) {
      const plane = planes[c];
      for (let i = 0; i < frames; i++) block[i * channels + c] = plane[start + i] ?? 0;
    }
    parts.push(block.buffer as ArrayBuffer);
  }
  return new Blob(parts, { type: "audio/wav" });
}

/** The track through the browser's own decoder, or null when it cannot decode it. */
async function extractWithBrowser(file: File | Blob, audioTrackIndex: number, asked?: number, minSeconds?: number): Promise<Blob | null> {
  if (typeof OfflineAudioContext === "undefined") return null;
  const decoded = await decodeAudioBufferStreaming(new OfflineAudioContext(1, 1, WAV_RATE), file, audioTrackIndex, 32);
  if (decoded.status !== "ok") return null;
  const { buffer } = decoded;
  // Mono stays mono: the mixer's centred pan plays a mono source 3 dB down on each side. The same sound written to two
  // channels would come out 3 dB louder than the browser's own decode of the file.
  const channels = asked ?? Math.min(2, buffer.numberOfChannels);
  if (buffer.sampleRate === WAV_RATE && buffer.numberOfChannels === channels) return floatWavBlob(buffer, minSeconds);
  // Another rate or channel count: the browser resamples and mixes (5.1 down to stereo).
  const context = new OfflineAudioContext(channels, Math.max(1, Math.ceil(buffer.duration * WAV_RATE)), WAV_RATE);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  return floatWavBlob(await context.startRendering(), minSeconds);
}

// Desktop routes to the native FFmpeg sidecar. The web decodes with the browser: Cobble does not load the ffmpeg.wasm
// build (GPL), so that route is only asked for what the browser cannot decode, and says so.
// (Per-op progress is only surfaced on the wasm path for now; native runs without granular progress.)
export async function extractAudioWav(
  file: File | Blob,
  audioTrackIndex = 0,
  options?: ExtractAudioProgressOptions,
): Promise<Blob> {
  if (nativeMediaAvailable()) {
    return extractAudioWavViaNative(file, audioTrackIndex, options?.channels);
  }
  const viaBrowser = await extractWithBrowser(file, audioTrackIndex, options?.channels, options?.minSeconds);
  if (viaBrowser) return viaBrowser;
  const { getFFmpegFallback } = await import("./ffmpeg-fallback");
  return getFFmpegFallback().extractAudioAsWav(
    file,
    audioTrackIndex,
    options as Parameters<ReturnType<typeof getFFmpegFallback>["extractAudioAsWav"]>[2],
  );
}
