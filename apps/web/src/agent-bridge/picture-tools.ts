/**
 * Picture, text and track tools for the agent: crop, fit, zoom and place a clip; keyframes; freeze frames; duplicates;
 * effects; text on exact frames; tracks; masks; and the caption extras. Every edit goes through the editor's own
 * actions in one undo step, then the project is read again and the reply says Done only when it matches.
 * The numbers are worked out in picture-math.ts.
 */
import {
  BLEND_MODES,
  createDefaultPath,
  DEFAULT_TEXT_STYLE,
  DEFAULT_TEXT_TRANSFORM,
  interpretedDisplaySize,
  shapeToPath,
  type Action,
  type Clip,
  type Mask,
  type Project,
  type Subtitle,
  type SubtitleStyle,
  type TextClip,
  type TextStyle,
  type Track,
} from "@openreel/core";
import { runAsOneUndoStep } from "@openreel/agent-bridge";
import { EFFECT_NAMES as EFFECT_TYPE_NAMES } from "./effect-names";
import { ensureTrack, trackForClip } from "../stores/project/ensure-track";
import { createBrowserFontAvailability, ensureFontFamily } from "../services/project-fonts";
import { getLoadedEngineModules, loadEngineModules } from "../services/lazy-engines";
import { useEngineStore } from "../stores/engine-store";
import { action, fail, isRecord, num, projectNow, secs, str, type AgentResult } from "./session";
import { rememberVersion, syncSpeeds, theCut } from "./version-timeline";
import {
  centerOf,
  chooseFont,
  colorWithOpacity,
  describeLook,
  frameSpan,
  hexOk,
  lookOf,
  planKeyframes,
  planTransform,
  round,
  sizeForWidthShare,
  volumeLane,
  type Easing,
  type KeyframeRecord,
  type PictureProperty,
  type Point,
  type Size,
  type TransformLike,
  type TransformRequest,
} from "./picture-math";

export const PICTURE_TOOLS = new Set(["edit_transform", "set_keyframes", "edit_freeze_frame", "edit_duplicate_clip", "apply_effect", "add_texts", "update_text", "manage_tracks", "manage_masks"]);
/** The ones that change the cut (manage_masks list does not, but it shares the name). */
export const PICTURE_EDIT_TOOLS = PICTURE_TOOLS;

const EFFECT_NAMES = EFFECT_TYPE_NAMES;
const EFFECT_ALIASES: Record<string, string> = { "drop-shadow": "shadow", dropshadow: "shadow", drop_shadow: "shadow", "gaussian blur": "gaussian-blur" };

const canvasOf = (project: Project): Size => ({ width: project.settings.width, height: project.settings.height });
const fpsOf = (project: Project): number => (project.settings.frameRate > 0 ? project.settings.frameRate : 30);

interface Found {
  clip: Clip;
  track: Track;
}

function findClip(project: Project, clipId: string | undefined): Found | undefined {
  if (!clipId) return undefined;
  for (const track of project.timeline.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) return { clip, track };
  }
  return undefined;
}

const findText = (project: Project, clipId: string | undefined): TextClip | undefined => (project.textClips ?? []).find((item) => item.id === clipId);

function missingClip(project: Project, clipId: string | undefined, what: string): AgentResult {
  if (!clipId) return fail("Not done. Pass clipId, a clip from read_timeline.");
  if (findText(project, clipId)) return fail(`Not done. ${clipId} is a text clip. ${what}`);
  return fail(`Not done. There is no clip ${clipId}. Call read_timeline.`);
}

function sourceSize(project: Project, clip: Clip): Size | null {
  const item = project.mediaLibrary.items.find((media) => media.id === clip.mediaId);
  if (!item || item.type === "audio") return null;
  const size = interpretedDisplaySize(item);
  return size.width > 0 && size.height > 0 ? size : null;
}

/**
 * Run the actions as one undo step, then check. If an action is refused or the check fails, whatever was applied is
 * undone, so a "Not done" leaves the project as it was.
 */
async function runChecked(description: string, actions: Action[], check: (project: Project) => string | null, done: (project: Project) => string): Promise<AgentResult> {
  let error: string | undefined;
  let applied = 0;
  await runAsOneUndoStep(theCut(), description, async () => {
    for (const step of actions) {
      const result = await theCut().executeAction(step);
      if (!result.success) {
        error = result.error?.message ?? `${step.type} was refused.`;
        return;
      }
      applied += 1;
    }
  });
  if (!error) {
    const wrong = check(projectNow());
    if (wrong) error = wrong;
  }
  if (error) {
    if (applied > 0) await theCut().undo();
    syncAfter();
    return fail(`Not done. ${error}${applied > 0 ? " It was rolled back." : ""}`);
  }
  syncAfter();
  rememberVersion();
  return { text: `Done. ${done(projectNow())}` };
}

/** The speed engine holds freeze frames in memory: syncSpeeds puts the project's into it so preview and export draw them. */
function syncAfter(): void {
  syncSpeeds(theCut().project);
}

const near = (a: number, b: number, eps = 0.01) => Math.abs(a - b) <= eps;

