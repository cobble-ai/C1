import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const decode = vi.hoisted(() => vi.fn());
const ffmpeg = vi.hoisted(() => vi.fn());
vi.mock("./decode-audio-streaming", () => ({ decodeAudioBufferStreaming: decode }));
vi.mock("./ffmpeg-fallback", () => ({ getFFmpegFallback: () => ({ extractAudioAsWav: ffmpeg }) }));

import { extractAudioWav } from "./extract-audio";

const buffer = (planes: number[][], sampleRate = 48_000) => ({
  numberOfChannels: planes.length, length: planes[0].length, sampleRate, duration: planes[0].length / sampleRate,
  getChannelData: (c: number) => Float32Array.from(planes[c]),
});

const rendered: Array<{ channels: number; length: number; rate: number }> = [];
class FakeOffline {
  destination = {};
  constructor(private channels: number, private length: number, private rate: number) {}
  createBufferSource() { return { buffer: null, connect: vi.fn(), start: vi.fn() }; }
  async startRendering() {
    rendered.push({ channels: this.channels, length: this.length, rate: this.rate });
    return buffer(Array.from({ length: this.channels }, () => Array(this.length).fill(0.25)), this.rate);
  }
}

beforeEach(() => { vi.clearAllMocks(); rendered.length = 0; vi.stubGlobal("OfflineAudioContext", FakeOffline); });
afterEach(() => { vi.unstubAllGlobals(); });

const file = new Blob(["video"]);

describe("the sound of a video as a WAV, in the browser", () => {
  it("is decoded by the browser, not by the ffmpeg build Cobble does not load", async () => {
    decode.mockResolvedValue({ status: "ok", buffer: buffer([[0, 0.5, -1], [1, -0.5, 0.25]]) });
    const wav = await extractAudioWav(file, 1);
    expect(ffmpeg).not.toHaveBeenCalled();
    expect(decode.mock.calls[0].slice(1, 3)).toEqual([file, 1]);
    const view = new DataView(await wav.arrayBuffer());
    expect(view.byteLength).toBe(44 + 3 * 2 * 4);
    expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint32(40, true)]).toEqual([3, 2, 48_000, 24]);
    expect(Array.from({ length: 6 }, (_, i) => view.getFloat32(44 + i * 4, true))).toEqual([0, 1, 0.5, -0.5, -1, 0.25]);
  });

  it("brings another rate or channel count to 48 kHz and the asked channels", async () => {
    decode.mockResolvedValue({ status: "ok", buffer: buffer([Array(441).fill(0.25)], 44_100) });
    const view = new DataView(await (await extractAudioWav(file, 0, { channels: 2 })).arrayBuffer());
    expect(rendered).toEqual([{ channels: 2, length: 480, rate: 48_000 }]);
    expect(view.getUint32(40, true)).toBe(480 * 2 * 4);
  });

  it("keeps a mono source mono, so the mixer's pan sets its level", async () => {
    decode.mockResolvedValue({ status: "ok", buffer: buffer([[0.5, -0.5]]) });
    const view = new DataView(await (await extractAudioWav(file)).arrayBuffer());
    expect([view.getUint16(22, true), view.getUint32(40, true)]).toEqual([1, 2 * 4]);
    expect(rendered).toEqual([]);
  });

  it("is as long as asked, with silence after the last sample", async () => {
    decode.mockResolvedValue({ status: "ok", buffer: buffer([[0.5, 0.5], [0.5, 0.5]]) });
    const view = new DataView(await (await extractAudioWav(file, 0, { minSeconds: 4 / 48_000 })).arrayBuffer());
    expect(view.getUint32(40, true)).toBe(4 * 2 * 4);
    expect(Array.from({ length: 4 }, (_, i) => view.getFloat32(44 + i * 8, true))).toEqual([0.5, 0.5, 0, 0]);
  });

  it("leaves what the browser cannot decode to the other route, whose error says why", async () => {
    decode.mockResolvedValue({ status: "unsupported" });
    ffmpeg.mockRejectedValue(new Error("does not load the GPL FFmpeg build"));
    await expect(extractAudioWav(file)).rejects.toThrow("GPL FFmpeg");
  });
});
