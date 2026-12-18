/**
 * Colour, looking, sound and export for the agent: grade clips, copy settings between clips, measure a frame, look at
 * library files, find beats and cuts, reduce noise, match loudness, add audio effects and export with settings. Every
 * edit goes through the editor's action layer as one undo step and says Done only after reading the clips back.
 */
import {
  BeatDetectionEngine,
  createCachedMixdownRenderer,
  DEFAULT_VIDEO_SETTINGS,
  defaultRepairParams,
  detectSceneTransitions,
  getAudioEngine,
  initializeMediaEngine,
  measureClipLoudness,
  planClipNormalization,
  REPAIR_EFFECT_DEFINITIONS,
  resolveAudibleAudioTarget,
  sanitizeRepairParams,
  type Action,
  type Clip,
  type Effect,
  type MediaItem,
  type Project,
  type RepairEffectType,
} from "@openreel/core";
import { hasSound } from "../services/auto-transcribe";
import { loadSpeechAudio } from "../services/source-transcripts/speech-audio";
import { exportProjectMp4, keepExport, offerDownload } from "./export-mp4";
import { offScreen, rememberVersion, theCut } from "./version-timeline";
import type { AgentResult } from "./session";
import {
  describeGrade,
  describePicture,
  exportProblem,
  gradeFrom,
  onsetStrengths,
  pictureStats,
  strongestHits,
  within,
  type ColorRequest,
  type ExportRequest,
} from "./color-audio-maths";

export const COLOR_AUDIO_TOOLS = new Set(["apply_color", "copy_clip_settings", "inspect_color", "inspect_media", "detect_beats", "denoise_audio", "match_loudness", "detect_scenes", "apply_audio_effect"]);
/** The ones that change the cut, so a project with variations needs a versionId. */
export const COLOR_AUDIO_EDITS = new Set(["apply_color", "copy_clip_settings", "denoise_audio", "match_loudness", "apply_audio_effect"]);

/** What the editor shell lends these tools. */
export interface ColorAudioHost {
  captureFrames(times: number[], region?: { x: number; y: number; width: number; height: number }, maxWidth?: number): Promise<{ frames: Array<{ time: number; canvas: HTMLCanvasElement }>; notes: string[]; error?: string }>;
  regionFrom(value: unknown): { x: number; y: number; width: number; height: number } | string | undefined;
  /** Run actions as one undo step (captions follow when the clips move). Resolves to an error message, if any. */
  run(description: string, actions: Action[], followCaptions?: boolean): Promise<string | undefined>;
  projectNow(): Project;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : []);
const fail = (text: string): AgentResult => ({ text, isError: true });
const action = (type: string, params: object): Action => ({ type, id: crypto.randomUUID(), timestamp: Date.now(), params: params as Action["params"] });
const secs = (n: number) => `${Math.round(n * 1000) / 1000}s`;
const db = (n: number) => (Number.isFinite(n) ? `${Math.round(n * 10) / 10}` : "silent");

function clipsById(project: Project): Map<string, Clip> {
  return new Map(project.timeline.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]));
}

function mediaOf(project: Project, mediaId: string): MediaItem | undefined {
  return project.mediaLibrary.items.find((item) => item.id === mediaId);
}

const mediaBlob = async (media: MediaItem): Promise<Blob | null> =>
  media.blob ?? (media.fileHandle ? await media.fileHandle.getFile().catch(() => null) : null);

/** The clips named, or the first one that is not on the timeline. */
function findClips(project: Project, ids: string[]): { clips: Clip[] } | { error: string } {
  const known = clipsById(project);
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length) return { error: `Not done. These ids are not clips on the timeline: ${missing.join(", ")}. Call read_timeline.` };
  return { clips: ids.map((id) => known.get(id)!) };
}

async function edit(host: ColorAudioHost, description: string, actions: Action[], followCaptions = false): Promise<string | undefined> {
  const error = await host.run(description, actions, followCaptions);
  if (!error) rememberVersion();
  return error;
}

// ---- apply_color --------------------------------------------------------------------------------------------------

function colorRequest(input: Record<string, unknown>): ColorRequest | string {
  const request: ColorRequest = {};
  for (const key of ["temperature", "tint", "exposure", "contrast", "highlights", "shadows", "whites", "blacks", "saturation"] as const) {
    if (input[key] === undefined) continue;
    const value = num(input[key]);
    if (value === undefined) return `${key} must be a number.`;
    request[key] = value;
  }
  if (input.hueSaturation !== undefined) {
    if (!Array.isArray(input.hueSaturation)) return "hueSaturation is a list of { hue, satScale, width? }.";
    request.hueSaturation = [];
    for (const entry of input.hueSaturation) {
      const hue = isRecord(entry) ? num(entry.hue) : undefined;
      const satScale = isRecord(entry) ? num(entry.satScale) : undefined;
      if (hue === undefined || satScale === undefined || hue < 0 || hue > 360 || satScale < 0 || satScale > 2) return "Each hueSaturation entry needs a hue from 0 to 360 and a satScale from 0 to 2.";
      request.hueSaturation.push({ hue, satScale, ...(isRecord(entry) && num(entry.width) !== undefined ? { width: num(entry.width) } : {}) });
    }
  }
  for (const key of ["shadowsTint", "highlightsTint"] as const) {
    if (input[key] === undefined) continue;
    const value = input[key];
    const hue = isRecord(value) ? num(value.hue) : undefined;
    const amount = isRecord(value) ? num(value.amount) : undefined;
    if (hue === undefined || amount === undefined || hue < 0 || hue > 360 || amount < 0 || amount > 1) return `${key} needs a hue from 0 to 360 and an amount from 0 to 1.`;
    request[key] = { hue, amount };
  }
  if (input.reset === true) request.reset = true;
  if (Object.keys(request).length === 0) return "Pass at least one grade field (temperature, tint, exposure, contrast, highlights, shadows, whites, blacks, saturation, hueSaturation, shadowsTint, highlightsTint) or reset: true.";
  return request;
}

