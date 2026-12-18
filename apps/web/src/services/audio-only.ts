import type { Action, Clip, Project } from "@openreel/core";
import { runAsOneUndoStep } from "@openreel/agent-bridge";
import { hasSound } from "./auto-transcribe";
import { trackForClip } from "../stores/project/ensure-track";
import { useProjectStore } from "../stores/project-store";

/**
 * A file's sound on its own, as an audio clip. Any file with a sound track can be used this way, video included
 * (a screen recording with music, a camera clip): the clip on the audio track plays the file's audio and shows no
 * picture. Detaching a clip's audio puts that same sound, at the same place, on an audio track and mutes the
 * picture's own sound; the two are separate clips, so deleting the picture keeps the sound.
 */

const step = (type: string, params: object): Action => ({ type, id: crypto.randomUUID(), timestamp: Date.now(), params: params as Action["params"] });

export type AudioOnlyPlan = { actions: Action[]; clipId: string; trackId: string } | { error: string };

/** A file's sound alone on an audio track (by id, or Music / Dialogue, made if missing). */
export function audioOnlyActions(project: Project, mediaId: string, options: { startTime: number; trackId?: string; duration?: number }): AudioOnlyPlan {
  const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
  if (!media) return { error: `There is no media ${mediaId}.` };
  if (media.type === "image") return { error: `${media.name} is a still image and has no sound.` };
  if (!hasSound(media)) return { error: `${media.name} has no sound track, so there is no audio to use. A screen recording often has none.` };
  const target = trackForClip(project.timeline.tracks, options.trackId ?? "Music", media.type === "audio" ? "audio" : "video", true);
  if ("error" in target) return target;
  const track = project.timeline.tracks.find((item) => item.id === target.trackId);
  if (track && track.type !== "audio") return { error: `${track.name} is not an audio track. Pass an audio track id, Music or Dialogue.` };
  const clipId = crypto.randomUUID();
  return {
    clipId,
    trackId: target.trackId,
    actions: [
      ...(target.add ? [step("track/add", target.add)] : []),
      step("clip/add", { trackId: target.trackId, mediaId, startTime: options.startTime, clipId, ...(options.duration !== undefined ? { duration: options.duration } : {}) }),
    ],
  };
}

/** A clip's sound moved to an audio track at the same place, with the same in and out points and speed; the picture is muted. */
export function detachAudioActions(project: Project, clipId: string, trackId?: string): AudioOnlyPlan {
  const track = project.timeline.tracks.find((item) => item.clips.some((clip) => clip.id === clipId));
  const clip = track?.clips.find((item) => item.id === clipId);
  if (!track || !clip) return { error: `There is no clip ${clipId} on the timeline.` };
  if (track.type === "audio") return { error: "That clip is already on an audio track." };
  const media = project.mediaLibrary.items.find((item) => item.id === clip.mediaId);
  if (!media || !hasSound(media)) return { error: `${media?.name ?? "That clip"} has no sound track to detach.` };
  const busy = (id: string) => project.timeline.tracks.find((item) => item.id === id)?.clips.some((other) => other.startTime < clip.startTime + clip.duration - 1e-3 && other.startTime + other.duration > clip.startTime + 1e-3) ?? false;
  let target: { trackId: string; add?: object } | { error: string } = trackForClip(project.timeline.tracks, trackId ?? "Dialogue", "video", true);
  if ("error" in target) return target;
  const targetTrack = project.timeline.tracks.find((item) => item.id === (target as { trackId: string }).trackId);
  if (targetTrack && targetTrack.type !== "audio") return { error: `${targetTrack.name} is not an audio track.` };
  if (busy(target.trackId)) {
    if (trackId) return { error: `${targetTrack?.name ?? "That track"} already has sound at ${clip.startTime.toFixed(2)} s. Pass another audio track id, or leave trackId out for a free one.` };
    // Dialogue is taken there: a free audio track, or a new one.
    const free = project.timeline.tracks.find((item) => item.type === "audio" && !item.locked && !busy(item.id));
    const id = `track-${crypto.randomUUID()}`;
    target = free ? { trackId: free.id } : { trackId: id, add: { trackType: "audio", trackId: id, name: "Detached audio", role: "dialogue", mode: "standard", position: project.timeline.tracks.length } };
  }
  const newId = crypto.randomUUID();
  const sourceClip: Clip = {
    ...clip,
    id: newId,
    trackId: target.trackId,
    transform: clip.transform,
    effects: [],
    keyframes: [],
    metadata: { ...(clip.metadata ?? {}), separatedFromClipId: clip.id },
  } as Clip;
  return {
    clipId: newId,
    trackId: target.trackId,
    actions: [
      ...(target.add ? [step("track/add", target.add)] : []),
      step("clip/add", { trackId: target.trackId, mediaId: clip.mediaId, startTime: clip.startTime, clipId: newId, sourceClip }),
      step("audio/setVolume", { clipId: clip.id, volume: 0 }),
    ],
  };
}

async function run(description: string, actions: Action[]): Promise<string | undefined> {
  const store = useProjectStore.getState();
  let error: string | undefined;
  await runAsOneUndoStep(store, description, async () => {
    for (const next of actions) {
      const result = await useProjectStore.getState().executeAction(next);
      if (!result.success) {
        error = result.error?.message ?? `${next.type} was rejected.`;
        break;
      }
    }
  });
  return error;
}

/** Media menu: "Add audio only to timeline", at the playhead on the Music track. */
export async function addAudioOnlyToTimeline(mediaId: string, startTime: number): Promise<string | undefined> {
  const plan = audioOnlyActions(useProjectStore.getState().project, mediaId, { startTime });
  if ("error" in plan) return plan.error;
  return run("Add audio only", plan.actions);
}
