import { describe, expect, it } from "vitest";
import { modelDownload, soundHeard } from "./listening";

const clip = (id: string, duration: number, channels = 1) => ({ id, type: "video", isPlaceholder: false, metadata: { duration, channels } }) as never;

describe("what New video says while it listens", () => {
  it("counts seconds of sound, not clips: a long clip half heard is half its length", () => {
    const items = [clip("a", 10), clip("b", 200), clip("silent", 50, 0)];
    expect(soundHeard(items, { a: { status: "ready" }, b: { status: "transcribing", progress: 0.5 } })).toEqual({ heard: 110, total: 210 });
  });

  it("does not wait for a clip that could not be heard", () => {
    expect(soundHeard([clip("a", 10), clip("b", 20)], { a: { status: "error" }, b: { status: "queued" } })).toEqual({ heard: 10, total: 30 });
  });

  it("knows the one-time download from listening", () => {
    expect(modelDownload({ a: { status: "transcribing", message: "Getting the speech model ready: 210 of 547 MB, about 20 s" } })).toEqual({ done: 210, total: 547 });
    expect(modelDownload({ a: { status: "transcribing", message: "Transcribing a.mp4: 20%, about 25 s left" } })).toBeNull();
  });
});