async function applyColor(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const ids = strings(input.clipIds);
  if (!ids.length) return fail("Not done. Pass clipIds from read_timeline.");
  const request = colorRequest(input);
  if (typeof request === "string") return fail(`Not done. ${request}`);
  const project = host.projectNow();
  const found = findClips(project, ids);
  if ("error" in found) return fail(found.error);
  const actions: Action[] = [];
  const expected = new Map<string, ReturnType<typeof gradeFrom>["grading"]>();
  const notes = new Set<string>();
  for (const clip of found.clips) {
    const media = mediaOf(project, clip.mediaId);
    if (media?.type === "audio") return fail(`Not done. ${clip.id} is an audio clip, which has no picture to grade.`);
    const result = gradeFrom(clip.colorGrading, request);
    result.notes.forEach((note) => notes.add(note));
    expected.set(clip.id, result.grading);
    actions.push(action("clip/setColorGrading", { clipId: clip.id, colorGrading: Object.keys(result.grading).length ? result.grading : undefined }));
  }
  const error = await edit(host, "Grade clips", actions);
  if (error) return fail(`Not done. ${error}`);
  const after = clipsById(host.projectNow());
  const lines: string[] = [];
  for (const clip of found.clips) {
    const wanted = expected.get(clip.id)!;
    const now = after.get(clip.id)?.colorGrading;
    const same = Object.keys(wanted).length === 0 ? !now || Object.keys(now).length === 0 : JSON.stringify(now) === JSON.stringify(wanted) || describeGrade(now) === describeGrade(wanted);
    if (!same) return fail(`Not done. ${clip.id} does not carry the grade that was applied: it has ${describeGrade(now)}, not ${describeGrade(wanted)}.`);
    lines.push(`${clip.id}: ${describeGrade(now)}.`);
  }
  return { text: [`Done. Graded ${found.clips.length} clip${found.clips.length === 1 ? "" : "s"}.`, ...lines, ...notes, "Look at a frame with read_frames, or measure it with inspect_color."].join("\n") };
}

// ---- copy_clip_settings -------------------------------------------------------------------------------------------

const COPYABLE = ["color", "transform", "effects", "volume", "speed"] as const;
type Copyable = (typeof COPYABLE)[number];

async function copySettings(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const fromId = str(input.fromClipId);
  const toIds = strings(input.toClipIds);
  const what = strings(input.what).filter((item): item is Copyable => (COPYABLE as readonly string[]).includes(item));
  if (!fromId || !toIds.length || !what.length || what.length !== strings(input.what).length) return fail(`Not done. Pass fromClipId, toClipIds, and what: a list of ${COPYABLE.join(", ")}.`);
  if (toIds.includes(fromId)) return fail("Not done. The clip to copy from is also in toClipIds.");
  const project = host.projectNow();
  const found = findClips(project, [fromId, ...toIds]);
  if ("error" in found) return fail(found.error);
  const [from, ...targets] = found.clips;
  const actions: Action[] = [];
  for (const target of targets) {
    for (const part of what) {
      if (part === "color") actions.push(action("clip/setColorGrading", { clipId: target.id, colorGrading: from.colorGrading ? structuredClone(from.colorGrading) : undefined }));
      if (part === "transform") actions.push(action("transform/update", { clipId: target.id, transform: structuredClone(from.transform), replace: true }));
      if (part === "effects") actions.push(action("effect/setStack", { clipId: target.id, effects: from.effects.map((effect): Effect => ({ ...structuredClone(effect), id: crypto.randomUUID() })) }));
      if (part === "volume") actions.push(action("audio/setVolume", { clipId: target.id, volume: from.volume }));
      if (part === "speed") actions.push(action("clip/setSpeed", { clipId: target.id, speed: from.speed ?? 1 }));
    }
  }
  const error = await edit(host, "Copy clip settings", actions, what.includes("speed"));
  if (error) return fail(`Not done. ${error}`);
  const after = clipsById(host.projectNow());
  const wrong: string[] = [];
  for (const target of targets) {
    const now = after.get(target.id);
    if (!now) { wrong.push(`${target.id} is gone`); continue; }
    if (what.includes("color") && describeGrade(now.colorGrading) !== describeGrade(from.colorGrading)) wrong.push(`${target.id} colour`);
    if (what.includes("transform") && JSON.stringify(now.transform) !== JSON.stringify(from.transform)) wrong.push(`${target.id} transform`);
    if (what.includes("effects") && JSON.stringify(now.effects.map((effect) => effect.type)) !== JSON.stringify(from.effects.map((effect) => effect.type))) wrong.push(`${target.id} effects`);
    if (what.includes("volume") && Math.abs(now.volume - from.volume) > 1e-6) wrong.push(`${target.id} volume`);
    if (what.includes("speed") && Math.abs((now.speed ?? 1) - (from.speed ?? 1)) > 1e-6) wrong.push(`${target.id} speed`);
  }
  if (wrong.length) return fail(`Not done. After the copy these do not match ${fromId}: ${wrong.join(", ")}.`);
  return { text: `Done. Copied ${what.join(", ")} from ${fromId} onto ${targets.length} clip${targets.length === 1 ? "" : "s"} (${toIds.join(", ")}), checked against the clips afterward.${what.includes("speed") ? " Their lengths changed with the speed." : ""}` };
}

