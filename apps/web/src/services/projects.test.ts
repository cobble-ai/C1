import { describe, expect, it } from "vitest";
import type { MediaItem } from "@openreel/core";
import type { AutoSaveMetadata } from "./auto-save";
import { mainFootage } from "./footage";
import { groupSaves } from "./projects";

const save = (projectId: string, slot: number, timestamp: number, thumbnailUrl?: string): AutoSaveMetadata => ({
  id: `${projectId}-slot-${slot}`, projectId, projectName: `${projectId} ${slot}`, timestamp, slot, isRecovery: true,
  ...(thumbnailUrl ? { preview: { duration: 1, modifiedAt: 1, thumbnailUrl } } : {}),
});

describe("the projects list", () => {
  it("shows each project once, as it was last saved, newest first", () => {
    const list = groupSaves([save("a", 0, 10), save("b", 0, 30), save("a", 1, 20)]);
    expect(list.map((project) => [project.id, project.saveId, project.name, project.editedAt])).toEqual([
      ["b", "b-slot-0", "b 0", 30],
      ["a", "a-slot-1", "a 1", 20],
    ]);
  });

  it("uses an older picture when the newest save has none", () => {
    expect(groupSaves([save("a", 0, 10, "old"), save("a", 1, 20)])[0].thumbnailUrl).toBe("old");
  });
});

describe("which dropped file becomes the reel", () => {
  const item = (id: string, type: string, duration: number, channels: number) => ({ id, type, metadata: { duration, channels, hasAudio: channels > 0 } }) as unknown as MediaItem;
  it("is the longest one with sound", () => {
    expect(mainFootage([item("broll", "video", 90, 0), item("take", "video", 40, 2), item("short", "video", 5, 2)])?.id).toBe("take");
  });
  it("is the longest video when none has sound", () => {
    expect(mainFootage([item("a", "video", 3, 0), item("b", "video", 9, 0), item("c", "image", 0, 0)])?.id).toBe("b");
  });
  it("is none of them when they are all pictures", () => expect(mainFootage([item("a", "image", 0, 0)])).toBeUndefined());
});
