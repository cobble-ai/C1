/**
 * Prompt 25, part 1c in the app: the cut's sound measured on the export's own mixdown, in the browser, and the four
 * fixes. Each fix is one undo step and says the number before and after, measured again, never assumed.
 */
import {
  createCachedMixdownRenderer,
  findDialogueSources,
  getAudioEngine,
  getProjectClipCapabilities,
  hasAnySoloedTrack,
  isTrackAudible,
  loudnessOfSpan,
  measureSound,
  resolveAudioType,
  SOUND_TARGET,
  type Action,
  type Clip,
  type FindingFix,
  type Project,
  type SoundClip,
  type SoundReport,
  type SoundRole,
} from "@openreel/core";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { cutWords } from "../agent-bridge/style-cut";

const CHUNK = 15;
/** Longer cuts than this are not measured: the samples would not fit in a browser tab with everything else. */
export const MAX_SOUND_SECONDS = 15 * 60;

export const contentSeconds = (project: Project): number =>
  Math.max(0, ...project.timeline.tracks.filter((track) => !track.hidden).flatMap((track) => track.clips.map((clip) => clip.startTime + clip.duration)));

const mapClips = (project: Project, change: (clip: Clip) => Clip): Project => ({
  ...project,
  timeline: { ...project.timeline, tracks: project.timeline.tracks.map((track) => ({ ...track, clips: track.clips.map(change) })) },
});

/** A clip turned down to nothing, but not to zero: a clip at zero no longer dips the music, and the dip must stay as it is. */
const quiet = (clip: Clip): Clip => ({ ...clip, volume: 1e-6, ...(clip.automation ? { automation: { ...clip.automation, volume: undefined } } : {}) });
/** As recorded. A mono file reaches each side 3 dB down when it is centred, so it is turned up by that to read its own level. */
const flat = (clip: Clip, mono: boolean): Clip => ({ ...clip, volume: mono ? Math.SQRT2 : 1, ...(clip.automation ? { automation: { ...clip.automation, volume: undefined } } : {}) });

const loudest = (clip: Clip): number => (clip.automation?.volume?.length ? Math.max(...clip.automation.volume.map((point) => point.value)) : clip.volume);

/** Every clip that makes a sound, and whether it is the voice, music or something else. */
export function soundClips(project: Project): SoundClip[] {
  const entries = getSourceTranscriptStore().getState().entries;
  const kinds = project.videoPlan?.mediaKinds ?? {};
  const solo = hasAnySoloedTrack(project.timeline.tracks);
  return project.timeline.tracks.filter((track) => !track.hidden && isTrackAudible(track, solo)).flatMap((track) =>
    track.clips.filter((clip) => loudest(clip) > 0.001 && getProjectClipCapabilities(project, clip).audio).map((clip): SoundClip => {
      const type = resolveAudioType(clip, project.timeline.tracks);
      const words = (entries[clip.mediaId]?.transcript?.words ?? []).filter((word) => word.end > clip.inPoint && word.start < clip.outPoint).length;
      const role: SoundRole =
        type === "music" ? "music"
        : type === "dialogue" || clip.metadata?.planPart === "speech" || kinds[clip.mediaId]?.kind === "talking" ? "voice"
        : type ? "other"
        : words >= 2 ? "voice"
        // A sound file with no words in it, long enough to be a bed: music.
        : track.type === "audio" && clip.duration > 3 ? "music" : "other";
      return { id: clip.id, role, start: clip.startTime, end: clip.startTime + clip.duration, media: clip.mediaId, from: clip.inPoint, ...(clip.metadata?.planLineId ? { key: String(clip.metadata.planLineId) } : {}) };
    }));
}

