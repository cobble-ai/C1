import { describe, expect, it, vi } from "vitest";
import { FFmpegFallback, NoAudioTrackError, speechPcmArgs, speechPcmBytes } from "./ffmpeg-fallback";
import { SpeechResampler, SPEECH_RATE } from "./decode-speech-streaming";

describe("16 kHz speech extraction", () => {
  it("asks ffmpeg for one stream as raw 16 kHz mono float samples", () => {
    const args = speechPcmArgs("/in/input", "out.f32", 1);
    expect(args).toEqual(["-nostdin", "-i", "/in/input", "-map", "0:a:1", "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-acodec", "pcm_f32le", "out.f32"]);
    expect(args).not.toContain("48000");
  });

  it("keeps 30 minutes of sound to 115 MB, a sixth of a 48 kHz stereo float WAV", () => {
    const thirtyMinutes = 30 * 60;
    expect(speechPcmBytes(thirtyMinutes)).toBe(115_200_000);
    const oldWav = thirtyMinutes * 48_000 * 2 * 4;
    expect(oldWav).toBe(691_200_000);
    expect(speechPcmBytes(thirtyMinutes) * 6).toBe(oldWav);
  });

  const setup = (options: { mount?: boolean; exit?: number; log?: string; output?: Uint8Array } = {}) => {
    const fallback = new FFmpegFallback();
    vi.spyOn(fallback, "load").mockResolvedValue();
    const listeners = new Map<string, (event: { message?: string }) => void>();
    const ffmpeg = {
      writeFile: vi.fn().mockResolvedValue(undefined),
      exec: vi.fn(async () => {
        if (options.log) listeners.get("log")?.({ message: options.log });
        return options.exit ?? 0;
      }),
      readFile: vi.fn().mockResolvedValue(options.output ?? new Uint8Array(new Float32Array([0.25, -0.5]).buffer)),
      deleteFile: vi.fn().mockResolvedValue(undefined),
      on: vi.fn((event: string, listener: (event: { message?: string }) => void) => listeners.set(event, listener)),
      off: vi.fn(),
      ...(options.mount === false
        ? {}
        : {
            createDir: vi.fn().mockResolvedValue(true),
            mount: vi.fn().mockResolvedValue(true),
            unmount: vi.fn().mockResolvedValue(true),
            deleteDir: vi.fn().mockResolvedValue(true),
          }),
    };
    Object.assign(fallback, { ffmpeg, loaded: true });
    return { fallback, ffmpeg };
  };

  it("reads the file in place (WORKERFS) instead of copying it into memory", async () => {
    const { fallback, ffmpeg } = setup();
    const file = new Blob(["video"]);
    const samples = await fallback.extractSpeechPcm(file);
    expect([...samples]).toEqual([0.25, -0.5]);
    expect(ffmpeg.writeFile).not.toHaveBeenCalled();
    expect(ffmpeg.mount).toHaveBeenCalledWith("WORKERFS", { blobs: [{ name: "input", data: file }] }, expect.stringMatching(/^\/speech_/));
    const args = (ffmpeg.exec.mock.calls[0] as unknown as [string[]])[0];
    expect(args[args.indexOf("-i") + 1]).toMatch(/^\/speech_.*\/input$/);
    expect(args).toContain("16000");
    expect(ffmpeg.unmount).toHaveBeenCalled();
    expect(ffmpeg.deleteFile).toHaveBeenCalledTimes(1);
  });

  it("copies the file in when this ffmpeg cannot mount", async () => {
    const { fallback, ffmpeg } = setup({ mount: false });
    await fallback.extractSpeechPcm(new Blob(["video"]));
    expect(ffmpeg.writeFile).toHaveBeenCalledTimes(1);
    expect(ffmpeg.deleteFile).toHaveBeenCalledTimes(2);
  });

  it("says the clip has no sound when it has no audio stream", async () => {
    const { fallback, ffmpeg } = setup({ exit: 1, log: "Stream map '0:a:0' matches no streams." });
    await expect(fallback.extractSpeechPcm(new Blob(["video"]))).rejects.toBeInstanceOf(NoAudioTrackError);
    expect(ffmpeg.readFile).not.toHaveBeenCalled();
  });

  it("reports other ffmpeg failures as failures, not as silence", async () => {
    const { fallback } = setup({ exit: 1, log: "Invalid data found when processing input" });
    await expect(fallback.extractSpeechPcm(new Blob(["video"]))).rejects.not.toBeInstanceOf(NoAudioTrackError);
  });
});

describe("SpeechResampler", () => {
  const sine = (rate: number, from: number, frames: number, hz = 220) =>
    Float32Array.from({ length: frames }, (_, i) => Math.sin((2 * Math.PI * hz * (from + i)) / rate));

  it("resamples 48 kHz packets to 16 kHz and stays smooth across packet edges", () => {
    const rate = 48_000;
    const seconds = 1;
    const resampler = new SpeechResampler(seconds);
    for (let at = 0; at < rate * seconds; at += 1024) {
      const frames = Math.min(1024, rate * seconds - at);
      resampler.push([sine(rate, at, frames)], frames, rate, at / rate);
    }
    expect(resampler.output.length).toBe(SPEECH_RATE);
    let worst = 0;
    for (let j = 0; j < SPEECH_RATE - 3; j++) {
      worst = Math.max(worst, Math.abs(resampler.output[j] - Math.sin((2 * Math.PI * 220 * j) / SPEECH_RATE)));
    }
    expect(worst).toBeLessThan(0.002);
    expect(resampler.written).toBeGreaterThanOrEqual(SPEECH_RATE - 3);
  });

  it("mixes channels down to one", () => {
    const resampler = new SpeechResampler(0.01);
    const frames = 441;
    resampler.push([new Float32Array(frames).fill(0.5), new Float32Array(frames).fill(-0.1)], frames, 44_100, 0);
    expect(resampler.output[10]).toBeCloseTo(0.2, 6);
  });

  it("allocates only the 16 kHz output, whatever the source rate", () => {
    expect(new SpeechResampler(1800).output.byteLength).toBe(115_200_000);
  });

  it("leaves silence where packets are missing", () => {
    const resampler = new SpeechResampler(1);
    resampler.push([new Float32Array(1600).fill(0.5)], 1600, 16_000, 0.5);
    expect(resampler.output[100]).toBe(0);
    expect(resampler.output[8_100]).toBeCloseTo(0.5, 6);
  });
});