// ---- inspect_color and inspect_media ------------------------------------------------------------------------------

function pixelsOf(canvas: HTMLCanvasElement | OffscreenCanvas): { data: Uint8ClampedArray; width: number; height: number } | null {
  const context = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | null;
  if (!context) return null;
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  return { data: image.data, width: image.width, height: image.height };
}

async function inspectColor(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const project = host.projectNow();
  let time = num(input.time);
  const clipId = str(input.clipId);
  if (clipId) {
    const clip = clipsById(project).get(clipId);
    if (!clip) return fail(`Not done. No clip ${clipId}. Call read_timeline.`);
    const within = num(input.clipTime) ?? 0;
    if (within < 0 || within >= clip.duration) return fail(`Not done. clipTime must be from 0 to ${secs(clip.duration)}, the length of that clip on the timeline.`);
    time = clip.startTime + within;
  }
  if (time === undefined) return fail("Not done. Pass time (timeline seconds), or clipId with clipTime.");
  const region = host.regionFrom(input.region);
  if (typeof region === "string") return fail(`Not done. ${region}`);
  const { frames, notes, error } = await host.captureFrames([time], region, 640);
  if (error) return fail(error);
  const canvas = frames[0]?.canvas;
  const pixels = canvas ? pixelsOf(canvas) : null;
  if (!pixels) return fail(`Can't tell. The picture at ${secs(time)} could not be read. ${notes.join(" ")}`);
  const stats = pictureStats(pixels.data, pixels.width, pixels.height);
  return { text: [`Picture at ${secs(time)}${region ? `, region x ${region.x}, y ${region.y}, ${region.width} wide, ${region.height} tall` : ", whole frame"} (${stats.pixels} pixels sampled):`, describePicture(stats)].join("\n") };
}

/** The picture of a library file at a time (seconds in the file), as a canvas. */
async function sourceFrames(media: MediaItem, blob: Blob, times: number[], width: number): Promise<{ canvases: Array<{ time: number; canvas: HTMLCanvasElement | OffscreenCanvas }>; notes: string[] }> {
  const canvases: Array<{ time: number; canvas: HTMLCanvasElement | OffscreenCanvas }> = [];
  const notes: string[] = [];
  if (media.type === "image") {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, width / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return { canvases: times.map((time) => ({ time, canvas })), notes };
  }
  const engine = await initializeMediaEngine();
  const id = `inspect-${crypto.randomUUID()}`;
  try {
    const decoder = await engine.createExportDecoder(id, blob, width);
    if (!decoder) return { canvases, notes: ["This video cannot be decoded for a look."] };
    for (const time of times) {
      const clamped = media.metadata.duration > 0 ? Math.min(time, Math.max(0, media.metadata.duration - 0.01)) : time;
      const frame = await decoder.getFrame(clamped);
      if (frame) canvases.push({ time, canvas: frame as HTMLCanvasElement | OffscreenCanvas });
      else notes.push(`No picture at ${secs(time)}.`);
    }
  } finally {
    engine.disposeExportDecoder(id);
  }
  return { canvases, notes };
}

