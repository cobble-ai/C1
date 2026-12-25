import { describe, expect, it } from "vitest";
import type { MediaItem } from "@openreel/core";
import { hasSound, nextToTranscribe } from "./auto-transcribe";

const media = (id: string, type: MediaItem["type"], channels: number, duration = 20, extra: Partial<MediaItem> = {}) =>
  ({ id, name: `${id}.mov`, type, metadata: { channels, duration, width: 2160, height: 3840 }, ...extra }) as unknown as MediaItem;

describe("auto transcription", () => {
  const library = [
    media("C286", "video", 2),
    media("still", "image", 0),
    media("screen", "video", 0),
    media("C290.wav", "audio", 1),
    media("C307", "video", 2),
    media("placeholder", "video", 2, 20, { isPlaceholder: true } as Partial<MediaItem>),
  ];

  it("takes every clip with sound, in the library too, not only the timeline", () => {
    const done = new Set<string>();
    const order: string[] = [];
    for (let next = nextToTranscribe(library, new Set(), (id) => done.has(id)); next; next = nextToTranscribe(library, new Set(), (id) => done.has(id))) {
      order.push(next.id);
      done.add(next.id);
    }
    expect(order).toEqual(["C286", "C290.wav", "C307"]);
  });

  it("does the timeline's clips first", () => {
    expect(nextToTranscribe(library, new Set(["C307"]), () => false)?.id).toBe("C307");
  });

  it("does the shortest first, so one long clip holds up nothing", () => {
    const mixed = [media("long", "video", 2, 660), media("a", "video", 2, 12), media("b", "video", 2, 9)];
    expect(nextToTranscribe(mixed, new Set(), () => false)?.id).toBe("b");
    expect(nextToTranscribe(mixed, new Set(), (id) => id !== "long")?.id).toBe("long");
  });

  it("goes on past a clip that failed", () => {
    expect(nextToTranscribe(library, new Set(), (id) => id === "C286")?.id).toBe("C290.wav");
  });

  it("knows a video with no sound track (a screen recording) has nothing to transcribe", () => {
    expect(hasSound(media("screen", "video", 0))).toBe(false);
    expect(hasSound(media("C169.MOV", "video", 2))).toBe(true);
    expect(hasSound(media("still", "image", 0))).toBe(false);
  });
});
