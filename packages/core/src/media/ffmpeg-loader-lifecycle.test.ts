import { describe, expect, it, vi } from "vitest";
import { FFmpegFallback } from "./ffmpeg-fallback";

describe("FFmpeg loader", () => {
  it("refuses to download the GPL FFmpeg build and does not fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const fallback = new FFmpegFallback();
    await expect(fallback.load()).rejects.toThrow(/does not load the GPL FFmpeg build/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fallback.isLoaded()).toBe(false);
    vi.unstubAllGlobals();
  });
});
