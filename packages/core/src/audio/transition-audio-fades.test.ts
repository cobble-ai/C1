import { describe, expect, it } from "vitest";
import type { Track } from "../types/timeline";
import { CUT_FADE_SECONDS, getCutAudioFades, getTrackTransitionAudioFades } from "./transition-audio-fades";

const track = (transitions: Track["transitions"]): Track => ({
  id: "track",
  type: "video",
  name: "Video",
  clips: [],
  transitions,
  locked: false,
  hidden: false,
  muted: false,
  solo: false,
});

describe("transition audio fades", () => {
  it("splits an enabled clip-to-clip audio fade across both sides", () => {
    const subject = track([{ id: "t", clipAId: "a", clipBId: "b", type: "crossfade", duration: 2, params: { audioFade: true } }]);
    expect(getTrackTransitionAudioFades(subject, "a")).toEqual({ fadeIn: 0, fadeOut: 1 });
    expect(getTrackTransitionAudioFades(subject, "b")).toEqual({ fadeIn: 1, fadeOut: 0 });
  });

  it("does not alter audio unless explicitly enabled", () => {
    const subject = track([{ id: "t", clipAId: "a", clipBId: "b", type: "wipe", duration: 2, params: {} }]);
    expect(getTrackTransitionAudioFades(subject, "a")).toEqual({ fadeIn: 0, fadeOut: 0 });
  });

  it("uses the full duration for clip-edge fades", () => {
    const subject = track([{ id: "t", clipAId: "a", edge: "in", type: "blur", duration: 0.8, params: { audioFade: true } }]);
    expect(getTrackTransitionAudioFades(subject, "a")).toEqual({ fadeIn: 0.8, fadeOut: 0 });
  });
});

describe("cut fades", () => {
  const clip = (id: string, startTime: number, duration: number, inPoint: number, mediaId = "m") => ({ id, mediaId, startTime, duration, inPoint });

  it("fades both edges of a clip that is cut on both sides", () => {
    const clips = [clip("a", 0, 2, 5), clip("b", 2, 2, 10), clip("c", 4, 2, 1)];
    expect(getCutAudioFades(clips, "b")).toEqual({ fadeIn: CUT_FADE_SECONDS, fadeOut: CUT_FADE_SECONDS });
  });

  it("does not fade an untrimmed split, where the sound simply carries on", () => {
    const clips = [clip("a", 0, 2, 5), clip("b", 2, 2, 7)];
    expect(getCutAudioFades(clips, "a").fadeOut).toBe(0);
    expect(getCutAudioFades(clips, "b").fadeIn).toBe(0);
  });

  it("fades the program's first and last edges", () => {
    expect(getCutAudioFades([clip("a", 0, 3, 2)], "a")).toEqual({ fadeIn: CUT_FADE_SECONDS, fadeOut: CUT_FADE_SECONDS });
  });

  it("keeps a longer transition fade and never shortens it", () => {
    const track = { transitions: [{ id: "t", type: "crossfade", clipAId: "a", edge: "in", duration: 1, params: { audioFade: true } }], clips: [clip("a", 0, 3, 2)] };
    expect(getTrackTransitionAudioFades(track as never, "a")).toEqual({ fadeIn: 1, fadeOut: CUT_FADE_SECONDS });
  });

  it("does not take more than a quarter of a very short clip", () => {
    expect(getCutAudioFades([clip("a", 0, 0.008, 0)], "a").fadeIn).toBeCloseTo(0.002, 6);
  });
});
