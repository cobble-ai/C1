import { describe, expect, it } from "vitest";
import type { Project } from "@openreel/core";
import { audioOnlyActions, detachAudioActions } from "./audio-only";

const item = (id: string, type: string, channels: number) => ({ id, name: id, type, metadata: { channels, duration: 30, width: 1180, height: 2556 } });
const project = (tracks: unknown[] = []) => ({
  mediaLibrary: { items: [item("music.MP4", "video", 2), item("screen.mov", "video", 0), item("photo.png", "image", 0), item("C290.wav", "audio", 1)] },
  timeline: { tracks: [{ id: "main", type: "video", name: "Main", role: "main", clips: [{ id: "c1", mediaId: "music.MP4", trackId: "main", startTime: 2, duration: 3, inPoint: 5, outPoint: 8, speed: 0.9186, volume: 1, effects: [], keyframes: [], audioEffects: [], transform: {} }] }, ...tracks] },
}) as unknown as Project;

describe("a file's sound on its own", () => {
  it("puts a video file's sound on the Music track, made in the same step", () => {
    const plan = audioOnlyActions(project(), "music.MP4", { startTime: 0 });
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.actions.map((action) => action.type)).toEqual(["track/add", "clip/add"]);
    expect(plan.actions[0].params).toMatchObject({ trackType: "audio", name: "Music" });
    expect(plan.actions[1].params).toMatchObject({ mediaId: "music.MP4", trackId: plan.trackId, startTime: 0, clipId: plan.clipId });
  });

  it("says plainly when a video has no sound track, and that a still has none", () => {
    expect(audioOnlyActions(project(), "screen.mov", { startTime: 0 })).toEqual({ error: "screen.mov has no sound track, so there is no audio to use. A screen recording often has none." });
    expect(audioOnlyActions(project(), "photo.png", { startTime: 0 })).toEqual({ error: "photo.png is a still image and has no sound." });
  });

  it("detaches a clip's sound to an audio track with the same in, out and speed, and mutes the picture", () => {
    const plan = detachAudioActions(project(), "c1");
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.actions.map((action) => action.type)).toEqual(["track/add", "clip/add", "audio/setVolume"]);
    const added = plan.actions[1].params as { startTime: number; sourceClip: Record<string, unknown> };
    expect(added.startTime).toBe(2);
    expect(added.sourceClip).toMatchObject({ inPoint: 5, outPoint: 8, speed: 0.9186, duration: 3, mediaId: "music.MP4", trackId: plan.trackId, metadata: { separatedFromClipId: "c1" } });
    expect(added.sourceClip.id).not.toBe("c1");
    expect(plan.actions[2].params).toEqual({ clipId: "c1", volume: 0 });
  });

  it("uses a free audio track when Dialogue has sound there, and refuses an asked-for busy one", () => {
    const busy = { id: "dlg", type: "audio", name: "Dialogue", role: "dialogue", clips: [{ id: "x", startTime: 1, duration: 5 }] };
    const plan = detachAudioActions(project([busy]), "c1");
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.trackId).not.toBe("dlg");
    expect(detachAudioActions(project([busy]), "c1", "dlg")).toMatchObject({ error: expect.stringMatching(/already has sound/) });
  });
});
