import { describe, expect, it } from "vitest";
import { acceptChunk, decodeChunk, encodeChunk } from "./wire.js";

describe("phone transfer chunks", () => {
  it("round-trips a chunk past 4 GB offsets", () => {
    const payload = new Uint8Array([9, 8, 7]);
    const frame = encodeChunk("clip-a", 5_000_000_000, payload);
    const decoded = decodeChunk(frame);
    expect(decoded?.id).toBe("clip-a");
    expect(decoded?.offset).toBe(5_000_000_000);
    expect(Array.from(decoded?.bytes ?? [])).toEqual([9, 8, 7]);
  });

  it("resumes after a gap by keeping the last contiguous byte", () => {
    const first = acceptChunk(0, 0, new Uint8Array([1, 2, 3, 4]));
    expect(first).toMatchObject({ ok: true, received: 4 });
    const gap = acceptChunk(first.received, 8, new Uint8Array([9]));
    expect(gap).toMatchObject({ ok: false, received: 4 });
    const again = acceptChunk(gap.received, 2, new Uint8Array([3, 4, 5, 6]));
    expect(again.received).toBe(6);
    expect(Array.from(again.fresh)).toEqual([5, 6]);
  });
});
