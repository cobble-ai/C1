import { describe, expect, it } from "vitest";
import type { MediaItem } from "@openreel/core";
import type { SourceTranscriptEntry } from "../stores/source-transcript-store";
import { kindFor, wordsOf } from "./new-video-kinds";

const item = (over: Partial<MediaItem> & { name?: string; duration?: number; channels?: number } = {}): MediaItem =>
  ({
    id: "m1", name: over.name ?? "C0001.MP4", type: "video", fileHandle: null, blob: null, thumbnailUrl: null, waveformData: null,
    metadata: { duration: over.duration ?? 10, channels: over.channels ?? 2, hasAudio: (over.channels ?? 2) > 0 },
  }) as unknown as MediaItem;
const ready = (spans: Array<[number, number]>): SourceTranscriptEntry =>
  ({ status: "ready", transcript: { words: spans.map(([start, end]) => ({ text: "w", start, end })) } }) as unknown as SourceTranscriptEntry;
const look = { hasCameraInfo: false, frameLooksLikeUi: false };

describe("clip kinds on New video", () => {
  it("waits for the transcript, then decides", () => {
    expect(kindFor(item(), undefined, look)).toBeNull();
    expect(kindFor(item(), { status: "transcribing" } as SourceTranscriptEntry, look)).toBeNull();
    expect(kindFor(item(), ready([[0, 8]]), look)?.kind).toBe("talking");
    expect(kindFor(item(), ready([[0, 1]]), look)?.kind).toBe("broll");
  });
  it("waits for the look at the file too", () => {
    expect(kindFor(item(), ready([[0, 8]]), undefined)).toBeNull();
  });
  it("a clip with no sound needs no transcript", () => {
    expect(kindFor(item({ channels: 0 }), undefined, look)?.kind).toBe("broll");
  });
  it("a name that says screen recording is Screen before any words", () => {
    expect(kindFor(item({ name: "Screen Recording 3.mov" }), undefined, look)?.kind).toBe("screen");
  });
  it("a transcription that found no speech, or failed, counts as no words", () => {
    expect(wordsOf({ status: "error", error: "No speech was found in this clip." } as SourceTranscriptEntry)).toEqual([]);
    expect(wordsOf(undefined)).toBeUndefined();
    expect(wordsOf({ status: "queued" } as SourceTranscriptEntry)).toBeUndefined();
    expect(kindFor(item(), { status: "error" } as SourceTranscriptEntry, look)?.kind).toBe("broll");
  });
});