async function inspectMedia(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const mediaId = str(input.mediaId);
  const times = Array.isArray(input.times) ? input.times.filter((time): time is number => typeof time === "number" && time >= 0) : [];
  if (!mediaId || !times.length || times.length > 8) return fail("Not done. Pass mediaId from read_media, and one to eight times in seconds in the file.");
  const region = host.regionFrom(input.region);
  if (typeof region === "string") return fail(`Not done. ${region}`);
  const media = mediaOf(host.projectNow(), mediaId);
  if (!media) return fail(`Not done. No media ${mediaId}. Call read_media.`);
  if (media.type === "audio") return fail(`Not done. ${media.name} is an audio file: it has no picture. Use detect_beats to listen to it.`);
  const blob = await mediaBlob(media);
  if (!blob) return fail(`Can't tell. The file ${media.name} is not available to read right now.`);
  const { canvases, notes } = await sourceFrames(media, blob, times, 960);
  const images: Array<{ mimeType: string; data: string }> = [];
  const said: string[] = [];
  for (const { time, canvas } of canvases) {
    const out = document.createElement("canvas");
    const from = region ? { x: region.x * canvas.width, y: region.y * canvas.height, w: region.width * canvas.width, h: region.height * canvas.height } : { x: 0, y: 0, w: canvas.width, h: canvas.height };
    const longSide = 640;
    const scale = Math.min(region ? longSide / Math.max(from.w, from.h) : 1, region ? Infinity : longSide / from.w);
    out.width = Math.max(1, Math.round(from.w * (region ? scale : Math.min(1, scale))));
    out.height = Math.max(1, Math.round(from.h * (region ? scale : Math.min(1, scale))));
    const context = out.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(canvas as CanvasImageSource, from.x, from.y, from.w, from.h, 0, 0, out.width, out.height);
    images.push({ mimeType: "image/jpeg", data: out.toDataURL("image/jpeg", 0.72).split(",")[1] ?? "" });
    said.push(`${media.name} at ${secs(time)} in the file${region ? `, the part at x ${region.x}, y ${region.y}, ${region.width} wide, ${region.height} tall` : ""}.`);
  }
  return { text: [...said, ...notes].join(" "), images, isError: images.length === 0 };
}

// ---- detect_beats -------------------------------------------------------------------------------------------------

const BEAT_RATE = 16_000;
const LIST_LIMIT = 300;

async function detectBeats(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const mediaId = str(input.mediaId);
  if (!mediaId) return fail("Not done. Pass mediaId from read_media.");
  const media = mediaOf(host.projectNow(), mediaId);
  if (!media) return fail(`Not done. No media ${mediaId}. Call read_media.`);
  if (!hasSound(media)) return fail(`Not done. ${media.name} has no sound track, so there are no beats to find.`);
  const blob = await mediaBlob(media);
  if (!blob) return fail(`Can't tell. The file ${media.name} is not available to read right now.`);
  let audio;
  try {
    audio = await loadSpeechAudio(blob);
  } catch (error) {
    return fail(`Can't tell. The sound of ${media.name} could not be read: ${error instanceof Error ? error.message : "unknown error"}.`);
  }
  const start = Math.max(0, num(input.start) ?? 0);
  const end = Math.min(audio.duration, num(input.end) ?? audio.duration);
  if (end - start < 2) return fail(`Not done. Give a start and end at least 2 seconds apart (the file is ${secs(audio.duration)} long).`);
  const part = audio.samples.subarray(Math.floor(start * BEAT_RATE), Math.min(audio.samples.length, Math.ceil(end * BEAT_RATE)));
  const engine = new BeatDetectionEngine({ windowSize: 1024, hopSize: 256 });
  const analysis = engine.analyzeSamples(part, BEAT_RATE);
  const hits = onsetStrengths(part, BEAT_RATE, analysis.onsets);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const at = (time: number) => round2(start + time);
  const strong = strongestHits(hits).map((hit) => at(hit.time));
  const beats = analysis.beats.map((beat) => ({ time: at(beat.time), onset: beat.strength > 0.7 }));
  const listed = within(hits.map((hit) => ({ ...hit, time: at(hit.time) })), start, end);
  const text = [
    `${media.name}: ${analysis.onsets.length ? `tempo about ${Math.round(analysis.bpm)} BPM, confidence ${round2(analysis.confidence)}` : "no hits found (the sound is too even or too quiet for the detector)"}. Times are seconds in the file, from ${secs(start)} to ${secs(end)}.`,
    analysis.confidence < 0.4 ? "Low confidence: the tempo is a guess. Trust the hits more than the beat grid." : "",
    `Strongest hits (strength 0.7 or more): ${JSON.stringify(strong)}.`,
    `Beats (onset true means a hit sits on the beat; false means the grid was filled in): ${JSON.stringify(beats.slice(0, LIST_LIMIT))}${beats.length > LIST_LIMIT ? ` (first ${LIST_LIMIT} of ${beats.length}; pass start and end for the rest)` : ""}.`,
    `Downbeats: ${JSON.stringify(analysis.downbeats.map(at).slice(0, LIST_LIMIT))}.`,
    `Every hit with its strength: ${JSON.stringify(listed.slice(0, LIST_LIMIT).map((hit) => [hit.time, hit.strength]))}${listed.length > LIST_LIMIT ? ` (first ${LIST_LIMIT} of ${listed.length})` : ""}.`,
  ].filter(Boolean).join("\n");
  return { text };
}

// ---- detect_scenes ------------------------------------------------------------------------------------------------

