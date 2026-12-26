import { describe, expect, it } from "vitest";
import { minutesLeft, modelDownload, soundHeard } from "./listening";

const clip = (id: string, duration: number, channels = 1) => ({ id, type: "video", isPlaceholder: false, metadata: { duration, channels } }) as never;

describe("what New video says while it listens", () => {
  it("counts the listening, half a minute at a time: a long clip half heard is half its length, a short one is a whole go", () => {
    const items = [clip("a", 10), clip("b", 200), clip("silent", 50, 0)];
    expect(soundHeard(items, { a: { status: "ready" }, b: { status: "transcribing", progress: 0.5 } })).toEqual({ heard: 135, total: 240 });
  });

  it("does not wait for a clip that could not be heard", () => {
    expect(soundHeard([clip("a", 10), clip("b", 20)], { a: { status: "error" }, b: { status: "queued" } })).toEqual({ heard: 30, total: 60 });
  });

  it("knows the one-time download from listening", () => {
    expect(modelDownload({ a: { status: "transcribing", message: "Getting the speech model ready: 210 of 547 MB, about 20 s" } })).toEqual({ done: 210, total: 547 });
    // The browser's own listener says it another way (a stranger watched 1.6 GB arrive as "Listening").
    expect(modelDownload({ a: { status: "transcribing", message: "Loading Large v3 Turbo: 300 of 1610 MB" } })).toEqual({ done: 300, total: 1610 });
    expect(modelDownload({ a: { status: "transcribing", message: "Transcribing a.mp4: 20%, about 25 s left" } })).toBeNull();
  });

  it("says how long is left only once it can, and from the whole wait's pace", () => {
    // 12 s in, or a tenth of the sound heard: too early.
    expect(minutesLeft({ since: 0, heard: 40, total: 200, ms: 12_000 })).toBeNull();
    expect(minutesLeft({ since: 0, heard: 20, total: 200, ms: 60_000 })).toBeNull();
    // Half of it in two minutes: two more. A long stretch that shows nothing yet moves it a little, never to 200.
    // Early on the pace runs hopeful, so it says more rather than go up later.
    expect(minutesLeft({ since: 0, heard: 40, total: 200, ms: 30_000 })).toBe(3);
    expect(minutesLeft({ since: 0, heard: 100, total: 200, ms: 120_000 })).toBe(2);
    expect(minutesLeft({ since: 0, heard: 100, total: 200, ms: 150_000 })).toBe(3);
    // Clips heard before the wait began don't count towards its pace.
    expect(minutesLeft({ since: 100, heard: 150, total: 200, ms: 60_000 })).toBe(1);
    expect(minutesLeft({ since: 0, heard: 195, total: 200, ms: 100_000 })).toBe(0);
  });
});