function pointOf(value: unknown): Point | undefined {
  return isRecord(value) && typeof value.x === "number" && typeof value.y === "number" && Number.isFinite(value.x) && Number.isFinite(value.y) ? { x: value.x, y: value.y } : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// edit_transform

function requestFrom(input: Record<string, unknown>): TransformRequest | string {
  const request: TransformRequest = {};
  if (input.crop !== undefined) {
    if (!isRecord(input.crop)) return "crop is {left, right, top, bottom}.";
    const [left, right, top, bottom] = ["left", "right", "top", "bottom"].map((key) => num((input.crop as Record<string, unknown>)[key]));
    if (left === undefined || right === undefined || top === undefined || bottom === undefined) return "crop needs left, right, top and bottom (use 0 for none).";
    request.crop = { left, right, top, bottom };
  }
  if (input.fit !== undefined) {
    if (input.fit !== "fill" && input.fit !== "fit" && input.fit !== "none") return "fit is fill, fit or none.";
    request.fit = input.fit;
  }
  for (const key of ["zoom", "widthShare", "rotation", "opacity"] as const) {
    if (input[key] === undefined) continue;
    const value = num(input[key]);
    if (value === undefined) return `${key} is a number.`;
    request[key] = value;
  }
  for (const key of ["center", "position"] as const) {
    if (input[key] === undefined) continue;
    const value = pointOf(input[key]);
    if (!value) return `${key} is {x, y}.`;
    request[key] = value;
  }
  return request;
}

async function editTransform(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const clipId = str(input.clipId);
  const found = findClip(project, clipId);
  if (!found) return missingClip(project, clipId, "edit_transform is for video and image clips; use update_text for text.");
  const item = project.mediaLibrary.items.find((media) => media.id === found.clip.mediaId);
  if (item?.type === "audio") return fail(`Not done. ${clipId} is an audio clip; it has no picture to crop or place.`);
  if (found.track.locked) return fail(`Not done. ${found.track.name} is locked. Unlock it with manage_tracks first.`);
  const request = requestFrom(input);
  const blendMode = str(input.blendMode);
  const blendOpacity = num(input.blendOpacity);
  if (typeof request === "string") return fail(`Not done. ${request}`);
  if (blendMode !== undefined && !(BLEND_MODES as readonly string[]).includes(blendMode)) return fail(`Not done. blendMode is one of ${BLEND_MODES.join(", ")}.`);
  if (blendOpacity !== undefined && (blendOpacity < 0 || blendOpacity > 100)) return fail("Not done. blendOpacity is 0 to 100.");
  const canvas = canvasOf(project);
  const source = sourceSize(project, found.clip);
  const plan = planTransform(request, { current: found.clip.transform as unknown as TransformLike, source, canvas });
  if ("error" in plan) {
    if (blendMode === undefined && blendOpacity === undefined) return fail(`Not done. ${plan.error}`);
    if (Object.values(request).some((value) => value !== undefined)) return fail(`Not done. ${plan.error}`);
  }
  const actions: Action[] = [];
  const next = "error" in plan ? undefined : plan.transform;
  if (next) actions.push(action("transform/update", { clipId, transform: next, replace: true }));
  if (blendMode !== undefined) actions.push(action("clip/setBlendMode", { clipId, blendMode }));
  if (blendOpacity !== undefined) actions.push(action("clip/setBlendOpacity", { clipId, opacity: blendOpacity }));
  if (!actions.length) return fail("Not done. Pass at least one of crop, fit, zoom, center, widthShare, position, rotation, opacity, blendMode or blendOpacity.");
  const notes = "error" in plan ? [] : plan.notes;
  return runChecked(
    "Transform",
    actions,
    (after) => {
      const now = findClip(after, clipId)?.clip;
      if (!now) return `Clip ${clipId} is no longer on the timeline.`;
      if (next) {
        const t = now.transform;
        if (!near(t.scale.x, next.scale.x, 1e-3) || !near(t.scale.y, next.scale.y, 1e-3)) return `The clip's scale is ${t.scale.x}, not ${next.scale.x}.`;
        if (!near(t.position.x, next.position.x, 0.05) || !near(t.position.y, next.position.y, 0.05)) return `The clip's position is ${t.position.x}, ${t.position.y}, not ${next.position.x}, ${next.position.y}.`;
        if (!near(t.rotation, next.rotation, 1e-3) || !near(t.opacity, next.opacity, 1e-3)) return "The clip's rotation or opacity did not change as asked.";
        if ((t.fitMode ?? "contain") !== (next.fitMode ?? "contain")) return `The clip's fit is ${t.fitMode}, not ${next.fitMode}.`;
        const a = t.crop;
        const b = next.crop;
        if (Boolean(a) !== Boolean(b) || (a && b && ![a.x - b.x, a.y - b.y, a.width - b.width, a.height - b.height].every((d) => Math.abs(d) < 1e-4))) return "The clip's crop did not change as asked.";
      }
      if (blendMode !== undefined && (now.blendMode ?? "normal") !== blendMode) return `The clip's blend mode is ${now.blendMode ?? "normal"}, not ${blendMode}.`;
      if (blendOpacity !== undefined && (now.blendOpacity ?? 100) !== blendOpacity) return `The clip's blend opacity is ${now.blendOpacity ?? 100}, not ${blendOpacity}.`;
      return null;
    },
    (after) => {
      const now = findClip(after, clipId)!.clip;
      const bits = [`Clip ${clipId}: ${describeLook(now.transform as unknown as TransformLike, source, canvas)}.`];
      if (blendMode !== undefined) bits.push(`Blend mode ${blendMode}.`);
      if (blendOpacity !== undefined) bits.push(`Blend opacity ${blendOpacity}.`);
      return [...bits, ...notes.map((note) => note.charAt(0).toUpperCase() + note.slice(1))].join(" ");
    },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// set_keyframes

async function setKeyframes(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const clipId = str(input.clipId);
  const found = findClip(project, clipId);
  if (!found) return missingClip(project, clipId, "set_keyframes works on video, image and audio clips from read_timeline.");
  const property = str(input.property) as PictureProperty | "volume" | undefined;
  const allowed = ["zoom", "center", "position", "scale", "rotation", "opacity", "volume"];
  if (!property || !allowed.includes(property)) return fail(`Not done. property is one of ${allowed.join(", ")}.`);
  const rawPoints = Array.isArray(input.points) ? input.points : [];
  const points = rawPoints.map((entry) => (isRecord(entry) ? { time: num(entry.time), value: entry.value } : { time: undefined, value: undefined }));
  if (!points.length || points.some((entry) => entry.time === undefined || entry.value === undefined)) return fail("Not done. Pass points: a list of {time, value}, time in seconds from the clip's start.");
  const easing = (str(input.easing) ?? "linear") as Easing;
  if (!["linear", "ease", "hold"].includes(easing)) return fail("Not done. easing is linear, ease or hold.");
  if (found.track.locked) return fail(`Not done. ${found.track.name} is locked. Unlock it with manage_tracks first.`);
  const timed = points as Array<{ time: number; value: unknown }>;

  if (property === "volume") {
    const media = project.mediaLibrary.items.find((item) => item.id === found.clip.mediaId);
    if (media?.type === "image") return fail("Not done. A still has no sound, so there is no volume to animate.");
    if (timed.some((entry) => typeof entry.value !== "number")) return fail("Not done. volume values are numbers in dB (0 is the clip's own level).");
    const lane = volumeLane(timed as Array<{ time: number; value: number }>, easing, num(input.easeFrames), fpsOf(project), found.clip.duration);
    if ("error" in lane) return fail(`Not done. ${lane.error}`);
    return runChecked(
      "Volume keyframes",
      [action("audio/addAutomation", { clipId, points: lane.points })],
      (after) => {
        const got = findClip(after, clipId)?.clip.automation?.volume ?? [];
        if (got.length !== lane.points.length) return `The clip's volume lane has ${got.length} points, not ${lane.points.length}.`;
        return got.every((point, index) => near(point.time, lane.points[index].time, 1e-4) && near(point.value, lane.points[index].value, 1e-3)) ? null : "The clip's volume lane does not match what was asked.";
      },
      () => `Clip ${clipId} volume lane: ${timed.map((entry) => `${round(entry.time, 3)}s ${entry.value} dB`).join(" → ")}${num(input.easeFrames) ? ` (ramps of ${num(input.easeFrames)} frames, ${round((num(input.easeFrames) ?? 0) / fpsOf(project), 3)}s)` : ""} as ${lane.points.length} points.${lane.notes.length ? ` ${lane.notes.join(" ")}` : ""} The clip's own volume (${found.clip.volume}) is the level the lane multiplies from.`,
    );
  }

  const media = project.mediaLibrary.items.find((item) => item.id === found.clip.mediaId);
  if (media?.type === "audio") return fail(`Not done. ${clipId} is an audio clip. Only volume can be animated on it.`);
  const plan = planKeyframes(property as PictureProperty, timed, easing, {
    current: found.clip.transform as unknown as TransformLike,
    keyframes: found.clip.keyframes as unknown as KeyframeRecord[],
    duration: found.clip.duration,
    source: sourceSize(project, found.clip),
    canvas: canvasOf(project),
    newId: () => `keyframe-${crypto.randomUUID()}`,
  });
  if ("error" in plan) return fail(`Not done. ${plan.error}`);
  return runChecked(
    "Keyframes",
    [action("keyframe/setAll", { clipId, keyframes: plan.keyframes })],
    (after) => {
      const got = findClip(after, clipId)?.clip.keyframes ?? [];
      if (got.length !== plan.keyframes.length) return `The clip has ${got.length} keyframes, not ${plan.keyframes.length}.`;
      const key = (item: { time: number; property: string }) => `${item.property}@${round(item.time, 4)}`;
      const wanted = new Map(plan.keyframes.map((item) => [key(item), item.value]));
      for (const item of got) {
        const value = wanted.get(key(item));
        if (value === undefined || (typeof value === "number" && typeof item.value === "number" ? !near(value, item.value, 1e-3) : JSON.stringify(value) !== JSON.stringify(item.value))) return `Keyframe ${key(item)} is not what was asked.`;
      }
      return null;
    },
    () => `Clip ${clipId} ${plan.summary}, ${easing}, as ${plan.keyframes.length} keyframes in all (other properties' keyframes kept).${plan.notes.length ? ` ${plan.notes.join(" ")}` : ""}`,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// edit_freeze_frame

async function editFreezeFrame(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const mediaId = str(input.mediaId);
  const trackRequest = str(input.trackId);
  const sourceTime = num(input.sourceTime);
  const startTime = num(input.startTime);
  const fps = fpsOf(project);
  const frames = num(input.frames);
  const seconds = frames !== undefined ? frames / fps : num(input.duration);
  if (!mediaId || !trackRequest || sourceTime === undefined || startTime === undefined || seconds === undefined) return fail("Not done. Pass mediaId, sourceTime, frames (or duration), trackId and startTime.");
  if (frames !== undefined && num(input.duration) !== undefined) return fail("Not done. Pass frames or duration, not both.");
  if (!(seconds > 0) || (frames !== undefined && (!Number.isInteger(frames) || frames < 1))) return fail("Not done. frames is a whole number of 1 or more, duration is seconds above 0.");
  if (sourceTime < 0 || startTime < 0) return fail("Not done. sourceTime and startTime are 0 or more, in seconds.");
  const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
  if (!media) return fail(`Not done. There is no media ${mediaId}. Call read_media.`);
  if (media.type !== "video") return fail(`Not done. ${media.name} is ${media.type === "image" ? "a still, which already holds one frame: place it with edit_add_clip and a duration" : "audio, which has no frame to hold"}.`);
  const fileLength = media.metadata.duration;
  if (fileLength > 0 && sourceTime > fileLength - 1 / fps + 1e-6) return fail(`Not done. ${media.name} is ${secs(fileLength)} long, so there is no frame at ${secs(sourceTime)}.`);
  const target = trackForClip(project.timeline.tracks, trackRequest, "video");
  if ("error" in target) return fail(`Not done. ${target.error}`);
  const track = project.timeline.tracks.find((item) => item.id === target.trackId);
  if (track?.locked) return fail(`Not done. ${track.name} is locked.`);
  const clipId = crypto.randomUUID();
  const duration = Math.round(seconds * fps) / fps;
  const clip = {
    id: clipId,
    mediaId,
    trackId: target.trackId,
    startTime,
    duration,
    // The window is the held length, so the clip's own bounds are not stretched; the freeze frame holds source 0 of that window.
    inPoint: sourceTime,
    outPoint: sourceTime + duration,
    effects: [],
    audioEffects: [],
    transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, rotation: 0, anchor: { x: 0.5, y: 0.5 }, opacity: 1, fitMode: "contain" as const },
    volume: 0,
    keyframes: [],
    freezeFrames: [{ id: `freeze-${crypto.randomUUID()}`, clipId, sourceTime: 0, startTime: 0, duration }],
  } as unknown as Clip;
  const actions = [
    ...(target.add ? [action("track/add", target.add)] : []),
    action("clip/add", { trackId: target.trackId, mediaId, startTime, clipId, sourceClip: clip }),
  ];
  const result = await runChecked(
    "Freeze frame",
    actions,
    (after) => {
      const found = findClip(after, clipId);
      if (!found) return "The held clip is not on the timeline.";
      if (found.track.id !== target.trackId || !near(found.clip.startTime, startTime, 1e-3)) return `The held clip is at ${secs(found.clip.startTime)}, not ${secs(startTime)}.`;
      if (!near(found.clip.duration, duration, 1e-3) || !near(found.clip.inPoint, sourceTime, 1e-3)) return "The held clip does not have the length or source frame asked for.";
      if (found.clip.freezeFrames?.length !== 1) return "The freeze frame was not kept on the clip.";
      return null;
    },
    () => `Placed ${media.name}'s frame at ${secs(sourceTime)} on ${track?.name ?? "a new track"}: clip ${clipId} at ${secs(startTime)} for ${secs(duration)} (${Math.round(duration * fps)} frames at ${fps} fps), muted.`,
  );
  if (result.isError) return result;
  // The preview and export read the held frame from the speed engine: check that it does.
  const engine = getLoadedEngineModules()?.getSpeedEngine();
  if (engine && duration > 1 / fps) {
    const early = engine.getSourceTimeAtPlaybackTime(clipId, 0);
    const late = engine.getSourceTimeAtPlaybackTime(clipId, duration - 1 / fps);
    if (!near(early, late, 1e-6)) {
      await theCut().undo();
      return fail("Not done. The editor's speed engine did not hold the frame, so the clip was not kept. It was rolled back.");
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// edit_duplicate_clip

async function editDuplicateClip(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const clipId = str(input.clipId);
  const trackRequest = str(input.trackId);
  const text = findText(project, clipId);
  const found = findClip(project, clipId);
  if (!found && !text) return fail(clipId ? `Not done. There is no clip ${clipId}. Call read_timeline.` : "Not done. Pass clipId, a clip from read_timeline.");
  const startTime = num(input.startTime) ?? (found ? found.clip.startTime : text!.startTime);
  if (startTime < 0) return fail("Not done. startTime is 0 or more.");
  const tracks = project.timeline.tracks;
  const sourceTrack = found ? found.track : tracks.find((track) => track.id === text!.trackId);
  const newId = crypto.randomUUID();
  const actions: Action[] = [];
  let trackId: string;
  if (trackRequest) {
    const media = found ? project.mediaLibrary.items.find((item) => item.id === found.clip.mediaId) : undefined;
    const target = found ? trackForClip(tracks, trackRequest, media?.type === "image" || media?.type === "audio" || media?.type === "video" ? media.type : undefined) : (tracks.some((track) => track.id === trackRequest && track.type === "text") ? { trackId: trackRequest } : ensureTrackByName(tracks, trackRequest));
    if ("error" in target) return fail(`Not done. ${target.error}`);
    if (target.add) actions.push(action("track/add", target.add));
    trackId = target.trackId;
  } else {
    if (!sourceTrack) return fail("Not done. The clip's track was not found.");
    trackId = `track-${crypto.randomUUID()}`;
    const position = Math.max(0, tracks.findIndex((track) => track.id === sourceTrack.id));
    actions.push(action("track/add", { trackType: sourceTrack.type, trackId, name: `${sourceTrack.name} copy`, role: sourceTrack.role ?? "general", mode: "standard", position }));
  }
  if (found) {
    const copy = { ...structuredClone(found.clip), id: newId, trackId, startTime } as Clip;
    actions.push(action("clip/add", { trackId, mediaId: found.clip.mediaId, startTime, clipId: newId, sourceClip: copy }));
    const masks = (project.masks ?? []).filter((mask) => mask.clipId === clipId);
    if (masks.length) actions.push(action("mask/setAll", { masks: [...(project.masks ?? []), ...masks.map((mask) => ({ ...structuredClone(mask), id: crypto.randomUUID(), clipId: newId, keyframes: mask.keyframes.map((key) => ({ ...structuredClone(key), id: crypto.randomUUID() })) }))] }));
  } else {
    actions.push(action("text/create", { clip: { ...structuredClone(text!), id: newId, trackId, startTime } }));
  }
  const maskCount = (project.masks ?? []).filter((mask) => mask.clipId === clipId).length;
  const result = await runChecked(
    "Duplicate clip",
    actions,
    (after) => {
      const copy: Clip | TextClip | undefined = found ? findClip(after, newId)?.clip : findText(after, newId);
      if (!copy) return "The copy is not on the timeline.";
      if (!near(copy.startTime, startTime, 1e-3)) return `The copy is at ${secs(copy.startTime)}, not ${secs(startTime)}.`;
      if (found && JSON.stringify((copy as Clip).transform) !== JSON.stringify(found.clip.transform)) return "The copy's transform differs from the original's.";
      if (found && (copy as Clip).effects.length !== found.clip.effects.length) return "The copy's effects differ from the original's.";
      if (found && (after.masks ?? []).filter((mask) => mask.clipId === newId).length !== maskCount) return "The copy's masks differ from the original's.";
      return null;
    },
    () => `Copied ${clipId} to ${newId} at ${secs(startTime)} on ${actions.some((step) => step.type === "track/add") ? "a new track just above" : "the track"} ${trackRequest ? trackId : `(${trackId})`}${found ? `, with the same transform, ${found.clip.effects.length} effect${found.clip.effects.length === 1 ? "" : "s"}, colour grade, keyframes${maskCount ? ` and ${maskCount} mask${maskCount === 1 ? "" : "s"}` : ""}` : ", with the same style"}.`,
  );
  return result;
}

function ensureTrackByName(tracks: readonly Track[], name: string): { trackId: string; add?: object } | { error: string } {
  if (name.trim().toLowerCase() === "titles") return ensureTrack(tracks, "titles");
  return { error: `There is no text track ${name}. Pass a text track id from read_timeline, or Titles.` };
}

// ---------------------------------------------------------------------------------------------------------------
// apply_effect

async function applyEffect(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const clipId = str(input.clipId);
  const found = findClip(project, clipId);
  if (!found) return missingClip(project, clipId, "apply_effect works on video and image clips from read_timeline.");
  const media = project.mediaLibrary.items.find((item) => item.id === found.clip.mediaId);
  if (media?.type === "audio") return fail(`Not done. ${clipId} is an audio clip; video effects need a picture.`);
  if (found.track.locked) return fail(`Not done. ${found.track.name} is locked.`);
  const requested = str(input.effect)?.toLowerCase();
  if (!requested) return fail("Not done. Pass effect, a name from the tool's list.");
  const type = EFFECT_ALIASES[requested] ?? requested;
  if (!EFFECT_NAMES.includes(type)) return fail(`Not done. The editor has no effect called ${requested}. It offers: ${[...EFFECT_NAMES, "drop-shadow"].join(", ")}.`);
  const own = isRecord(input.params) ? input.params : {};
  const existing = found.clip.effects.filter((effect) => effect.type === type);

  if (input.remove === true) {
    if (!existing.length) return fail(`Not done. Clip ${clipId} has no ${type} effect to remove. It has: ${found.clip.effects.map((effect) => effect.type).join(", ") || "none"}.`);
    return runChecked(
      "Remove effect",
      existing.map((effect) => action("effect/remove", { clipId, effectId: effect.id })),
      (after) => (findClip(after, clipId)?.clip.effects.some((effect) => effect.type === type) ? `The ${type} effect is still on the clip.` : null),
      () => `Removed ${existing.length === 1 ? "the" : existing.length} ${type} effect${existing.length === 1 ? "" : "s"} from clip ${clipId}.`,
    );
  }

  // Sizes the person gives are canvas pixels; the editor runs effects on the footage's own pixels.
  const canvas = canvasOf(project);
  const source = sourceSize(project, found.clip);
  let scale = 1;
  if (source) {
    const look = lookOf(found.clip.transform as unknown as TransformLike, source, canvas);
    const visible = (found.clip.transform.crop?.width ?? 1) * source.width;
    scale = look.drawn.width > 0 ? visible / look.drawn.width : 1;
  }
  const given: Record<string, unknown> = { ...own };
  const notes: string[] = [];
  if (type === "blur") {
    const radius = typeof own.radius === "number" ? own.radius : existing.length ? undefined : 10;
    if (radius !== undefined) {
      if (radius < 0 || radius > 500) return fail("Not done. blur radius is 0 to 500 pixels at the canvas size.");
      given.radius = round(radius * scale, 2);
      if (typeof given.radius === "number" && given.radius > 10) notes.push("the editor's GPU blur is capped at 10 pixels of the footage's own resolution, so a larger radius may draw as 10; use a mask or a second blur on a copy for more.");
      if (Math.abs(scale - 1) > 0.01) notes.push(`radius ${radius}px at canvas size is ${given.radius}px in the footage's own pixels (the picture is drawn at ${round(1 / scale, 3)}× its pixels).`);
    }
  }
  if (type === "shadow") {
    const base = existing.length ? {} : { blur: 12, opacity: 0.5, offsetX: 0, offsetY: 6, color: "#000000" };
    for (const [key, value] of Object.entries({ ...base, ...own })) given[key] = value;
    for (const key of ["blur", "offsetX", "offsetY"]) if (typeof given[key] === "number") given[key] = round((given[key] as number) * scale, 2);
    if (typeof given.opacity === "number" && (given.opacity < 0 || given.opacity > 1)) return fail("Not done. drop-shadow opacity is 0 to 1.");
    if (given.color !== undefined && !hexOk(given.color) && typeof given.color !== "string") return fail("Not done. drop-shadow color is a hex colour such as #000000.");
    notes.push("On a fully opaque picture the editor insets the picture a little (up to 15%) to make room for the shadow; a picture with transparent edges is shadowed at full size.");
  }
  const modules = getLoadedEngineModules() ?? (await loadEngineModules());
  const effectId = `effect-${crypto.randomUUID()}`;
  const actions: Action[] = existing.length
    ? [action("effect/update", { clipId, effectId: existing[0].id, params: { ...existing[0].params, ...given } })]
    : [action("effect/add", { clipId, effectType: type, params: modules.withEffectDefaults(type as never, given as never) ?? given, effectId })];
  return runChecked(
    existing.length ? "Change effect" : "Add effect",
    actions,
    (after) => {
      const now = findClip(after, clipId)?.clip.effects.filter((effect) => effect.type === type) ?? [];
      if (!now.length) return `The ${type} effect is not on the clip.`;
      const target = existing.length ? now.find((effect) => effect.id === existing[0].id) : now.find((effect) => effect.id === effectId);
      if (!target || !target.enabled) return `The ${type} effect is not switched on.`;
      for (const [key, value] of Object.entries(given)) {
        const got = target.params[key];
        if (typeof value === "number" ? typeof got !== "number" || !near(got, value, 1e-3) : got !== value) return `The effect's ${key} is ${JSON.stringify(got)}, not ${JSON.stringify(value)}.`;
      }
      return null;
    },
    () => `${existing.length ? "Changed" : "Added"} ${type === "shadow" ? "drop shadow (the editor's shadow effect)" : type} on clip ${clipId}: ${JSON.stringify(given)}.${notes.length ? ` ${notes.join(" ")}` : ""}`,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Text

interface FontAnswer {
  family: string;
  note: string;
}

/** The family to draw with: the one asked for if it is installed or can be fetched, else a fallback, else a serif or sans like it. */
async function usableFont(font: string, fallbacks: readonly string[], weight: number): Promise<FontAnswer> {
  const availability = createBrowserFontAvailability();
  const generic = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui"]);
  const attempt = async (family: string) => {
    if (generic.has(family.toLowerCase())) return;
    try {
      await ensureFontFamily(family, weight);
    } catch {
      /* offline or not in the catalog: the checks below say whether it can be drawn */
    }
  };
  for (const family of [font, ...fallbacks]) await attempt(family);
  const has = (family: string) => generic.has(family.toLowerCase()) || availability.isLoaded(family) || availability.isInstalled(family) || (availability.isBuiltIn(family) && ["Inter", "Geist", "Geist Mono"].includes(family));
  return chooseFont(font, fallbacks, has, DEFAULT_TEXT_STYLE.fontFamily);
}

function measurer(style: { fontFamily: string; fontWeight: string | number; fontStyle: string }): (line: string) => number {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  return (line) => {
    if (!context) return line.length * 55;
    context.font = `${style.fontStyle === "italic" ? "italic " : ""}${style.fontWeight} 100px ${JSON.stringify(style.fontFamily)}, sans-serif`;
    return context.measureText(line).width;
  };
}

interface TextRequest {
  text?: string;
  start?: number;
  end?: number;
  font?: string;
  fallbackFonts?: string[];
  bold?: boolean;
  italic?: boolean;
  uppercase?: boolean;
  size?: number;
  widthShare?: number;
  color?: string;
  outline?: false | { width: number; color?: string };
  shadow?: false | { blur: number; opacity: number; offsetX?: number; offsetY?: number; color?: string };
  center?: Point;
  align?: "left" | "center" | "right";
  animation?: string;
}

function textRequestFrom(raw: unknown): TextRequest | string {
  if (!isRecord(raw)) return "Each text is an object with text, start and end.";
  const out: TextRequest = {};
  if (raw.text !== undefined) {
    if (typeof raw.text !== "string" || !raw.text.trim()) return "text is the words to show.";
    out.text = raw.text;
  }
  for (const key of ["start", "end", "size", "widthShare"] as const) {
    if (raw[key] === undefined) continue;
    const value = num(raw[key]);
    if (value === undefined) return `${key} is a number.`;
    out[key] = value;
  }
  if (out.size !== undefined && (out.size < 6 || out.size > 1000)) return "size is pixels from 6 to 1000.";
  if (out.widthShare !== undefined && (out.widthShare < 0.02 || out.widthShare > 2)) return "widthShare is 0.02 to 2 (a share of the canvas width).";
  if (out.size !== undefined && out.widthShare !== undefined) return "Pass size or widthShare, not both.";
  if (raw.font !== undefined) {
    if (typeof raw.font !== "string") return "font is a family name.";
    out.font = raw.font.trim();
  }
  if (raw.fallbackFonts !== undefined) {
    if (!Array.isArray(raw.fallbackFonts) || raw.fallbackFonts.some((item) => typeof item !== "string")) return "fallbackFonts is a list of family names.";
    out.fallbackFonts = raw.fallbackFonts as string[];
  }
  for (const key of ["bold", "italic", "uppercase"] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "boolean") return `${key} is true or false.`;
    out[key] = raw[key] as boolean;
  }
  if (raw.color !== undefined) {
    if (!hexOk(raw.color)) return "color is a hex colour such as #F4DE43.";
    out.color = raw.color.trim();
  }
  if (raw.outline !== undefined) {
    if (raw.outline === false) out.outline = false;
    else if (isRecord(raw.outline) && num(raw.outline.width) !== undefined) {
      if (raw.outline.color !== undefined && !hexOk(raw.outline.color)) return "outline.color is a hex colour.";
      out.outline = { width: num(raw.outline.width)!, ...(raw.outline.color ? { color: String(raw.outline.color) } : {}) };
    } else return "outline is {width, color} or false.";
  }
  if (raw.shadow !== undefined) {
    if (raw.shadow === false) out.shadow = false;
    else if (isRecord(raw.shadow) && num(raw.shadow.blur) !== undefined && num(raw.shadow.opacity) !== undefined) {
      if (raw.shadow.color !== undefined && !hexOk(raw.shadow.color)) return "shadow.color is a hex colour.";
      out.shadow = { blur: num(raw.shadow.blur)!, opacity: num(raw.shadow.opacity)!, ...(num(raw.shadow.offsetX) !== undefined ? { offsetX: num(raw.shadow.offsetX)! } : {}), ...(num(raw.shadow.offsetY) !== undefined ? { offsetY: num(raw.shadow.offsetY)! } : {}), ...(raw.shadow.color ? { color: String(raw.shadow.color) } : {}) };
      if (out.shadow.opacity < 0 || out.shadow.opacity > 1) return "shadow.opacity is 0 to 1.";
    } else return "shadow is {blur, opacity} (offsetX, offsetY, color optional) or false.";
  }
  if (raw.center !== undefined) {
    const point = pointOf(raw.center);
    if (!point || point.x < -0.5 || point.x > 1.5 || point.y < -0.5 || point.y > 1.5) return "center is {x, y} of the canvas, each 0 to 1.";
    out.center = point;
  }
  if (raw.align !== undefined) {
    if (raw.align !== "left" && raw.align !== "center" && raw.align !== "right") return "align is left, center or right.";
    out.align = raw.align;
  }
  if (raw.animation !== undefined && raw.animation !== "none") return "animation can only be none: the text cuts on and off.";
  return out;
}

/** The style a text should have: what it was (or the default), changed by the request. Returns what happened with the font. */
async function textStyleFor(request: TextRequest, base: TextStyle | undefined, text: string, project: Project): Promise<{ style: TextStyle; fontNote: string; sizeNote: string } | { error: string }> {
  const canvas = canvasOf(project);
  const bold = request.bold ?? (base ? base.fontWeight === "bold" || Number(base.fontWeight) >= 600 : true);
  const italic = request.italic ?? (base ? base.fontStyle === "italic" : false);
  let family = base?.fontFamily ?? DEFAULT_TEXT_STYLE.fontFamily;
  let fontNote = "";
  if (request.font) {
    const answer = await usableFont(request.font, request.fallbackFonts ?? [], bold ? 700 : 400);
    family = answer.family;
    fontNote = answer.note || `Font ${family}.`;
  }
  const fontWeight: TextStyle["fontWeight"] = bold ? "bold" : "normal";
  let size = request.size ?? base?.fontSize ?? Math.round(Math.min(canvas.width * 0.075, canvas.height * 0.09));
  let sizeNote = "";
  if (request.widthShare !== undefined) {
    size = sizeForWidthShare(text, request.widthShare, canvas.width, measurer({ fontFamily: family, fontWeight, fontStyle: italic ? "italic" : "normal" }));
    sizeNote = `Size ${size}px, so the widest line is about ${Math.round(request.widthShare * 100)}% of the canvas width.`;
  }
  const colorIn = request.color ?? base?.color ?? "#FFFFFF";
  let style: TextStyle = { ...DEFAULT_TEXT_STYLE, ...(base ?? {}), fontFamily: family, fontSize: size, fontWeight, fontStyle: italic ? "italic" : "normal", color: colorIn, textAlign: request.align ?? base?.textAlign ?? "center" };
  if (!base) style = { ...style, strokeWidth: 0, strokeColor: undefined, shadowColor: "rgba(0, 0, 0, 0.6)", shadowBlur: Math.round(size * 0.3), shadowOffsetX: 0, shadowOffsetY: Math.round(size * 0.04) };
  if (request.outline === false) style = { ...style, strokeWidth: 0 };
  else if (request.outline) style = { ...style, strokeWidth: request.outline.width, strokeColor: request.outline.color ?? style.strokeColor ?? "#000000" };
  if (request.shadow === false) style = { ...style, shadowColor: undefined, shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0 };
  else if (request.shadow) {
    const color = colorWithOpacity(request.shadow.color ?? "#000000", request.shadow.opacity);
    if (typeof color !== "string") return { error: color.error };
    style = { ...style, shadowColor: color, shadowBlur: request.shadow.blur, shadowOffsetX: request.shadow.offsetX ?? 0, shadowOffsetY: request.shadow.offsetY ?? Math.round(size * 0.04) };
  }
  return { style, fontNote, sizeNote };
}

async function addTexts(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const list = Array.isArray(input.texts) ? input.texts : [];
  if (!list.length) return fail("Not done. Pass texts: a list of {text, start, end, ...}.");
  const fps = fpsOf(project);
  const actions: Action[] = [];
  const trackRequest = str(input.trackId);
  let trackId: string;
  if (trackRequest) {
    const existing = project.timeline.tracks.find((track) => track.id === trackRequest);
    if (existing) {
      if (existing.type !== "text") return fail(`Not done. ${existing.name} is a ${existing.type} track. Pass a text track id from read_timeline, or leave trackId out.`);
      if (existing.locked) return fail(`Not done. ${existing.name} is locked.`);
      trackId = existing.id;
    } else {
      const made = ensureTrackByName(project.timeline.tracks, trackRequest);
      if ("error" in made) return fail(`Not done. ${made.error}`);
      if (made.add) actions.push(action("track/add", made.add));
      trackId = made.trackId;
    }
  } else {
    const made = ensureTrack(project.timeline.tracks, "titles");
    if (made.add) actions.push(action("track/add", made.add));
    trackId = made.trackId;
  }
  const placed: Array<{ id: string; text: string; start: number; duration: number; startFrame: number; endFrame: number; notes: string[] }> = [];
  const said: string[] = [];
  for (const [index, raw] of list.entries()) {
    const request = textRequestFrom(raw);
    const label = `Text ${index + 1}`;
    if (typeof request === "string") return fail(`Not done. ${label}: ${request}`);
    if (!request.text || request.start === undefined || request.end === undefined) return fail(`Not done. ${label} needs text, start and end (timeline seconds).`);
    const span = frameSpan(request.start, request.end, fps);
    if ("error" in span) return fail(`Not done. ${label}: ${span.error}`);
    const text = request.uppercase ? request.text.toUpperCase() : request.text;
    const made = await textStyleFor(request, undefined, text, project);
    if ("error" in made) return fail(`Not done. ${label}: ${made.error}`);
    const center = request.center ?? { x: 0.5, y: 0.5 };
    const clip: TextClip = {
      id: crypto.randomUUID(),
      trackId,
      startTime: span.start,
      duration: span.duration,
      text,
      style: made.style,
      transform: { ...DEFAULT_TEXT_TRANSFORM, position: { x: center.x, y: center.y } },
      keyframes: [],
    };
    actions.push(action("text/create", { clip }));
    const notes = [made.fontNote, made.sizeNote].filter(Boolean);
    if (span.changed) notes.push(`start and end were rounded to frames ${span.startFrame}–${span.endFrame} (${secs(span.start)}–${secs(span.start + span.duration)}) at ${fps} fps.`);
    placed.push({ id: clip.id, text, start: span.start, duration: span.duration, startFrame: span.startFrame, endFrame: span.endFrame, notes });
    said.push(`“${text.length > 30 ? `${text.slice(0, 30)}…` : text}” ${secs(span.start)}–${secs(span.start + span.duration)} (clip ${clip.id})${notes.length ? ` — ${notes.join(" ")}` : ""}`);
  }
  return runChecked(
    "Add text",
    actions,
    (after) => {
      for (const item of placed) {
        const clip = findText(after, item.id);
        if (!clip) return `The text “${item.text}” is not on the timeline.`;
        if (clip.text !== item.text || !near(clip.startTime, item.start, 1e-4) || !near(clip.duration, item.duration, 1e-4)) return `The text “${item.text}” is not where it should be.`;
        if (after.timeline.tracks.find((track) => track.id === clip.trackId)?.type !== "text") return "The text is not on a text track.";
      }
      return null;
    },
    (after) => `Added ${placed.length} text${placed.length === 1 ? "" : "s"} on ${after.timeline.tracks.find((track) => track.id === trackId)?.name ?? trackId}: ${said.join("; ")}.`,
  );
}

async function updateText(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const clipId = str(input.clipId);
  const clip = findText(project, clipId);
  if (!clip) return fail(clipId ? `Not done. There is no text clip ${clipId}. Call read_timeline.${findClip(project, clipId) ? " That is a picture clip: use edit_transform." : ""}` : "Not done. Pass clipId, a text clip from read_timeline.");
  const track = project.timeline.tracks.find((item) => item.id === clip.trackId);
  if (track?.locked) return fail(`Not done. ${track.name} is locked.`);
  const request = textRequestFrom(input);
  if (typeof request === "string") return fail(`Not done. ${request}`);
  const fps = fpsOf(project);
  const updates: { -readonly [K in keyof TextClip]?: TextClip[K] } = {};
  const notes: string[] = [];
  let text = request.text ?? clip.text;
  if (request.uppercase === true) text = text.toUpperCase();
  if (text !== clip.text) updates.text = text;
  let start = clip.startTime;
  let duration = clip.duration;
  if (request.start !== undefined || request.end !== undefined) {
    const span = frameSpan(request.start ?? clip.startTime, request.end ?? clip.startTime + clip.duration, fps);
    if ("error" in span) return fail(`Not done. ${span.error}`);
    start = span.start;
    duration = span.duration;
    updates.startTime = start;
    updates.duration = duration;
    if (span.changed) notes.push(`start and end were rounded to frames ${span.startFrame}–${span.endFrame} (${secs(start)}–${secs(start + duration)}) at ${fps} fps.`);
  }
  const styleKeys = ["font", "bold", "italic", "size", "widthShare", "color", "outline", "shadow", "align"] as const;
  if (styleKeys.some((key) => request[key] !== undefined) || (request.uppercase !== undefined && text !== clip.text) || (request.text !== undefined && request.size === undefined && request.widthShare === undefined && false)) {
    const made = await textStyleFor(request, clip.style, text, project);
    if ("error" in made) return fail(`Not done. ${made.error}`);
    updates.style = made.style;
    notes.push(...[made.fontNote, made.sizeNote].filter(Boolean));
  }
  if (request.center) updates.transform = { ...clip.transform, position: { x: request.center.x, y: request.center.y } };
  if (!Object.keys(updates).length) return fail("Not done. Pass at least one thing to change: text, start, end, font, bold, italic, uppercase, size, widthShare, color, outline, shadow, center or align.");
  return runChecked(
    "Change text",
    [action("text/update", { clipId, updates })],
    (after) => {
      const now = findText(after, clipId);
      if (!now) return "The text clip is gone.";
      if (updates.text !== undefined && now.text !== updates.text) return `The text reads “${now.text}”, not “${updates.text}”.`;
      if (updates.startTime !== undefined && (!near(now.startTime, start, 1e-4) || !near(now.duration, duration, 1e-4))) return "The text's start and length did not change as asked.";
      if (updates.style && (now.style.fontFamily !== updates.style.fontFamily || now.style.color !== updates.style.color || now.style.fontSize !== updates.style.fontSize)) return "The text's style did not change as asked.";
      if (updates.transform && (!near(now.transform.position.x, updates.transform.position.x, 1e-4) || !near(now.transform.position.y, updates.transform.position.y, 1e-4))) return "The text's place did not change as asked.";
      return null;
    },
    (after) => {
      const now = findText(after, clipId)!;
      return `Text ${clipId}: “${now.text.length > 40 ? `${now.text.slice(0, 40)}…` : now.text}” ${secs(now.startTime)}–${secs(now.startTime + now.duration)}, ${now.style.fontFamily} ${now.style.fontSize}px ${now.style.color}.${notes.length ? ` ${notes.join(" ")}` : ""}`;
    },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// manage_tracks

async function manageTracks(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const kind = str(input.action);
  const tracks = project.timeline.tracks;
  const trackId = str(input.trackId);
  const track = tracks.find((item) => item.id === trackId);
  const needTrack = () => (track ? null : fail(trackId ? `Not done. There is no track ${trackId}. Call read_timeline.` : "Not done. Pass trackId, a track id from read_timeline."));
  if (kind === "add") {
    const type = str(input.type);
    if (type !== "video" && type !== "audio" && type !== "text") return fail("Not done. For add, pass type: video, audio or text.");
    const position = num(input.position);
    if (position !== undefined && (!Number.isInteger(position) || position < 0)) return fail("Not done. position is a whole number from 0 (the top).");
    const at = Math.min(position ?? (type === "audio" ? tracks.length : type === "text" ? 0 : tracks.findIndex((item) => item.type === "audio") === -1 ? tracks.length : tracks.findIndex((item) => item.type === "audio")), tracks.length);
    const id = `track-${crypto.randomUUID()}`;
    const name = str(input.name) ?? { video: "Video", audio: "Audio", text: "Text" }[type];
    return runChecked(
      "Add track",
      [action("track/add", { trackType: type, trackId: id, name, role: type === "audio" ? "general" : "general", mode: "standard", position: at })],
      (after) => {
        const index = after.timeline.tracks.findIndex((item) => item.id === id);
        if (index < 0) return "The track was not added.";
        const made = after.timeline.tracks[index];
        return made.type === type && made.name === name && index === at ? null : `The new track is a ${made.type} track named ${made.name} at place ${index}, not a ${type} track named ${name} at ${at}.`;
      },
      () => `Added the ${type} track “${name}” (${id}) at place ${at} of ${tracks.length + 1} (0 is the top).`,
    );
  }
  const missing = needTrack();
  if (missing) return missing;
  const current = track!;
  const index = tracks.findIndex((item) => item.id === current.id);
  switch (kind) {
    case "remove":
      return runChecked("Remove track", [action("track/remove", { trackId: current.id })], (after) => (after.timeline.tracks.some((item) => item.id === current.id) ? "The track is still there." : null), () => `Removed the track “${current.name}” (${current.id})${current.clips.length ? ` and its ${current.clips.length} clip${current.clips.length === 1 ? "" : "s"}` : ""}.`);
    case "rename": {
      const name = str(input.name);
      if (!name) return fail("Not done. For rename, pass name.");
      return runChecked("Rename track", [action("track/rename", { trackId: current.id, name })], (after) => (after.timeline.tracks.find((item) => item.id === current.id)?.name === name ? null : "The track's name did not change."), () => `Renamed “${current.name}” to “${name}”.`);
    }
    case "reorder": {
      const position = num(input.position);
      if (position === undefined || !Number.isInteger(position) || position < 0 || position >= tracks.length) return fail(`Not done. For reorder, pass position: a whole number from 0 (top) to ${tracks.length - 1}.`);
      return runChecked("Reorder track", [action("track/reorder", { trackId: current.id, newPosition: position })], (after) => (after.timeline.tracks.findIndex((item) => item.id === current.id) === position ? null : `The track is at place ${after.timeline.tracks.findIndex((item) => item.id === current.id)}, not ${position}.`), () => `Moved “${current.name}” from place ${index} to ${position} (0 is the top, drawn over the tracks below it).`);
    }
    case "mute":
    case "unmute":
      return runChecked(kind, [action("track/mute", { trackId: current.id, muted: kind === "mute" })], (after) => (after.timeline.tracks.find((item) => item.id === current.id)?.muted === (kind === "mute") ? null : "The track's mute did not change."), () => `${kind === "mute" ? "Muted" : "Unmuted"} “${current.name}”.`);
    case "lock":
    case "unlock":
      return runChecked(kind, [action("track/lock", { trackId: current.id, locked: kind === "lock" })], (after) => (after.timeline.tracks.find((item) => item.id === current.id)?.locked === (kind === "lock") ? null : "The track's lock did not change."), () => `${kind === "lock" ? "Locked" : "Unlocked"} “${current.name}”.`);
    case "hide":
    case "show":
      return runChecked(kind, [action("track/hide", { trackId: current.id, hidden: kind === "hide" })], (after) => (after.timeline.tracks.find((item) => item.id === current.id)?.hidden === (kind === "hide") ? null : "The track's visibility did not change."), () => `${kind === "hide" ? "Hid" : "Showed"} “${current.name}”.`);
    default:
      return fail("Not done. action is one of add, remove, rename, reorder, mute, unmute, lock, unlock, hide, show.");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// manage_masks

async function refreshMaskCache(): Promise<void> {
  try {
    const engine = await useEngineStore.getState().getMaskEngine();
    engine.loadMasks(projectNow().masks ?? []);
  } catch {
    /* the cache is rebuilt by the next project sync */
  }
}

function describeMask(mask: Mask): string {
  const points = mask.path.points;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const box = `x ${round(Math.min(...xs), 3)}–${round(Math.max(...xs), 3)}, y ${round(Math.min(...ys), 3)}–${round(Math.max(...ys), 3)}`;
  return `${mask.id}: ${mask.type}, ${box}, feather ${mask.feathering}, expansion ${mask.expansion}, opacity ${mask.opacity}${mask.inverted ? ", inverted" : ""}, ${mask.appliesTo ?? "visibility"}`;
}

async function manageMasks(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const clipId = str(input.clipId);
  const found = findClip(project, clipId);
  if (!found) return missingClip(project, clipId, "manage_masks works on video and image clips from read_timeline.");
  const kind = str(input.action);
  const all = project.masks ?? [];
  const mine = all.filter((mask) => mask.clipId === clipId);
  if (kind === "list") return { text: mine.length ? `Clip ${clipId} has ${mine.length} mask${mine.length === 1 ? "" : "s"}:\n${mine.map(describeMask).join("\n")}` : `Clip ${clipId} has no masks.` };
  if (found.track.locked) return fail(`Not done. ${found.track.name} is locked.`);
  const fields = (): Partial<Mask> | string => {
    const out: Partial<Mask> = {};
    for (const [key, name, low, high] of [["feather", "feathering", 0, 100], ["expansion", "expansion", -100, 100], ["opacity", "opacity", 0, 1]] as const) {
      if (input[key] === undefined) continue;
      const value = num(input[key]);
      if (value === undefined || value < low || value > high) return `${key} is a number from ${low} to ${high}.`;
      (out as Record<string, unknown>)[name] = value;
    }
    if (input.inverted !== undefined) {
      if (typeof input.inverted !== "boolean") return "inverted is true or false.";
      out.inverted = input.inverted;
    }
    if (input.appliesTo !== undefined) {
      if (input.appliesTo !== "visibility" && input.appliesTo !== "effects") return "appliesTo is visibility or effects.";
      out.appliesTo = input.appliesTo;
    }
    return out;
  };
  const shapePath = (): { path: Mask["path"] } | string | undefined => {
    const shape = str(input.shape);
    if (input.rect !== undefined || input.ellipse !== undefined || shape) {
      if (shape === "ellipse" || (input.ellipse !== undefined && shape !== "rectangle")) {
        const e = isRecord(input.ellipse) ? input.ellipse : { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.25 };
        const [cx, cy, rx, ry] = [num(e.cx), num(e.cy), num(e.rx), num(e.ry)];
        if ([cx, cy, rx, ry].some((value) => value === undefined)) return "ellipse is {cx, cy, rx, ry}, each 0 to 1 of the frame.";
        return { path: shapeToPath({ type: "ellipse", cx: cx!, cy: cy!, rx: rx!, ry: ry! }) };
      }
      const r = isRecord(input.rect) ? input.rect : { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
      const [x, y, width, height] = [num(r.x), num(r.y), num(r.width), num(r.height)];
      if ([x, y, width, height].some((value) => value === undefined)) return "rect is {x, y, width, height}, each 0 to 1 of the frame.";
      return { path: shapeToPath({ type: "rectangle", x: x!, y: y!, width: width!, height: height! }) };
    }
    return undefined;
  };
  const changes = fields();
  if (typeof changes === "string") return fail(`Not done. ${changes}`);
  const geometry = shapePath();
  if (typeof geometry === "string") return fail(`Not done. ${geometry}`);
  let next: Mask[];
  let maskId = str(input.maskId);
  if (kind === "add") {
    maskId = crypto.randomUUID();
    const made: Mask = { id: maskId, clipId: clipId!, type: "shape", path: geometry?.path ?? createDefaultPath(), feathering: 0, expansion: 0, opacity: 1, inverted: false, keyframes: [], ...changes };
    next = [...all, made];
  } else if (kind === "update" || kind === "remove") {
    if (!maskId || !mine.some((mask) => mask.id === maskId)) return fail(`Not done. ${maskId ? `Clip ${clipId} has no mask ${maskId}.` : "Pass maskId."} ${mine.length ? `Its masks: ${mine.map((mask) => mask.id).join(", ")}.` : "It has no masks."}`);
    next = kind === "remove" ? all.filter((mask) => mask.id !== maskId) : all.map((mask) => (mask.id === maskId ? { ...mask, ...changes, ...(geometry ? { path: geometry.path } : {}) } : mask));
    if (kind === "update" && !Object.keys(changes).length && !geometry) return fail("Not done. Pass something to change: shape and rect or ellipse, feather, expansion, opacity, inverted, appliesTo.");
  } else return fail("Not done. action is list, add, update or remove.");
  const result = await runChecked(
    `${kind} mask`,
    [action("mask/setAll", { masks: next })],
    (after) => {
      const now = (after.masks ?? []).filter((mask) => mask.clipId === clipId);
      if (kind === "remove") return now.some((mask) => mask.id === maskId) ? "The mask is still there." : null;
      const got = now.find((mask) => mask.id === maskId);
      if (!got) return "The mask is not on the clip.";
      for (const [key, value] of Object.entries(changes)) if ((got as unknown as Record<string, unknown>)[key] !== value) return `The mask's ${key} did not change as asked.`;
      return null;
    },
    (after) => (kind === "remove" ? `Removed mask ${maskId} from clip ${clipId}.` : `${kind === "add" ? "Added" : "Changed"} mask on clip ${clipId}: ${describeMask((after.masks ?? []).find((mask) => mask.id === maskId)!)}.`),
  );
  await refreshMaskCache();
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Captions: the extras edit_captions takes

export interface CaptionExtras {
  font?: string;
  bold?: boolean;
  color?: string;
  shadow?: false | { blur: number; opacity: number };
  y?: number;
  hideUnderText?: boolean;
}

export function captionExtrasFrom(input: Record<string, unknown>): CaptionExtras | string {
  const out: CaptionExtras = {};
  if (input.font !== undefined) {
    if (typeof input.font !== "string" || !input.font.trim()) return "font is a family name.";
    out.font = input.font.trim();
  }
  if (input.bold !== undefined) {
    if (typeof input.bold !== "boolean") return "bold is true or false.";
    out.bold = input.bold;
  }
  if (input.color !== undefined) {
    if (!hexOk(input.color)) return "color is a hex colour such as #FFFFFF.";
    out.color = input.color.trim();
  }
  if (input.shadow !== undefined) {
    if (input.shadow === false) out.shadow = false;
    else if (isRecord(input.shadow) && num(input.shadow.blur) !== undefined && num(input.shadow.opacity) !== undefined && num(input.shadow.opacity)! >= 0 && num(input.shadow.opacity)! <= 1 && num(input.shadow.blur)! >= 0) out.shadow = { blur: num(input.shadow.blur)!, opacity: num(input.shadow.opacity)! };
    else return "shadow is {blur, opacity 0 to 1} or false.";
  }
  if (input.y !== undefined) {
    const y = num(input.y);
    if (y === undefined || y < 0 || y > 1) return "y is a number from 0 (top) to 1 (bottom).";
    out.y = y;
  }
  if (input.hideUnderText !== undefined) {
    if (typeof input.hideUnderText !== "boolean") return "hideUnderText is true or false.";
    out.hideUnderText = input.hideUnderText;
  }
  return out;
}

export const hasCaptionExtras = (extras: CaptionExtras): boolean => Object.keys(extras).length > 0;

/** Change the look of every cue by the extras. The reply notes say what happened with the font. */
export async function applyCaptionLook(cues: readonly Subtitle[], extras: CaptionExtras, defaults: SubtitleStyle): Promise<{ cues: Subtitle[]; notes: string[]; family?: string }> {
  const notes: string[] = [];
  let family: string | undefined;
  if (extras.font) {
    const answer = await usableFont(extras.font, [], extras.bold === false ? 400 : 700);
    family = answer.family;
    notes.push(answer.note || `Font ${family}.`);
  }
  const next = cues.map((cue) => {
    const base = cue.style ?? defaults;
    let style: SubtitleStyle = { ...base };
    if (family) style = { ...style, fontFamily: family };
    if (extras.bold !== undefined) style = { ...style, fontWeight: extras.bold ? "bold" : "normal" };
    if (extras.color) style = { ...style, color: extras.color };
    if (extras.shadow === false) style = { ...style, shadowColor: undefined, shadowBlur: undefined, shadowOffsetX: undefined, shadowOffsetY: undefined };
    else if (extras.shadow) {
      const color = colorWithOpacity("#000000", extras.shadow.opacity);
      style = { ...style, shadowColor: typeof color === "string" ? color : "rgba(0, 0, 0, 0.6)", shadowBlur: extras.shadow.blur, shadowOffsetX: 0, shadowOffsetY: Math.max(1, Math.round(style.fontSize * 0.04)) };
    }
    const cueSettings = extras.y !== undefined ? { ...(cue.cueSettings ?? {}), line: round(extras.y * 100, 2), snapToLines: false, lineAlign: "center" as const } : cue.cueSettings;
    return { ...cue, style, ...(cueSettings ? { cueSettings } : {}) };
  });
  return { cues: next, notes, family };
}

interface Span {
  start: number;
  end: number;
}

const textSpans = (project: Project): Span[] => (project.textClips ?? []).map((clip) => ({ start: clip.startTime, end: clip.startTime + clip.duration }));
const under = (time: number, spans: readonly Span[]) => spans.some((span) => time >= span.start - 1e-6 && time < span.end - 1e-6);

/**
 * Captions are not shown while a text clip is on screen: each cue is cut at the edges of the text clips, and the words
 * that fall under one are hidden (the editor keeps hidden cues in the transcript and the caption files). With
 * enabled false, cues hidden this way come back. It does not follow text that moves later: run it again.
 */
export function hideCaptionsUnderText(cues: readonly Subtitle[], spans: readonly Span[], enabled: boolean): { cues: Subtitle[]; changed: number } {
  const out: Subtitle[] = [];
  let changed = 0;
  for (const cue of cues) {
    // Cues of another language or caption track are not touched.
    if (cue.captionTrackId || cue.language) {
      out.push(cue);
      continue;
    }
    if (!enabled) {
      const covered = cue.hidden && spans.some((span) => cue.startTime < span.end && cue.endTime > span.start);
      if (covered) changed += 1;
      out.push(covered ? { ...cue, hidden: false } : cue);
      continue;
    }
    const words = cue.words?.filter((word) => word.text.trim()) ?? [];
    const tokens = words.length
      ? words.map((word) => ({ text: word.text.trim(), start: word.startTime, end: word.endTime }))
      : cue.text.trim().split(/\s+/).filter(Boolean).map((text, index, list) => {
          const part = (cue.endTime - cue.startTime) / list.length;
          return { text, start: cue.startTime + index * part, end: cue.startTime + (index + 1) * part };
        });
    const hiddenOf = tokens.map((token) => under((token.start + token.end) / 2, spans));
    if (!tokens.length || hiddenOf.every((flag) => flag === Boolean(cue.hidden))) {
      out.push(cue);
      continue;
    }
    if (hiddenOf.every(Boolean)) {
      changed += 1;
      out.push({ ...cue, hidden: true });
      continue;
    }
    // Runs of words that are shown, and runs that are under a text.
    let start = 0;
    let first = true;
    for (let index = 1; index <= tokens.length; index += 1) {
      if (index < tokens.length && hiddenOf[index] === hiddenOf[start]) continue;
      const run = tokens.slice(start, index);
      const hide = hiddenOf[start];
      out.push({
        ...cue,
        id: first ? cue.id : crypto.randomUUID(),
        text: run.map((token) => token.text).join(" "),
        startTime: run[0].start,
        endTime: run[run.length - 1].end,
        words: words.length ? words.slice(start, index) : undefined,
        hidden: hide,
      });
      first = false;
      if (hide) changed += 1;
      start = index;
    }
  }
  return { cues: out, changed };
}

/** After edit_captions: does the project carry what the extras asked for? A sentence when not, null when it does. */
export function captionExtrasMissing(extras: CaptionExtras, after: Project, family: string | undefined): string | null {
  const cues = (after.timeline.subtitles ?? []).filter((cue) => !cue.captionTrackId && !cue.language);
  if (!cues.length) return "There are no captions to carry that.";
  for (const cue of cues) {
    if (family && cue.style?.fontFamily !== family) return `A caption is in ${cue.style?.fontFamily}, not ${family}.`;
    if (extras.bold !== undefined && (cue.style?.fontWeight ?? "bold") !== (extras.bold ? "bold" : "normal")) return "A caption's weight did not change.";
    if (extras.color && cue.style?.color !== extras.color) return "A caption's colour did not change.";
    if (extras.shadow === false && cue.style?.shadowColor) return "A caption still has a shadow.";
    if (extras.shadow && (cue.style?.shadowBlur !== extras.shadow.blur || !cue.style?.shadowColor)) return "A caption's shadow did not change.";
    if (extras.y !== undefined && (cue.cueSettings?.line === undefined || Math.abs(cue.cueSettings.line - extras.y * 100) > 0.01 || cue.cueSettings.snapToLines !== false)) return "A caption's height did not change.";
  }
  if (extras.hideUnderText !== undefined) {
    const spans = textSpans(after);
    for (const cue of cues) {
      const mid = (cue.startTime + cue.endTime) / 2;
      if (extras.hideUnderText && under(mid, spans) && !cue.hidden) return `The caption “${cue.text}” is still shown over a text.`;
      if (extras.hideUnderText && !under(mid, spans) && cue.hidden && spans.some((span) => cue.startTime < span.end && cue.endTime > span.start)) return `The caption “${cue.text}” is hidden but no text covers it.`;
      if (extras.hideUnderText === false && cue.hidden && spans.some((span) => cue.startTime < span.end && cue.endTime > span.start)) return `The caption “${cue.text}” is still hidden.`;
    }
  }
  return null;
}

export { centerOf, textSpans };

// ---------------------------------------------------------------------------------------------------------------

export async function handlePictureTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (!theCut().hasOpenProject) return fail("Not done. Open a project in Cobble before using the bridge.");
  if (tool === "edit_transform") return editTransform(input);
  if (tool === "set_keyframes") return setKeyframes(input);
  if (tool === "edit_freeze_frame") return editFreezeFrame(input);
  if (tool === "edit_duplicate_clip") return editDuplicateClip(input);
  if (tool === "apply_effect") return applyEffect(input);
  if (tool === "add_texts") return addTexts(input);
  if (tool === "update_text") return updateText(input);
  if (tool === "manage_tracks") return manageTracks(input);
  if (tool === "manage_masks") return manageMasks(input);
  return fail(`Not done. There is no tool named ${tool}. Call what_can_you_do.`);
}
