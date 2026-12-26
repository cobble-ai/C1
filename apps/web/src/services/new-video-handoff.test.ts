import { beforeEach, describe, expect, it } from "vitest";
import { finishedClips, keepUnfinished, unfinishedVideo } from "./new-video-handoff";
import { videoNameFrom } from "../video-plan/new-video-actions";

describe("a video left on the Clips screen", () => {
  beforeEach(() => localStorage.clear());
  it("keeps its pasted script by video until the person goes on", () => {
    expect(unfinishedVideo("a")).toBeUndefined();
    keepUnfinished("a", "I'm 16.");
    keepUnfinished("b", "");
    keepUnfinished("a", "I'm 16, and tomorrow I launch.");
    expect(unfinishedVideo("a")?.text).toBe("I'm 16, and tomorrow I launch.");
    expect(unfinishedVideo("b")?.text).toBe("");
    finishedClips("a");
    expect(unfinishedVideo("a")).toBeUndefined();
    expect(unfinishedVideo("b")).toBeDefined();
  });
  it("keeps the last ten, and survives what it can't read", () => {
    for (let i = 0; i < 14; i += 1) keepUnfinished(`v${i}`, "x");
    expect(unfinishedVideo("v3")).toBeUndefined();
    expect(unfinishedVideo("v13")).toBeDefined();
    localStorage.setItem("cobble.unfinished-videos", "{broken");
    expect(unfinishedVideo("v13")).toBeUndefined();
  });
});

describe("the name a new video starts with", () => {
  const named = (name: string) => videoNameFrom([new File([], name)]);
  it("a camera's file name is not a name", () => {
    for (const name of ["A001_12091917_C169.MOV", "IMG_7462.MOV", "DSC00012.mp4", "GX010034.MP4", "C0001.MP4", "Screen Recording 2026-12-15 at 00.12.43.mov", "ScreenRecording_12-15-2026 03-06-46_1.MP4", "20261215_101500.mp4", "PXL_20261215_101500123.mp4", "VID_2026.mp4", ".mov"])
      expect(named(name), name).toBe("New video");
  });
  it("one a person gave is", () => {
    for (const name of ["Launch day.mov", "hook take 2.mp4", "talking.mp4", "IMG launch.mov", "day 12 at the office.mov"]) expect(named(name)).toBe(name.replace(/\.[^.]+$/, ""));
  });
});