async function detectScenes(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const mediaId = str(input.mediaId);
  if (!mediaId) return fail("Not done. Pass mediaId from read_media.");
  const media = mediaOf(host.projectNow(), mediaId);
  if (!media) return fail(`Not done. No media ${mediaId}. Call read_media.`);
  if (media.type !== "video") return fail(`Not done. ${media.name} is ${media.type === "audio" ? "an audio file" : "an image"}, so it has no cuts.`);
  const sensitivity = Math.min(1, Math.max(0, num(input.threshold) ?? 0.5));
  const blob = await mediaBlob(media);
  if (!blob) return fail(`Can't tell. The file ${media.name} is not available to read right now.`);
  const engine = await initializeMediaEngine();
  const id = `scenes-${crypto.randomUUID()}`;
  try {
    const decoder = await engine.createExportDecoder(id, blob, 96);
    if (!decoder) return fail(`Can't tell. ${media.name} cannot be decoded for analysis.`);
    const sampler = async (time: number) => {
      const canvas = await decoder.getFrame(time);
      const context = canvas?.getContext("2d", { willReadFrequently: true });
      if (!canvas || !context) return null;
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      return { data: pixels.data, width: pixels.width, height: pixels.height };
    };
    const rate = media.metadata.frameRate;
    const result = await detectSceneTransitions({
      sampler,
      startTime: 0,
      endTime: media.metadata.duration,
      frameRate: Number.isFinite(rate) && rate >= 1 && rate <= 120 ? rate : 30,
      sampleRate: 5,
      sensitivity,
      minSceneLength: 0.5,
      detectDissolves: true,
      detectFades: true,
    });
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const cuts = result.cuts.map((cut) => ({ time: round2(cut.time), score: round2(cut.score) }));
    const dissolves = (result.dissolves ?? []).map((range) => [round2(range.start), round2(range.end)]);
    const fades = (result.fades ?? []).map((range) => [round2(range.start), round2(range.end)]);
    return {
      text: [
        `${media.name} (${secs(media.metadata.duration)}), sensitivity ${sensitivity}: ${cuts.length} hard cut${cuts.length === 1 ? "" : "s"}, ${dissolves.length} dissolve${dissolves.length === 1 ? "" : "s"}, ${fades.length} fade${fades.length === 1 ? "" : "s"}. Times are seconds in the file.`,
        `Cuts (time of the first frame of the new scene, score 0 to 1): ${JSON.stringify(cuts.slice(0, LIST_LIMIT))}.`,
        dissolves.length ? `Dissolves (start, end): ${JSON.stringify(dissolves)}.` : "",
        fades.length ? `Fades through black (start, end): ${JSON.stringify(fades)}.` : "",
        cuts.length >= LIST_LIMIT ? "The list was cut short; raise the threshold for fewer." : "Look at a few with inspect_media. Raise threshold to find more cuts, lower it for fewer.",
      ].filter(Boolean).join("\n"),
    };
  } catch (error) {
    return fail(`Can't tell. Scene detection stopped: ${error instanceof Error ? error.message : "unknown error"}.`);
  } finally {
    engine.disposeExportDecoder(id);
  }
}

// ---- audio: denoise, loudness, effects -----------------------------------------------------------------------------

function audioTarget(project: Project, clip: Clip): Clip {
  return resolveAudibleAudioTarget(clip, project.timeline);
}

function hasAudio(project: Project, clip: Clip): boolean {
  const media = mediaOf(project, clip.mediaId);
  return !!media && hasSound(media);
}

async function denoise(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const clipId = str(input.clipId);
  const amount = num(input.amount) ?? 0.3;
  if (!clipId) return fail("Not done. Pass clipId from read_timeline.");
  if (amount < 0 || amount > 1) return fail("Not done. amount is from 0 to 1.");
  const focus = str(input.focus) ?? "balanced";
  if (!["balanced", "speech", "whiteNoise", "music", "heavy", "wind", "hum"].includes(focus)) return fail("Not done. focus is balanced, speech, whiteNoise, music, heavy, wind or hum.");
  const project = host.projectNow();
  const found = findClips(project, [clipId]);
  if ("error" in found) return fail(found.error);
  if (!hasAudio(project, found.clips[0])) return fail(`Not done. ${clipId} has no sound to clean.`);
  const target = audioTarget(project, found.clips[0]);
  const params = { threshold: -40, reduction: Math.round(amount * 1000) / 1000, attack: 10, release: 100, focus };
  const existing = target.audioEffects.find((effect) => effect.type === "noiseReduction");
  const step = existing
    ? action("audio/updateEffect", { clipId: target.id, effectId: existing.id, params })
    : action("audio/addEffect", { clipId: target.id, effect: { id: crypto.randomUUID(), type: "noiseReduction", params, enabled: true } satisfies Effect });
  const error = await edit(host, "Reduce noise", [step]);
  if (error) return fail(`Not done. ${error}`);
  const now = clipsById(host.projectNow()).get(target.id)?.audioEffects.find((effect) => effect.type === "noiseReduction");
  const reduction = (now?.params as { reduction?: number } | undefined)?.reduction;
  if (!now || !now.enabled || reduction === undefined || Math.abs(reduction - params.reduction) > 1e-6) return fail(`Not done. ${target.id} does not carry a noise reduction of ${amount} afterward.`);
  return { text: `Done. ${existing ? "Changed" : "Added"} noise reduction on ${target.id}${target.id === clipId ? "" : ` (the sound of ${clipId})`}: amount ${reduction}, ${focus} focus. Listen with play_range; raise amount if noise remains, lower it if the voice sounds thin.` };
}

async function loudnessOf(project: Project, clipId: string) {
  return measureClipLoudness(project, clipId, createCachedMixdownRenderer(getAudioEngine()));
}