async function render(project: Project, seconds: number, signal?: AbortSignal): Promise<Float32Array[]> {
  const renderer = createCachedMixdownRenderer(getAudioEngine());
  if (!renderer.isInitialized()) await renderer.initialize();
  const rate = project.settings.sampleRate || 48000;
  let out: Float32Array[] = [];
  for (let start = 0; start < seconds - 1e-6; start += CHUNK) {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const { buffer } = await renderer.renderAudio(project, start, Math.min(CHUNK, seconds - start));
    if (!out.length) out = Array.from({ length: buffer.numberOfChannels }, () => new Float32Array(Math.ceil(seconds * rate)));
    const at = Math.round(start * rate);
    out.forEach((channel, c) => channel.set(buffer.getChannelData(c).subarray(0, Math.max(0, channel.length - at)), at));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return out;
}

const stem = (project: Project, clips: readonly SoundClip[], role: SoundRole): Project => {
  const keep = new Set(clips.filter((clip) => clip.role === role).map((clip) => clip.id));
  return mapClips(project, (clip) => (keep.has(clip.id) ? clip : quiet(clip)));
};

export async function measureCutSound(project: Project, options: { signal?: AbortSignal; onStep?: (step: "mix" | "voice" | "music" | "peaks") => void } = {}): Promise<SoundReport> {
  const seconds = contentSeconds(project);
  if (!(seconds > 0)) throw new Error("There is nothing on the timeline to listen to yet.");
  if (seconds > MAX_SOUND_SECONDS) throw new Error("This cut is longer than 15 minutes, too long to measure the sound of here.");
  const clips = soundClips(project);
  if (!clips.length) throw new Error("No clip on the timeline has sound.");
  const has = (role: SoundRole) => clips.some((clip) => clip.role === role);
  const run = async (step: Parameters<NonNullable<typeof options.onStep>>[0], of: Project) => {
    options.onStep?.(step);
    return render(of, seconds, options.signal);
  };
  const mix = await run("mix", project);
  const voice = await run("voice", stem(project, clips, "voice"));
  const music = has("music") ? await run("music", stem(project, clips, "music")) : undefined;
  const other = has("other") ? await run("music", stem(project, clips, "other")) : undefined;
  // As recorded: the clips' own volumes left out, their effects kept, so a repaired clip counts as repaired.
  const notMusic = new Set(clips.filter((clip) => clip.role !== "music").map((clip) => clip.id));
  const mono = new Set(project.mediaLibrary.items.filter((item) => item.metadata.channels === 1).map((item) => item.id));
  const recorded = await run("peaks", mapClips(project, (clip) => (notMusic.has(clip.id) ? flat(clip, mono.has(clip.mediaId)) : quiet(clip))));
  const held = (project.timeline.markers ?? []).filter((marker) => marker.label?.startsWith("Still to film")).map((marker) => ({ start: marker.time, end: marker.time + (marker.duration ?? 0) }));
  return measureSound({ sampleRate: project.settings.sampleRate || 48000, seconds, clips, mix, voice, ...(music ? { music } : {}), ...(other ? { other } : {}), recorded, words: cutWords(project), held });
}

const action = (type: string, params: object): Action => ({ type, id: crypto.randomUUID(), timestamp: Date.now(), params: params as Action["params"] });
const findClip = (project: Project, id: string) => project.timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id);
const inDb = (linear: number) => 20 * Math.log10(linear);

interface ClipChange {
  volume?: number;
  automation?: Clip["automation"];
  audioEffects?: Clip["audioEffects"];
}

const MOST_VOLUME = 4;
/** The lift a clip gets on top of its volume carries this in its id, so the next pass (and the next check) finds it. */
const LIFT = "cobble-level-";
const liftOf = (clip: Clip) => clip.audioEffects.find((effect) => effect.type === "gain" && effect.id.startsWith(LIFT));
const liftBy = (clip: Clip): number => { const value = liftOf(clip)?.params.value; return typeof value === "number" ? value : 1; };

/**
 * The clip with its gain changed by `gainDb`. Clip volume stops at +12 dB; a voice filmed from across the room needs
 * more (prompt 29: a real one was still 9 dB too quiet), so the rest goes into a gain before the limiter, 12 dB at most.
 */
export function louder(clip: Clip, gainDb: number): ClipChange {
  const now = Math.max(1e-6, loudest(clip));
  const wanted = now * liftBy(clip) * 10 ** (gainDb / 20);
  const lift = Math.min(4, Math.max(1, wanted / MOST_VOLUME));
  const scale = Math.min(MOST_VOLUME, wanted / lift) / now;
  const lane = clip.automation?.volume;
  const volume: ClipChange = lane?.length ? { automation: { ...clip.automation, volume: lane.map((point) => ({ ...point, value: point.value * scale })) } } : { volume: clip.volume * scale };
  if (Math.abs(lift - liftBy(clip)) < 1e-6) return volume;
  const rest = clip.audioEffects.filter((effect) => effect !== liftOf(clip));
  // Before the limiter, which keeps the peaks down after it.
  const limiter = rest.findIndex((effect) => effect.type === "brickwallLimiter");
  const at = limiter < 0 ? rest.length : limiter;
  return { ...volume, audioEffects: lift > 1 ? [...rest.slice(0, at), { id: `${LIFT}${crypto.randomUUID()}`, type: "gain", params: { value: lift }, enabled: true }, ...rest.slice(at)] : rest };
}

