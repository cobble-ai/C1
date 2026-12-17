import { describe, expect, it } from "vitest";
import { isSupportedFormat } from "./mediabunny-engine";

describe("isSupportedFormat", () => {
  it("accepts the types macOS gives a Voice Memos .m4a and a .wav picked from disk", () => {
    for (const type of ["audio/x-m4a", "audio/m4a", "audio/x-wav", "audio/wave", "audio/mp4", "video/quicktime"]) expect(isSupportedFormat(type), type).toBe(true);
  });
  it("still refuses what it cannot read", () => {
    expect(isSupportedFormat("application/pdf")).toBe(false);
  });
});