async function matchLoudness(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const ids = strings(input.clipIds);
  const targetLufs = num(input.targetLufs) ?? -16;
  if (!ids.length) return fail("Not done. Pass clipIds from read_timeline.");
  if (targetLufs < -40 || targetLufs > -5) return fail("Not done. targetLufs is from -40 to -5.");
  const project = host.projectNow();
  const found = findClips(project, ids);
  if ("error" in found) return fail(found.error);
  const lines: string[] = [];
  const actions: Action[] = [];
  const planned: Array<{ id: string; target: string; before: number; expectedVolume: number | null; change: string }> = [];
  for (const clip of found.clips) {
    if (!hasAudio(project, clip)) return fail(`Not done. ${clip.id} has no sound to measure.`);
    const target = audioTarget(project, clip);
    let measured;
    try {
      measured = await loudnessOf(project, target.id);
    } catch (error) {
      return fail(`Can't tell. The loudness of ${clip.id} could not be measured: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
    const plan = planClipNormalization(target, measured, targetLufs);
    if (plan.silent || !plan.action) {
      lines.push(`${clip.id}: silent over the part that plays, so it was left alone.`);
      continue;
    }
    actions.push(action(plan.action.type, plan.action.params));
    const change = `${plan.appliedGainDb >= 0 ? "+" : ""}${db(plan.appliedGainDb)} dB${plan.clamped ? `, held at the +12 dB volume limit (${db(plan.requestedGainDb)} dB was needed)` : ""}`;
    planned.push({ id: clip.id, target: target.id, before: measured.integrated, expectedVolume: plan.action.type === "audio/setVolume" ? plan.action.params.volume : null, change });
  }
  if (!actions.length) return fail(`Not done. ${lines.join(" ") || "There was nothing to measure."}`);
  const error = await edit(host, "Match loudness", actions);
  if (error) return fail(`Not done. ${error}`);
  const after = host.projectNow();
  const finalLines: string[] = [];
  let short = 0;
  for (const item of planned) {
    const clip = clipsById(after).get(item.target);
    if (!clip) return fail(`Not done. ${item.target} is gone after the change.`);
    if (item.expectedVolume !== null && Math.abs(clip.volume - item.expectedVolume) > 1e-4) return fail(`Not done. ${item.id} has volume ${clip.volume}, not the ${item.expectedVolume} that was set.`);
    let measured;
    try {
      measured = await loudnessOf(after, item.target);
    } catch {
      finalLines.push(`${item.id}: ${db(item.before)} LUFS before, ${item.change}; the loudness afterward could not be measured.`);
      continue;
    }
    const off = measured.integrated - targetLufs;
    if (Math.abs(off) > 1) short += 1;
    finalLines.push(`${item.id}: ${db(item.before)} -> ${db(measured.integrated)} LUFS (${item.change}; volume ${Math.round(clip.volume * 1000) / 1000}).`);
  }
  const header = short ? `Done, but ${short} clip${short === 1 ? "" : "s"} did not reach ${targetLufs} LUFS within 1 LU: the volume limit stopped it (see below).` : `Done. ${planned.length} clip${planned.length === 1 ? "" : "s"} matched to ${targetLufs} LUFS (measured again afterward).`;
  return { text: [header, ...finalLines, ...lines, "Only clip volume was changed: no compressor or limiter, so peaks rose with the gain."].join("\n") };
}

const EQ_PRESETS: Record<string, Array<{ type: string; frequency: number; gain: number; q: number }>> = {
  "voice-clarity": [{ type: "highpass", frequency: 80, gain: 0, q: 0.7 }, { type: "peaking", frequency: 250, gain: -2, q: 1 }, { type: "peaking", frequency: 3000, gain: 2.5, q: 1 }, { type: "highshelf", frequency: 9000, gain: 1.5, q: 0.7 }],
  "low-cut": [{ type: "highpass", frequency: 90, gain: 0, q: 0.7 }],
  warmth: [{ type: "lowshelf", frequency: 200, gain: 3, q: 0.7 }, { type: "highshelf", frequency: 8000, gain: -2, q: 0.7 }],
  presence: [{ type: "peaking", frequency: 4000, gain: 3, q: 1 }, { type: "highshelf", frequency: 10000, gain: 1, q: 0.7 }],
};
const COMPRESSOR_PRESETS: Record<string, Record<string, number>> = {
  voice: { threshold: -22, ratio: 3, attack: 0.01, release: 0.2, knee: 6, makeupGain: 3 },
  gentle: { threshold: -18, ratio: 2, attack: 0.03, release: 0.3, knee: 10, makeupGain: 1 },
};
const EQ_TYPES = ["lowshelf", "highshelf", "peaking", "lowpass", "highpass", "notch"];

const within01 = (value: unknown, low: number, high: number, name: string): number | string => {
  const n = num(value);
  return n === undefined || n < low || n > high ? `${name} must be from ${low} to ${high}.` : n;
};

/** The effect type and its checked params for apply_audio_effect, or why it cannot be built. */
function effectFor(kind: string, preset: string | undefined, given: Record<string, unknown>): { type: string; params: Record<string, unknown> } | string {
  if (kind === "eq") {
    let bands: unknown = given.bands;
    if (bands === undefined) {
      if (!preset) return "eq needs a preset (voice-clarity, low-cut, warmth, presence) or params.bands.";
      bands = EQ_PRESETS[preset];
      if (!bands) return `No eq preset “${preset}”. The presets are ${Object.keys(EQ_PRESETS).join(", ")}.`;
    }
    if (!Array.isArray(bands) || !bands.length || bands.length > 12) return "params.bands is a list of one to twelve bands.";
    const clean = [];
    for (const band of bands) {
      if (!isRecord(band) || !EQ_TYPES.includes(String(band.type))) return `Each band needs a type: ${EQ_TYPES.join(", ")}.`;
      const frequency = within01(band.frequency, 20, 20000, "frequency");
      const gain = band.gain === undefined ? 0 : within01(band.gain, -24, 24, "gain");
      const q = band.q === undefined ? 0.7 : within01(band.q, 0.1, 18, "q");
      for (const value of [frequency, gain, q]) if (typeof value === "string") return value;
      clean.push({ type: band.type, frequency, gain, q });
    }
    return { type: "eq", params: { bands: clean } };
  }
  if (kind === "compressor") {
    const base = preset ? COMPRESSOR_PRESETS[preset] : { threshold: -24, ratio: 4, attack: 0.01, release: 0.25, knee: 6, makeupGain: 0 };
    if (!base) return `No compressor preset “${preset}”. The presets are ${Object.keys(COMPRESSOR_PRESETS).join(", ")}.`;
    const ranges: Record<string, [number, number]> = { threshold: [-60, 0], ratio: [1, 20], attack: [0.001, 1], release: [0.01, 3], knee: [0, 40], makeupGain: [0, 24] };
    const params: Record<string, number> = { ...base };
    for (const [key, [low, high]] of Object.entries(ranges)) {
      if (given[key] === undefined) continue;
      const value = within01(given[key], low, high, key);
      if (typeof value === "string") return value;
      params[key] = value;
    }
    return { type: "compressor", params };
  }
  if (kind === "pan") {
    const value = within01(given.value, -1, 1, "value");
    return typeof value === "string" ? `pan needs params.value from -1 (left) to 1 (right). ${value}` : { type: "pan", params: { value } };
  }
  const repair: Record<string, RepairEffectType> = { gate: "gate", limiter: "brickwallLimiter" };
  const type = repair[kind];
  if (!type) return `Unknown effect ${kind}.`;
  const definition = REPAIR_EFFECT_DEFINITIONS[type];
  const fromPreset = preset ? definition.presets.find((item) => item.id === preset)?.params : undefined;
  if (preset && !fromPreset) return `No ${kind} preset “${preset}”. The presets are ${definition.presets.map((item) => item.id).join(", ")}.`;
  for (const spec of definition.params) {
    if (given[spec.key] === undefined) continue;
    const value = within01(given[spec.key], spec.min, spec.max, spec.key);
    if (typeof value === "string") return value;
  }
  return { type, params: sanitizeRepairParams(type, { ...defaultRepairParams(type), ...fromPreset, ...given }) };
}

async function audioEffect(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const clipId = str(input.clipId);
  const kind = str(input.effect);
  if (!clipId || !kind) return fail("Not done. Pass clipId and effect (eq, compressor, pan, gate or limiter).");
  const built = effectFor(kind, str(input.preset), isRecord(input.params) ? input.params : {});
  if (typeof built === "string") return fail(`Not done. ${built}`);
  const project = host.projectNow();
  const found = findClips(project, [clipId]);
  if ("error" in found) return fail(found.error);
  if (!hasAudio(project, found.clips[0])) return fail(`Not done. ${clipId} has no sound.`);
  const target = audioTarget(project, found.clips[0]);
  const existing = target.audioEffects.find((effect) => effect.type === built.type);
  const step = existing
    ? action("audio/updateEffect", { clipId: target.id, effectId: existing.id, params: built.params })
    : action("audio/addEffect", { clipId: target.id, effect: { id: crypto.randomUUID(), type: built.type, params: built.params, enabled: true } satisfies Effect });
  const error = await edit(host, `Add ${kind}`, [step]);
  if (error) return fail(`Not done. ${error}`);
  const now = clipsById(host.projectNow()).get(target.id)?.audioEffects.find((effect) => effect.type === built.type);
  if (!now || !now.enabled || JSON.stringify(now.params) !== JSON.stringify(built.params)) return fail(`Not done. ${target.id} does not carry the ${kind} that was set.`);
  return { text: `Done. ${existing ? "Changed" : "Added"} ${kind} on ${target.id}${target.id === clipId ? "" : ` (the sound of ${clipId})`}: ${JSON.stringify(built.params)}. Listen with play_range.` };
}

// ---- export_project with settings ---------------------------------------------------------------------------------

export const EXPORT_PARAMS = ["width", "height", "fps", "videoBitrateMbps", "audioBitrateKbps", "loudnessLufs", "peakDb", "dryRun"];

export function hasExportParams(input: Record<string, unknown>): boolean {
  return EXPORT_PARAMS.some((key) => input[key] !== undefined);
}

export async function exportWithSettings(input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  const request: ExportRequest = {};
  for (const key of ["width", "height", "fps", "videoBitrateMbps", "audioBitrateKbps", "loudnessLufs", "peakDb"] as const) {
    if (input[key] === undefined) continue;
    const value = num(input[key]);
    if (value === undefined) return fail(`Not done. ${key} must be a number.`);
    request[key] = value;
  }
  const problem = exportProblem(request);
  if (problem) return fail(`Not done. ${problem}`);
  const project = host.projectNow();
  const settings = {
    format: "MP4 (H.264 video, AAC sound)",
    width: request.width ?? project.settings.width,
    height: request.height ?? project.settings.height,
    fps: request.fps ?? project.settings.frameRate,
    videoBitrateMbps: request.videoBitrateMbps ?? 8,
    audioBitrateKbps: request.audioBitrateKbps ?? DEFAULT_VIDEO_SETTINGS.audioSettings.bitrate,
    loudness: request.loudnessLufs === undefined ? "not normalised: the mix goes out as it is" : `normalised to ${request.loudnessLufs} LUFS integrated, true peaks held under ${request.peakDb ?? -1} dBTP`,
  };
  const summary = `${settings.format}, ${settings.width}x${settings.height} at ${settings.fps} fps, video ${settings.videoBitrateMbps} Mbps (variable), sound ${settings.audioBitrateKbps} kbps AAC, ${settings.loudness}.`;
  if (input.dryRun === true) {
    const notes = [
      settings.width !== project.settings.width || settings.height !== project.settings.height ? "The picture would be scaled to that size, not cropped." : "",
      settings.fps !== project.settings.frameRate ? `The project is ${project.settings.frameRate} fps, so frames would be repeated or dropped.` : "",
      "Nothing was exported and the project did not change.",
    ].filter(Boolean);
    return { text: `Done (dry run). It would export ${summary} ${notes.join(" ")}` };
  }
  if (offScreen()) return fail("Not done. That version is not on screen. Bring it to the front with switch_version first.");
  const stateBefore = JSON.stringify(project.timeline.tracks.map((track) => track.clips.length));
  let result;
  try {
    result = await exportProjectMp4(theCut().getFullProject(), {
      width: settings.width,
      height: settings.height,
      frameRate: settings.fps,
      bitrate: Math.round(settings.videoBitrateMbps * 1000),
      audioSettings: {
        ...DEFAULT_VIDEO_SETTINGS.audioSettings,
        format: "aac",
        bitrate: settings.audioBitrateKbps,
        ...(request.loudnessLufs === undefined ? {} : { loudness: { enabled: true, targetLufs: request.loudnessLufs, truePeakCeilingDb: request.peakDb ?? -1 } }),
      },
    });
  } catch (error) {
    return fail(`Not done. ${error instanceof Error ? error.message : "The export failed."} No file was saved.`);
  }
  if (JSON.stringify(host.projectNow().timeline.tracks.map((track) => track.clips.length)) !== stateBefore) return fail("Can't tell. The project changed while it was exporting, so the file may not match it. It was not saved.");
  const name = `${(project.name || "project").replace(/[^\w.-]+/g, "_")}-export.mp4`;
  offerDownload(name, result.blob);
  keepExport(name, result.blob, result.overlayErrors);
  const report = result.loudness;
  const loudnessLine = request.loudnessLufs === undefined
    ? ""
    : report
      ? report.silent
        ? " The mix is silent, so nothing could be normalised."
        : ` Loudness: ${db(report.measuredLufs)} LUFS before, gain ${report.gainDb >= 0 ? "+" : ""}${db(report.gainDb)} dB${report.limiterEngaged ? `, the peak limiter engaged (up to ${db(report.maxGainReductionDb)} dB)` : ""}${report.output ? `, ${db(report.output.integrated)} LUFS and ${db(report.output.truePeak)} dBTP after` : ""}.`
      : " The file was written, but the export gave no loudness report, so the loudness is not confirmed.";
  return { text: `Done. Saved ${name} (${Math.round(result.blob.size / 1024)} KB) as a download: ${summary}${loudnessLine}${result.overlayErrors.length ? ` Overlays that failed and were left out: ${result.overlayErrors.join("; ")}.` : ""} Look at it with read_export_frames.` };
}

// ---- dispatch -----------------------------------------------------------------------------------------------------

export async function handleColorAudioTool(tool: string, input: Record<string, unknown>, host: ColorAudioHost): Promise<AgentResult> {
  if (!theCut().hasOpenProject) return fail("Not done. Open a project in Cobble before using the bridge.");
  if (tool === "apply_color") return applyColor(input, host);
  if (tool === "copy_clip_settings") return copySettings(input, host);
  if (tool === "inspect_color") return inspectColor(input, host);
  if (tool === "inspect_media") return inspectMedia(input, host);
  if (tool === "detect_beats") return detectBeats(input, host);
  if (tool === "denoise_audio") return denoise(input, host);
  if (tool === "match_loudness") return matchLoudness(input, host);
  if (tool === "detect_scenes") return detectScenes(input, host);
  if (tool === "apply_audio_effect") return audioEffect(input, host);
  return fail(`Not done. There is no tool named ${tool}. Call what_can_you_do.`);
}