/** The clip's effects with a peak limiter that keeps it under the ceiling after its volume (the volume comes last). */
function limited(clip: Clip, declip: boolean): Clip["audioEffects"] {
  const ceiling = Math.max(-24, Math.min(0, Math.floor((SOUND_TARGET.truePeak - inDb(Math.max(1e-6, loudest(clip)))) * 10) / 10));
  const kept = clip.audioEffects.filter((effect) => effect.type !== "brickwallLimiter" && !(declip && effect.type === "deClip"));
  const old = clip.audioEffects.find((effect) => effect.type === "brickwallLimiter");
  return [
    ...kept,
    ...(declip ? [{ id: crypto.randomUUID(), type: "deClip", params: { threshold: -0.5, maxRun: 120 }, enabled: true }] : []),
    { id: old?.id ?? crypto.randomUUID(), type: "brickwallLimiter", params: { ceiling, release: 0.1 }, enabled: true },
  ];
}

/** The actions that take each clip from how it is to how it should be. */
function actionsFor(project: Project, changes: ReadonlyMap<string, ClipChange>): Action[] {
  const out: Action[] = [];
  for (const [clipId, change] of changes) {
    const clip = findClip(project, clipId);
    if (!clip) continue;
    if (change.automation?.volume) out.push(action("audio/addAutomation", { clipId, points: change.automation.volume }));
    if (change.volume !== undefined) out.push(action("audio/setVolume", { clipId, volume: change.volume }));
    if (change.audioEffects) {
      for (const effect of clip.audioEffects) if (!change.audioEffects.includes(effect)) out.push(action("audio/removeEffect", { clipId, effectId: effect.id }));
      for (const effect of change.audioEffects) if (!clip.audioEffects.includes(effect)) out.push(action("audio/addEffect", { clipId, effect }));
    }
  }
  return out;
}

const withChanges = (project: Project, changes: ReadonlyMap<string, ClipChange>): Project =>
  mapClips(project, (clip) => (changes.has(clip.id) ? { ...clip, ...changes.get(clip.id) } as Clip : clip));

/**
 * What a sound fix does to the project, worked out on a copy. `trim` is not here: it cuts time, so it goes through the
 * same path as every other cut (fixes.ts).
 */
export async function planSoundFix(project: Project, fix: Extract<FindingFix, { kind: "even-out" | "stop-clipping" | "lower-music" }>): Promise<Action[]> {
  const seconds = contentSeconds(project);
  const rate = project.settings.sampleRate || 48000;
  const clips = soundClips(project);
  if (fix.kind === "lower-music") {
    const clip = findClip(project, fix.clipId);
    if (!clip) throw new Error("That music is not on the timeline any more. Run the check again.");
    // Music that already dips, or that has tagged speech to dip under, dips further; the rest is turned down as a whole.
    const live = clip.metadata?.liveDucking as { enabled?: boolean; amountDb?: number } | undefined;
    const voices = clips.filter((item) => item.role === "voice");
    const tagged = new Set(findDialogueSources(clip, project.timeline).map((source) => source.id));
    const untagged = voices.filter((voice) => !tagged.has(voice.id) && voice.end > clip.startTime && voice.start < clip.startTime + clip.duration);
    return [
      ...untagged.map((voice) => action("audio/setEssentialSound", { clipId: voice.id, audioType: "dialogue", state: findClip(project, voice.id)?.metadata?.essentialSound ?? null })),
      action("audio/setLiveDucking", { clipId: clip.id, config: { enabled: true, amountDb: Math.min(40, (live?.enabled ? live.amountDb ?? 0 : 0) + fix.byDb), attackMs: 250, releaseMs: 400, holdMs: 600 } }),
    ];
  }
  const ids = new Set(fix.clipIds);
  const targets = clips.filter((clip) => ids.has(clip.id));
  if (!targets.length) throw new Error("That clip is not on the timeline any more. Run the check again.");
  const changes = new Map<string, ClipChange>();
  if (fix.kind === "stop-clipping") {
    for (const target of targets) {
      const clip = findClip(project, target.id)!;
      changes.set(target.id, { audioEffects: limited(clip, target.role !== "music") });
    }
    return actionsFor(project, changes);
  }
  // Even out: set the gain, listen again on the copy, and correct what the limiter took away.
  for (let pass = 0; pass < 3; pass += 1) {
    const now = withChanges(project, changes);
    const pcm = await render(stem(now, clips, "voice"), seconds);
    let settled = true;
    for (const target of targets) {
      const { lufs, truePeak } = loudnessOfSpan(pcm, rate, target);
      if (!Number.isFinite(lufs)) continue;
      const gain = fix.toLufs - lufs;
      if (Math.abs(gain) <= 0.3) continue;
      settled = false;
      const clip = findClip(now, target.id)!;
      const change = { ...changes.get(target.id), ...louder(clip, gain) };
      const next = { ...clip, ...change } as Clip;
      if (truePeak + gain > SOUND_TARGET.truePeak || clip.audioEffects.some((effect) => effect.type === "brickwallLimiter")) change.audioEffects = limited(next, false);
      changes.set(target.id, change);
    }
    if (settled) break;
  }
  return actionsFor(project, changes);
}
