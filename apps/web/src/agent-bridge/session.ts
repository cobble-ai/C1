import { hasSound } from "../services/auto-transcribe";
import { profileText, useProfileStore } from "../stores/profile-store";
import { useProjectStore } from "../stores/project-store";
import { detachAudioActions } from "../services/audio-only";
import {
  applyTimelineToolEdits,
  buildTakeLines,
  buildTranscript,
  cutDuration,
  DEFAULT_GRAPHIC_TRANSFORM,
  DEFAULT_SHAPE_STYLE,
  DEFAULT_TEXT_STYLE,
  DEFAULT_TEXT_TRANSFORM,
  mergeTimeRanges,
  planTranscriptCut,
  overlayTemplateNames,
  overlayTemplates,
  type CodeOverlay,
  type OverlayParam,
  resolveTakeBoard,
  SUBTITLE_STYLE_PRESETS,
  wordRange,
  type Action,
  type Project,
  type ShapeClip,
  type ShapeType,
  type Subtitle,
  type TextClip,
  type TimeRange,
} from "@openreel/core";
import { ensureTrack, trackForClip } from "../stores/project/ensure-track";
import {
  checkEdit,
  runAsOneUndoStep,
  type EditorView,
  type Expectation,
} from "@openreel/agent-bridge";
import { getPreviewCanvas } from "../components/editor/scopes/preview-canvas-registry";
import { undoAgentTakeChange } from "../services/takes/bridge";
import { takeSourcesOf } from "../services/takes/sources";
import { isVoiceOverMediaName, listVoiceOverTakes } from "../services/voiceover/voiceover-logic";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { getTakesStore } from "../stores/takes-store";
import { useTimelineStore } from "../stores/timeline-store";
import { useUIStore } from "../stores/ui-store";
import { cuesFromPlacedWords, evenSizes, followSpeech, titleLines, type SpeechClip } from "./caption-cues";
import { clipIdsInOrder, orderKept } from "./line-order";
import { placedTranscriptWords } from "./placed-words";
import { cutWords, markFirstCut } from "./style-cut";
import { markCut, readStyle, updateStyle } from "./style-tools";
import { keepCaptionsOffFaces } from "../services/faces/caption-clear";
import { CAPTION_BASE, captionLook, pauseCuts } from "../services/style/style-apply";
import { colourName, KEY_LABEL } from "../services/style/style-profile";
import { activeStyle, findStyle, useStyleStore } from "../stores/style-store";
import { renderInSandbox } from "./overlay-sandbox";
import { overlayErrors } from "./overlay-renderer";
import { exportedFile, exportedNames, exportVersionsAsVideo, framesOfFile } from "./export-mp4";
import { addVersions, forkOntoNewVersion, offScreen, rememberVersion, switchToVersion, syncSpeeds, theCut, withSpeedsOf } from "./version-timeline";
import { useEngineStore } from "../stores/engine-store";
import { useVersions } from "../stores/versions-store";
import { handleTrialTool, TRIAL_TOOLS } from "./trial-tools";
import { isReferenceOnly, referencePlan, settingsPatch, sourceRange } from "./media-tools";
import { edgeCuts, rippleMoves, searchWords, splitsAt } from "./edit-plans";
import { handleInspirationTool, INSPIRATION_TOOLS } from "./inspiration-tools";
import { handlePlanMatchTool, PLAN_MATCH_TOOLS } from "./plan-match-tools";
import { handleInterchangeTool, INTERCHANGE_TOOLS } from "./interchange-tools";
import { COLOR_AUDIO_EDITS, COLOR_AUDIO_TOOLS, exportWithSettings, handleColorAudioTool, hasExportParams, type ColorAudioHost } from "./color-audio-tools";
import { applyCaptionLook, captionExtrasFrom, captionExtrasMissing, handlePictureTool, hasCaptionExtras, hideCaptionsUnderText, PICTURE_TOOLS, textSpans } from "./picture-tools";
import { CANVAS_TOOLS, handleCanvasTool } from "./canvas-tools";
import { handlePlanTool, PLAN_TOOLS, videoNote } from "./plan-tools";
import { VIEW_TOOLS } from "./view-tool-names";
import { REVIEW_TOOLS } from "./review-tool-names";
import { BUDDY_TOOLS } from "./buddy-tool-names";
import { MADE_EDITS, MADE_TOOLS } from "./made-tool-names";
import { LOOK_EDITS, LOOK_TOOLS } from "./look-tool-names";
import { PREVIEW_TOOLS } from "./preview-tool-names";
import { CUT_PLAN_TOOLS, handleCutTool } from "./cut-tools";
import { CHECK_TOOLS, handleCheckTool } from "./check-tools";

export interface AgentResult {
  text: string;
  isError?: boolean;
  images?: Array<{ mimeType: string; data: string }>;
}

const SHAPES = new Set(["rectangle", "circle", "ellipse", "triangle", "arrow", "line", "star"]);
const TAKE_NAME = /^(Screen|Webcam)_\d{8}T\d{6}\.webm$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function action(type: string, params: object): Action {
  return { type, id: crypto.randomUUID(), timestamp: Date.now(), params: params as Action["params"] };
}

export function secs(n: number): string {
  return `${Math.round(n * 1000) / 1000}s`;
}

function wordCount(cue: Subtitle): number {
  const timed = (cue.words ?? []).filter((word) => word.text.trim()).length;
  if (timed) return timed;
  const text = cue.text.trim();
  return text ? text.split(/\s+/).length : 0;
}

/** The clip's grade and audio effects as one string, so a change to either shows in the project check. */
function lookOf(clip: { colorGrading?: unknown; audioEffects?: Array<{ id: string; enabled?: boolean; params?: unknown }> }): string | undefined {
  const effects = (clip.audioEffects ?? []).map((effect) => [effect.id, effect.enabled, effect.params]);
  return clip.colorGrading || effects.length ? JSON.stringify([clip.colorGrading ?? null, effects]) : undefined;
}

function viewFrom(project: Project): EditorView {
  const clips = project.timeline.tracks.flatMap((track) =>
    track.clips.map((clip) => ({
      id: clip.id,
      trackId: track.id,
      mediaId: clip.mediaId,
      startTime: clip.startTime,
      duration: clip.duration,
      inPoint: clip.inPoint,
      outPoint: clip.outPoint,
      volume: clip.volume,
      speed: clip.speed ?? 1,
      fadeIn: clip.fade?.fadeIn ?? 0,
      fadeOut: clip.fade?.fadeOut ?? 0,
      look: lookOf(clip),
    })),
  );
  let duration = project.timeline.duration ?? 0;
  for (const clip of clips) duration = Math.max(duration, clip.startTime + clip.duration);
  for (const clip of project.textClips ?? []) duration = Math.max(duration, clip.startTime + clip.duration);
  const playback = useTimelineStore.getState();
  return {
    duration,
    clips,
    textClips: (project.textClips ?? []).map((clip) => ({
      id: clip.id,
      trackId: clip.trackId,
      text: clip.text,
      startTime: clip.startTime,
    })),
    shapeClips: (project.shapeClips ?? []).map((clip) => ({
      id: clip.id,
      startTime: clip.startTime,
      shapeType: clip.shapeType,
    })),
    subtitles: (project.timeline.subtitles ?? []).map((cue) => ({
      id: cue.id,
      text: cue.text,
      startTime: cue.startTime,
      endTime: cue.endTime,
      wordCount: wordCount(cue),
      style: cue.style
        ? {
            fontFamily: cue.style.fontFamily,
            fontSize: cue.style.fontSize,
            color: cue.style.color,
            position: cue.style.position,
          }
        : undefined,
      animationStyle: cue.animationStyle,
    })),
    playback: {
      state: playback.playbackState,
      playhead: playback.playheadPosition,
      loopEnabled: playback.loopEnabled,
      loopStart: playback.loopStart,
      loopEnd: playback.loopEnd,
      locked: playback.playbackLockedReason,
    },
    modal: useUIStore.getState().activeModal,
  };
}

export function projectNow(): Project {
  const store = theCut();
  const project = store.project;
  const full = store.getFullProject();
  return {
    ...project,
    textClips: project.textClips?.length ? project.textClips : full.textClips ?? [],
    shapeClips: project.shapeClips?.length ? project.shapeClips : full.shapeClips ?? [],
  };
}

function readView(): EditorView | null {
  const store = theCut();
  if (!store.hasOpenProject) return null;
  return viewFrom(projectNow());
}

export function fail(text: string): AgentResult {
  return { text, isError: true };
}

function fromCheck(check: { status: string; summary: string }, note?: string): AgentResult {
  const text = note && check.status !== "done" ? `${check.summary} ${note}` : check.summary;
  return { text, isError: check.status !== "done" };
}

async function runGrouped(description: string, actions: Action[], ...stages: Array<(() => Action[]) | undefined>): Promise<string | undefined> {
  const store = theCut();
  let error: string | undefined;
  await runAsOneUndoStep(store, description, async () => {
    // Each later stage is planned after the one before it has run, so it sees the clips that one made.
    for (const stage of [() => actions, ...stages]) {
      if (!stage) continue;
      for (const step of stage()) {
        const result = await theCut().executeAction(step);
        if (!result.success) {
          error = result.error?.message ?? `${step.type} was rejected.`;
          break;
        }
      }
      if (error) break;
    }
  });
  if (!offScreen()) syncSpeeds(theCut().project);
  return error;
}

/** Clips whose media has a transcript: the ones captions are made from. The heard ones first: the words under a silent shot are the speaker's, not the shot's. */
export function speechClips(project: Project): SpeechClip[] {
  const entries = getSourceTranscriptStore().getState().entries;
  const silent = (track: Project["timeline"]["tracks"][number], clip: { volume?: number }) => Number(Boolean(track.muted) || clip.volume === 0);
  return project.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, silent: silent(track, clip) })))
    .sort((a, b) => a.silent - b.silent).map(({ clip }) => clip)
    .filter((clip) => (entries[clip.mediaId]?.transcript?.words?.length ?? 0) > 0)
    .map((clip) => ({ id: clip.id, mediaId: clip.mediaId, start: clip.startTime, duration: clip.duration, inPoint: clip.inPoint, speed: clip.speed ?? 1 }));
}

/** After a clip edit, put each caption word back over the audio it came from. */
function captionsFollow(project: Project): () => Action[] {
  const cues = project.timeline.subtitles ?? [];
  const before = speechClips(project);
  return () => {
    if (!cues.length) return [];
    const now = projectNow();
    const moved = followSpeech(cues, before, speechClips(now));
    const same = JSON.stringify(moved.map((cue) => [cue.text, cue.startTime, cue.endTime])) === JSON.stringify((now.timeline.subtitles ?? []).map((cue) => [cue.text, cue.startTime, cue.endTime]));
    return same ? [] : [action("subtitle/setAll", { subtitles: moved })];
  };
}

function rangesOf(args: Record<string, unknown>, project: Project): { ranges: TimeRange[] } | { error: string } {
  const ranges: TimeRange[] = [];
  const given = Array.isArray(args.ranges) ? args.ranges : [];
  const words = Array.isArray(args.words) ? args.words : [];
  for (const range of given) {
    if (!isRecord(range)) return { error: "Not done. A range was not a start and end." };
    const start = num(range.start);
    const end = num(range.end);
    if (start === undefined || end === undefined || end <= start) {
      return { error: "Not done. Each range needs an end after its start, in seconds." };
    }
    ranges.push({ start, end });
  }
  for (const word of words) {
    if (!isRecord(word)) return { error: "Not done. A word was missing its times." };
    const start = num(word.start);
    const end = num(word.end);
    if (start === undefined || end === undefined || end <= start) {
      return { error: "Not done. Each word needs an end after its start, in seconds." };
    }
    ranges.push({ start, end });
  }
  if (isRecord(args.wordIndex)) {
    const first = num(args.wordIndex.first);
    const last = num(args.wordIndex.last);
    if (first === undefined || last === undefined) {
      return { error: "Not done. wordIndex needs a first and last index from read_transcript." };
    }
    try {
      ranges.push(wordRange(buildTranscript(project.timeline.subtitles ?? []), first, last));
    } catch (error) {
      return { error: `Not done. ${error instanceof Error ? error.message : "Those words are not in the transcript."}` };
    }
  }
  if (!ranges.length) return { error: "Not done. Pass ranges, words, or a wordIndex from read_transcript." };
  return { ranges: mergeTimeRanges(ranges) };
}

function contentEnd(project: Project): number {
  let end = project.timeline.duration ?? 0;
  for (const track of project.timeline.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.startTime + clip.duration);
  }
  return end;
}

function outside(span: { start: number; end: number }, keep: TimeRange[]): TimeRange[] {
  const merged = mergeTimeRanges(
    keep
      .filter((range) => range.end > span.start && range.start < span.end)
      .map((range) => ({
        start: Math.max(span.start, range.start),
        end: Math.min(span.end, range.end),
      })),
  );
  const cuts: TimeRange[] = [];
  let cursor = span.start;
  for (const range of merged) {
    if (range.start > cursor + 0.001) cuts.push({ start: cursor, end: range.start });
    cursor = Math.max(cursor, range.end);
  }
  if (span.end > cursor + 0.001) cuts.push({ start: cursor, end: span.end });
  return cuts;
}

async function applyPlan(label: string, project: Project, ranges: TimeRange[]): Promise<AgentResult> {
  let plan;
  try {
    plan = planTranscriptCut(project, ranges, crypto.randomUUID(), label);
  } catch (error) {
    return fail(`Not done. ${error instanceof Error ? error.message : "The edit was refused."}`);
  }
  if (!plan.edits.length) return fail("Not done. Nothing on the timeline overlaps those times.");
  const cut = applyTimelineToolEdits(project, plan.edits);
  // Captions follow the words they were made from; words whose audio was cut go with it.
  const cues = project.timeline.subtitles ?? [];
  const followed = cues.length ? followSpeech(cues, speechClips(project), speechClips(cut)) : [];
  const expected = viewFrom(cues.length ? { ...cut, timeline: { ...cut.timeline, subtitles: followed } } : cut);
  const before = viewFrom(project);
  const order = idsNow();
  const error = await runGrouped(label, [
    action("timeline/toolEdit", { edits: plan.edits, label: plan.label }),
  ], cues.length ? captionsFollow(project) : undefined);
  if (!orderKept(order, idsNow())) {
    await theCut().undo();
    return fail(`Not done. That edit changed the line order (${order.join(", ")} became ${idsNow().join(", ")}). It was rolled back.`);
  }
  if (!error) rememberVersion();
  const after = readView();
  return fromCheck(
    checkEdit(
      [{
        kind: "timeline",
        label,
        clips: expected.clips,
        subtitles: (expected.subtitles ?? []).map((cue) => ({
          id: cue.id,
          text: cue.text,
          startTime: cue.startTime,
          endTime: cue.endTime,
          wordCount: cue.wordCount,
        })),
      }],
      before,
      after,
    ),
    error,
  );
}

/** Cut one stretch out of the open cut, everything after it moving up and the captions following: one undo step. */
export async function cutStretch(label: string, start: number, end: number): Promise<string | undefined> {
  const result = await applyPlan(label, projectNow(), [{ start, end }]);
  return result.isError ? result.text.replace(/^Not done\. /, "") : undefined;
}

function mediaName(project: Project, mediaId: string): string {
  return project.mediaLibrary.items.find((item) => item.id === mediaId)?.name ?? mediaId;
}

function readProject(project: Project): string {
  const view = viewFrom(project);
  return [
    `Project “${project.name}”.`,
    `Frame ${project.settings.width}×${project.settings.height} at ${project.settings.frameRate} fps.`,
    `Timeline ${secs(view.duration)}.`,
    `${project.timeline.tracks.length} tracks, ${view.clips.length} clips, ${(project.textClips ?? []).length} text overlays, ${(project.shapeClips ?? []).length} shapes, ${(project.timeline.subtitles ?? []).length} captions, ${project.mediaLibrary.items.length} media items.`,
  ].join(" ");
}

function readTimeline(project: Project): string {
  const lines: string[] = [`Timeline ${secs(viewFrom(project).duration)}.`];
  for (const track of project.timeline.tracks) {
    lines.push(`Track ${track.id} “${track.name}” (${track.type}${track.locked ? ", locked" : ""}).`);
    for (const clip of track.clips) {
      lines.push(
        `  Clip ${clip.id} media ${clip.mediaId} “${mediaName(project, clip.mediaId)}” at ${secs(clip.startTime)} for ${secs(clip.duration)}, source ${secs(clip.inPoint)}–${secs(clip.outPoint)}, volume ${clip.volume}, speed ${clip.speed ?? 1}${clip.fade && (clip.fade.fadeIn > 0 || clip.fade.fadeOut > 0) ? `, sound fades in over ${secs(clip.fade.fadeIn)} and out over ${secs(clip.fade.fadeOut)}` : ""}.`,
      );
    }
  }
  for (const clip of project.textClips ?? []) {
    lines.push(`Text ${clip.id} on ${clip.trackId} at ${secs(clip.startTime)} for ${secs(clip.duration)}: “${clip.text}”.`);
  }
  for (const clip of project.shapeClips ?? []) {
    lines.push(`Shape ${clip.id} (${clip.shapeType}) on ${clip.trackId} at ${secs(clip.startTime)} for ${secs(clip.duration)}.`);
  }
  const look = project.timeline.subtitles?.[0]?.style;
  if (look) lines.push(`Captions are ${look.fontFamily} at size ${look.fontSize}, ${look.position}.`);
  for (const cue of project.timeline.subtitles ?? []) {
    lines.push(`Caption ${cue.id} ${secs(cue.startTime)}–${secs(cue.endTime)}: “${cue.text}”.`);
  }
  for (const marker of project.timeline.markers ?? []) {
    lines.push(`Marker ${marker.id} at ${secs(marker.time)}: ${marker.label}.`);
  }
  for (const overlay of project.codeOverlays ?? []) {
    lines.push(`Motion overlay ${overlay.id} (${overlay.template ?? "custom code"}) at ${secs(overlay.start)} for ${secs(overlay.duration)}.`);
  }
  return lines.join("\n");
}

function readMedia(project: Project): string {
  if (!project.mediaLibrary.items.length) return "The media library is empty. Import a file in the editor before adding a clip.";
  return project.mediaLibrary.items
    .map((item) => {
      const size = item.type === "audio" ? "" : ` ${item.metadata.width}×${item.metadata.height}`;
      return `${item.id} “${item.name}” ${item.type}${size} ${secs(item.metadata.duration)}`;
    })
    .join("\n");
}

/** Where transcription stands for each clip with sound, in plain words: what the agent can rely on now. */
export function transcriptionStatus(project: Project, mediaId?: string): string {
  const entries = getSourceTranscriptStore().getState().entries;
  const items = project.mediaLibrary.items.filter((item) => (!mediaId || item.id === mediaId) && (item.type === "audio" || item.type === "video"));
  if (!items.length) return mediaId ? `There is no clip ${mediaId} with sound.` : "Transcription: there are no clips with sound in the project.";
  const lines = items.map((item) => {
    const entry = entries[item.id];
    const words = entry?.transcript?.words.length ?? 0;
    let state: string;
    if (!hasSound(item)) state = "no sound track, nothing to transcribe";
    else if (!entry || entry.status === "idle" || entry.status === "none") state = "waiting to be transcribed";
    else if (entry.status === "ready") state = words ? `done, ${words} words` : "done, no speech found";
    else if (entry.status === "transcribing") state = `transcribing${typeof entry.progress === "number" ? `, ${Math.round(entry.progress * 100)}%` : ""}`;
    else if (entry.status === "queued") state = "waiting to be transcribed";
    else if (entry.status === "offline") state = "the file is offline, so it cannot be transcribed";
    else state = `not transcribed: ${entry.error ?? "it failed"}`;
    return `- ${item.id} “${item.name}”: ${state}`;
  });
  const pending = items.filter((item) => hasSound(item) && !["ready", "error", "offline"].includes(entries[item.id]?.status ?? "")).length;
  return [`Transcription${pending ? ` (${pending} not done yet; pass wait to wait for them)` : " (all done)"}:`, ...lines].join("\n");
}

/** Until every clip with sound (or the one asked for) is done or failed, or the time runs out. */
async function waitForTranscripts(projectNow: () => Project, mediaId: string | undefined, ms: number): Promise<void> {
  const until = Date.now() + ms;
  const pending = () => {
    const entries = getSourceTranscriptStore().getState().entries;
    return projectNow().mediaLibrary.items.some((item) => (!mediaId || item.id === mediaId) && hasSound(item) && !["ready", "error", "offline"].includes(entries[item.id]?.status ?? ""));
  };
  while (pending() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 1000));
}

function readTranscript(project: Project, mediaId?: string): string {
  const lines: string[] = [];
  const captions = buildTranscript(project.timeline.subtitles ?? []);
  if (captions.words.length) {
    lines.push("Timeline captions (seconds on the timeline):");
    captions.words.forEach((word, index) => {
      lines.push(`${index}. “${word.text}” ${secs(word.start)}–${secs(word.end)}`);
    });
  } else {
    lines.push("There are no caption words on the timeline.");
  }
  const entries = getSourceTranscriptStore().getState().entries;
  const items = project.mediaLibrary.items.filter((item) => !mediaId || item.id === mediaId);
  for (const item of items) {
    const entry = entries[item.id];
    const words = entry?.transcript?.words ?? [];
    if (!words.length) continue;
    lines.push(`Source transcript for ${item.id} “${item.name}” (source seconds, and timeline seconds when a clip covers them):`);
    for (const word of words) {
      const placed = project.timeline.tracks.flatMap((track) => track.clips).find((clip) => {
        if (clip.mediaId !== item.id) return false;
        return word.start >= clip.inPoint - 0.01 && word.end <= clip.outPoint + 0.01;
      });
      const timeline = placed
        ? ` timeline ${secs(placed.startTime + (word.start - placed.inPoint) / (placed.speed || 1))}–${secs(placed.startTime + (word.end - placed.inPoint) / (placed.speed || 1))}`
        : "";
      lines.push(`“${word.text}” source ${secs(word.start)}–${secs(word.end)}${timeline}`);
    }
  }
  if (lines.length === 1 && !captions.words.length) {
    lines.push("No source transcript is loaded either. Transcribe in the editor, then read again.");
  }
  return lines.join("\n");
}

function recordedTakes(project: Project): string {
  const recorded = project.mediaLibrary.items.filter((item) => {
    if (item.type === "audio") return item.metadata?.recordedTake === "voiceover" || isVoiceOverMediaName(item.name);
    if (item.type !== "video") return false;
    return Boolean(item.metadata?.recordedTake) || TAKE_NAME.test(item.name);
  });
  const names = new Map(project.mediaLibrary.items.map((item) => [item.id, item.name]));
  const voice = listVoiceOverTakes(project.timeline.tracks, names);
  if (!recorded.length && !voice.length) return "";
  const lines = recorded.map((item) => {
    const kind = item.metadata?.recordedTake ?? (item.type === "audio" ? "voiceover" : "recording");
    return `Recording ${item.id} “${item.name}” ${kind} ${secs(item.metadata.duration)}.`;
  });
  for (const take of voice) {
    lines.push(`Voice-over clip ${take.clipId} “${take.name}” on ${take.trackId} at ${secs(take.startTime)} for ${secs(take.duration)}.`);
  }
  return lines.join("\n");
}

function signalsOf(take: { signals: { cutOff: boolean; restart: boolean; fillers: readonly string[]; longPauseBefore: boolean; longPauseAfter: boolean; pauseBefore: number; pauseAfter: number | null } }): string {
  const flags = [
    take.signals.cutOff ? "cut off" : "",
    take.signals.restart ? "restart" : "",
    take.signals.fillers.length ? `fillers: ${take.signals.fillers.join(", ")}` : "",
    take.signals.longPauseBefore ? `long pause before ${take.signals.pauseBefore.toFixed(1)}s` : "",
    take.signals.longPauseAfter && take.signals.pauseAfter !== null ? `long pause after ${take.signals.pauseAfter.toFixed(1)}s` : "",
  ].filter(Boolean);
  return flags.length ? ` (${flags.join("; ")})` : "";
}

async function readSpeechTakes(project: Project): Promise<string> {
  await getSourceTranscriptStore().getState().refreshAll(project.mediaLibrary.items);
  const sources = takeSourcesOf(project.mediaLibrary.items, getSourceTranscriptStore().getState().entries);
  const recorded = recordedTakes(project);
  const working = project.mediaLibrary.items
    .map((item) => ({ item, entry: getSourceTranscriptStore().getState().entries[item.id] }))
    .find(({ entry }) => entry?.status === "transcribing" || entry?.status === "queued");
  if (!sources.length && working) {
    const at = typeof working.entry.progress === "number" ? ` (${Math.round(working.entry.progress * 100)}%)` : "";
    return `Cobble is transcribing “${working.item.name}” now${at}. The first time, it downloads a speech model, which can take several minutes. Call read_takes again in a minute.`;
  }
  if (!sources.length) {
    return recorded || "There are no speech takes yet. Transcribe a clip in the Footage panel. Words, times, and the chosen attempt show up here after that.";
  }
  const grouped = buildTakeLines(sources);
  const board = await getTakesStore().getState().load(project.id);
  const lines = resolveTakeBoard(grouped, board);
  const speech = lines.map((line, index) => {
    const attempts = line.takes.map((take) => {
      const chosen = take.id === line.chosen.id ? " chosen" : "";
      const lock = line.chosenBy === "manual" && take.id === line.chosen.id ? ", locked by hand" : "";
      return `  ${take.id}${chosen}${lock} ${secs(take.start)}–${secs(take.end)} “${take.text}”${signalsOf(take)}`;
    });
    return `Line ${index + 1} (${line.chosenBy}):\n${attempts.join("\n")}`;
  });
  return [speech.join("\n"), recorded].filter(Boolean).join("\n");
}

/** A part of the picture, as shares of its width and height (0 to 1). */
export interface FrameRegion { x: number; y: number; width: number; height: number }

/** A region the agent passed, checked: shares of the frame, inside it. */
export function regionFrom(value: unknown): FrameRegion | string | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) return "region is { x, y, width, height }, each from 0 to 1.";
  const [x, y, width, height] = [num(value.x), num(value.y), num(value.width), num(value.height)];
  if (x === undefined || y === undefined || width === undefined || height === undefined) return "region needs x, y, width and height, each from 0 to 1.";
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.0001 || y + height > 1.0001) return "region must lie inside the frame: x and y from 0, width and height above 0, x + width and y + height at most 1.";
  return { x, y, width, height };
}

/** The part of a picture asked for, zoomed so its longer side is at most maxWidth (the whole picture when there is no region). */
function cropped(source: CanvasImageSource, width: number, height: number, region: FrameRegion | undefined, maxWidth: number): HTMLCanvasElement | null {
  const from = region ? { x: region.x * width, y: region.y * height, w: region.width * width, h: region.height * height } : { x: 0, y: 0, w: width, h: height };
  let outW: number;
  let outH: number;
  if (region) {
    outW = Math.max(1, Math.round(Math.min(maxWidth, maxWidth * (from.w / from.h))));
    outH = Math.max(1, Math.round(outW * (from.h / from.w)));
    if (outH > maxWidth) { outH = maxWidth; outW = Math.max(1, Math.round(outH * (from.w / from.h))); }
  } else {
    const scale = Math.min(1, maxWidth / width);
    outW = Math.max(1, Math.round(width * scale));
    outH = Math.max(1, Math.round(height * scale));
  }
  const frame = document.createElement("canvas");
  frame.width = outW;
  frame.height = outH;
  const context = frame.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, from.x, from.y, from.w, from.h, 0, 0, outW, outH);
  return frame;
}

/**
 * The picture at each timeline time, as canvases: from the preview when the cut is on screen, from the video engine
 * when it is not. With a region only that part is returned, zoomed. Frames that could not be made are named in notes.
 */
/** `quiet` draws them apart from the preview, so the playhead stays where the person left it (the Edit panel). */
export async function captureFrames(times: number[], region?: FrameRegion, maxWidth = 640, quiet = false): Promise<{ frames: Array<{ time: number; canvas: HTMLCanvasElement }>; notes: string[]; error?: string }> {
  const frames: Array<{ time: number; canvas: HTMLCanvasElement }> = [];
  const notes: string[] = [];
  if (quiet || offScreen()) {
    const engine = useEngineStore.getState().getVideoEngine();
    if (!engine) return { frames, notes, error: "Can't tell what those frames show. The video engine is not ready yet." };
    const { project: cut } = theCut();
    const { textClips = [], shapeClips = [], svgClips = [], stickerClips = [] } = cut;
    const project: Project = { ...cut, timeline: { ...cut.timeline, ownOverlays: { textClips, shapeClips, svgClips, stickerClips } } };
    await withSpeedsOf(project, async () => {
      for (const time of times) {
        const frame = await engine.renderFrame(project, Math.max(0, time), project.settings.width, project.settings.height);
        const canvas = cropped(frame.image as CanvasImageSource, project.settings.width, project.settings.height, region, maxWidth);
        frame.image.close();
        if (canvas) frames.push({ time, canvas });
        else notes.push(`Can't tell about ${secs(time)}. The picture could not be copied.`);
      }
    });
    return { frames, notes };
  }
  const canvas = getPreviewCanvas();
  if (!canvas || canvas.width < 2 || canvas.height < 2) {
    return { frames, notes, error: "Can't tell what those frames show. The preview canvas is not on screen." };
  }
  const timeline = useTimelineStore.getState();
  timeline.pause();
  for (const time of times) {
    // The preview does not redraw for a seek to where it already is, so an edit made since (a grade, a title) would
    // not show: step off the time first.
    if (Math.abs(useTimelineStore.getState().playheadPosition - Math.max(0, time)) < 0.001) {
      timeline.seekTo(Math.max(0, time) + 0.5);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    timeline.seekTo(Math.max(0, time));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // Wait until the preview says the frame at this time is on the canvas (it can take a while when
    // the compositor draws motion overlays), up to 4 s.
    const live = () => getPreviewCanvas() ?? canvas;
    for (let waited = 0; waited < 4_000 && live().getAttribute("aria-busy") === "true"; waited += 40) {
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
    const source = live();
    const frame = cropped(source, source.width, source.height, region, maxWidth);
    if (frame) frames.push({ time, canvas: frame });
    else notes.push(`Can't tell about ${secs(time)}. The preview could not be copied.`);
  }
  return { frames, notes };
}

async function readFrames(times: number[], region?: FrameRegion): Promise<AgentResult> {
  const { frames, notes, error } = await captureFrames(times, region);
  if (error) return fail(error);
  const images: Array<{ mimeType: string; data: string }> = [];
  for (const { time, canvas } of frames) {
    const data = canvas.toDataURL("image/jpeg", 0.72).split(",")[1] ?? "";
    if (!data) {
      notes.push(`Can't tell about ${secs(time)}. The preview was empty.`);
      continue;
    }
    images.push({ mimeType: "image/jpeg", data });
    notes.push(`Frame at ${secs(time)}${region ? `, the part at x ${region.x}, y ${region.y}, ${region.width} wide, ${region.height} tall` : ""}.`);
  }
  return { text: `${notes.join(" ")}${offScreen() ? ` This is ${theCut().versionId}, which is not on screen.` : ""}`, images, isError: images.length === 0 };
}

export const captionsMoved = (at: number): string => `In their usual place the captions would be on a face, so all of them sit at ${at}% of the frame's height instead (edit_captions with position or y moves them).`;

function chunkCues(cues: readonly Subtitle[], maxWords: number): Subtitle[] {
  const next: Subtitle[] = [];
  for (const cue of cues) {
    const words = cue.words?.filter((word) => word.text.trim()) ?? [];
    const tokens = words.length
      ? words.map((word) => ({ text: word.text.trim(), start: word.startTime, end: word.endTime }))
      : cue.text.trim().split(/\s+/).filter(Boolean).map((text, index, all) => {
          const span = (cue.endTime - cue.startTime) / all.length;
          return { text, start: cue.startTime + index * span, end: cue.startTime + (index + 1) * span };
        });
    if (tokens.length <= maxWords) {
      next.push(cue);
      continue;
    }
    let index = 0;
    for (const size of evenSizes(tokens.length, maxWords)) {
      const slice = tokens.slice(index, index + size);
      index += size;
      next.push({
        ...cue,
        id: index === size ? cue.id : crypto.randomUUID(),
        text: slice.map((word) => word.text).join(" "),
        startTime: slice[0].start,
        endTime: slice[slice.length - 1].end,
        words: slice.map((word) => ({ text: word.text, startTime: word.start, endTime: word.end })),
      });
    }
  }
  return next;
}

function idsNow(): string[] {
  const project = projectNow();
  return clipIdsInOrder(project.timeline.tracks.flatMap((track) => track.clips));
}

async function editChecked(
  description: string,
  actions: Action[],
  expectations: Expectation[],
  before: EditorView,
  preserveOrder = true,
): Promise<AgentResult> {
  const order = idsNow();
  const moves = actions.some((next) => next.type.startsWith("clip/") || next.type === "timeline/toolEdit");
  const error = await runGrouped(description, actions, moves ? captionsFollow(projectNow()) : undefined);
  if (preserveOrder && !orderKept(order, idsNow())) {
    await theCut().undo();
    return fail(`Not done. That edit changed the line order (${order.join(", ")} became ${idsNow().join(", ")}). It was rolled back.`);
  }
  if (!error) rememberVersion();
  return fromCheck(checkEdit(expectations, before, readView()), error);
}

/** An opening title: high in the picture, away from where a face usually is, sized to the picture and broken to fit it. */
function openingTitle(opening: string, project: Project, y = 0.18): Pick<TextClip, "text" | "style" | "transform"> {
  const { width, height } = project.settings;
  const fontSize = Math.round(Math.min(width * 0.075, height * 0.09));
  const pen = document.createElement("canvas").getContext("2d");
  if (pen) pen.font = `bold ${fontSize}px ${DEFAULT_TEXT_STYLE.fontFamily}`;
  const fits = (line: string) => (pen?.measureText(line).width ?? line.length * fontSize * 0.55) <= width * 0.84;
  return {
    text: titleLines(opening, fits),
    style: { ...DEFAULT_TEXT_STYLE, fontSize, strokeWidth: 0, shadowColor: "rgba(0, 0, 0, 0.6)", shadowBlur: Math.round(fontSize * 0.3), shadowOffsetX: 0, shadowOffsetY: Math.round(fontSize * 0.04) },
    transform: { ...DEFAULT_TEXT_TRANSFORM, position: { x: 0.5, y: Math.min(0.9, Math.max(0.1, y)) } },
  };
}

/** The whole cut faster or slower: every clip, title and overlay keeps its place in what is said. */
async function editPace(project: Project, factor: number): Promise<AgentResult> {
  const r = (seconds: number) => Math.round(seconds * 1e6) / 1e6;
  const before = viewFrom(project);
  const actions: Action[] = [];
  for (const track of project.timeline.tracks) {
    // Faster: earlier clips shrink first, so each one moves into room that is already free. Slower: the other way round.
    const clips = [...track.clips].sort((a, b) => (factor >= 1 ? a.startTime - b.startTime : b.startTime - a.startTime));
    for (const clip of clips) {
      const resize = action("clip/setSpeed", { clipId: clip.id, speed: r((clip.speed ?? 1) * factor) });
      const move = action("clip/move", { clipId: clip.id, startTime: r(clip.startTime / factor) });
      actions.push(...(clip.startTime <= 1e-6 ? [resize] : factor >= 1 ? [resize, move] : [move, resize]));
    }
  }
  for (const clip of project.textClips ?? []) {
    // The opening stays on screen as long as it did, so it can be read.
    if (!clip.id.startsWith("opening-")) actions.push(action("text/update", { clipId: clip.id, updates: { startTime: r(clip.startTime / factor), duration: r(clip.duration / factor) } }));
  }
  const overlays = project.codeOverlays ?? [];
  if (overlays.length) actions.push(action("codeOverlay/setAll", { overlays: overlays.map((item) => ({ ...item, start: r(item.start / factor), duration: r(item.duration / factor) })) }));
  const ends = (view: EditorView) => Math.max(0, ...view.clips.map((clip) => clip.startTime + clip.duration));
  const error = await runGrouped("Change the pace", actions, captionsFollow(project));
  const after = viewFrom(projectNow());
  const wrong = before.clips.find((clip) => {
    const now = after.clips.find((item) => item.id === clip.id);
    return !now || Math.abs(now.startTime - clip.startTime / factor) > 0.05 || Math.abs(now.duration - clip.duration / factor) > 0.05;
  });
  if (error || wrong) {
    await theCut().undo();
    return fail(`Not done. ${error ?? `Clip ${wrong?.id} did not end up where it should.`} It was rolled back.`);
  }
  rememberVersion();
  return { text: `Done. The cut runs ${factor > 1 ? "faster" : "slower"}: ${secs(ends(after))}, was ${secs(ends(before))}. Nothing was cut.` };
}

/** Put a saved style on the cut: the pauses first, then the captions. One call is one undo. */
async function applyStyle(input: Record<string, unknown>): Promise<AgentResult> {
  const wanted = str(input.name);
  const { styles } = useStyleStore.getState();
  const style = wanted ? findStyle(styles, wanted) : activeStyle();
  if (!style) {
    return fail(wanted
      ? `Not done. No style named “${wanted}”. read_style lists what is saved.`
      : "Not done. No style is set. Save one with update_style (active: true), or ask the person to make one in Style.");
  }
  const { values } = style;
  let project = projectNow();
  if (!project.timeline.tracks.some((track) => track.clips.length)) return fail("Not done. The timeline is empty.");
  const said: string[] = [];
  // Pauses: no gap between two words stays longer than the style's.
  const cuts = pauseCuts(cutWords(project), values.pauseSeconds);
  if (cuts.length) {
    const cut = await applyPlan(`Tightened ${cuts.length} ${cuts.length === 1 ? "pause" : "pauses"} to ${values.pauseSeconds} s.`, project, cuts);
    if (cut.isError) return fail(`Not done. The pauses were not tightened, and nothing else was changed. ${cut.text}`);
    said.push(`${cuts.length} ${cuts.length === 1 ? "pause" : "pauses"} tightened to ${values.pauseSeconds} s (${secs(cutDuration(cuts))} cut)`);
  } else {
    said.push(`no pause was longer than ${values.pauseSeconds} s`);
  }
  // Captions: the words regrouped, and the look.
  project = projectNow();
  const cues = project.timeline.subtitles ?? [];
  const timed = cues.flatMap((cue) => (cue.words ?? []).filter((word) => word.text.trim()).map((word) => ({ text: word.text, start: word.startTime, end: word.endTime })));
  const plain = cues.every((cue) => !cue.captionTrackId && !cue.language);
  const source = timed.length && plain ? timed : cues.length ? [] : placedTranscriptWords(project);
  let next: Subtitle[];
  if (source.length) {
    const animation = cues[0]?.animationStyle;
    next = cuesFromPlacedWords(source, values.wordsPerCaption).map((cue) => ({ id: crypto.randomUUID(), ...cue, ...(animation ? { animationStyle: animation } : {}) }));
  } else if (cues.length) {
    next = chunkCues(cues, values.wordsPerCaption);
  } else {
    return fail(`Not done. ${said.join("; ")}. There are no caption words on the timeline and no transcript words inside the clips, so the captions were not made.`);
  }
  const height = project.settings.height;
  // In the style's place, unless that is on somebody's face there (prompt 29).
  const { cues: styled, moved } = await keepCaptionsOffFaces(project, next.map((cue) => ({ ...cue, style: captionLook(values, height, cue.style ?? CAPTION_BASE, project.settings.height > project.settings.width) })));
  const look = styled[0]?.style;
  const before = viewFrom(project);
  const result = await editChecked("Apply style", [action("subtitle/setAll", { subtitles: styled })], [
    { kind: "words-per-caption", maxWords: values.wordsPerCaption },
    ...(look ? [{ kind: "caption-style" as const, fontFamily: look.fontFamily, fontSize: look.fontSize, color: look.color, position: look.position }] : []),
  ], before);
  if (result.isError) return fail(`Not done. ${said.join("; ")}, but the captions were not changed. ${result.text}`);
  markFirstCut(style.id);
  return {
    text: `Done. Applied “${style.name}”: ${styled.length} captions of at most ${values.wordsPerCaption} ${values.wordsPerCaption === 1 ? "word" : "words"}, ${values.captionWeight} ${colourName(values.captionColor)} text with ${values.captionEdge === "box" ? "a box" : values.captionEdge === "outline" ? "an outline" : "a soft shadow"}; ${said.join("; ")}.${moved === undefined ? "" : ` ${captionsMoved(moved)}`} ${KEY_LABEL.hook} in this style: ${values.hook}; cuts a minute: ${values.cutsPerMinute}. Remembered this cut, so Refine can tell what the person changes by hand next.`,
  };
}

/**
 * Agent-written overlay code. On only while the sandbox (overlay-sandbox.ts)
 * passes every attack test in e2e/overlay-sandbox.spec.ts (AUDIT.md C1, M3).
 */
export const CUSTOM_OVERLAY_CODE = true;

const PROBE_SIZE = { width: 640, height: 360 };

/** Render the first, middle and last frame. The first error, or null. */
async function probeOverlay(overlay: CodeOverlay): Promise<string | null> {
  const end = Math.max(0, overlay.duration - 1 / 30);
  const frames = await renderInSandbox({ code: overlay.code, params: overlay.params ?? {}, size: PROBE_SIZE, times: [0, end / 2, end], seed: `${overlay.id}|${overlay.code}` });
  const failed = frames.find((frame) => "error" in frame);
  return failed && "error" in failed ? failed.error : null;
}

function cleanParams(value: unknown): Record<string, OverlayParam> | string {
  if (value === undefined) return {};
  if (!isRecord(value)) return "params must be an object of names to values.";
  const out: Record<string, OverlayParam> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" || typeof entry === "boolean" || (typeof entry === "number" && Number.isFinite(entry))) out[key] = entry;
    else if (Array.isArray(entry) && entry.every((item) => typeof item === "string")) out[key] = entry as string[];
    else return `params.${key} must be text, a number, true or false, or a list of text.`;
  }
  if (JSON.stringify(out).length > 8_000) return "params are too long.";
  return out;
}

let overlayCount = 0;

async function placeOverlay(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  const start = num(input.start);
  const duration = num(input.duration);
  if (start === undefined || duration === undefined || start < 0 || duration <= 0) return fail("Not done. Pass a start of 0 or more and a duration above 0, in seconds.");
  const params = cleanParams(input.params);
  if (typeof params === "string") return fail(`Not done. ${params}`);
  const templateName = str(input.template) ?? str(input.example);
  const custom = typeof input.code === "string" && !templateName;
  if (custom && !CUSTOM_OVERLAY_CODE) {
    return fail("Not done. Custom overlay code is switched off because its sandbox has not passed every attack test. Place a template with place_overlay_template.");
  }
  if (tool === "place_overlay_template" && !templateName) return fail("Not done. Pass a template name from list_overlay_examples.");
  const template = templateName ? overlayTemplates[templateName] : undefined;
  if (templateName && !template) return fail(`Not done. No template named ${templateName}. These exist: ${overlayTemplateNames.join(", ")}.`);
  if (!custom && !template) return fail("Not done. Pass a template, or code.");
  const overlay: CodeOverlay = {
    id: `motion-${Date.now().toString(36)}-${(overlayCount += 1)}`,
    start,
    duration,
    code: template ? template.code : String(input.code),
    params: template ? { ...template.params, ...params } : params,
    ...(templateName ? { template: templateName } : {}),
  };
  const broken = await probeOverlay(overlay);
  if (broken) return fail(`Not done. The overlay failed in the sandbox: ${broken}`);
  const error = await runGrouped(templateName ? `Add ${templateName}` : "Add motion overlay", [action("codeOverlay/setAll", { overlays: [...(projectNow().codeOverlays ?? []), overlay] })]);
  if (error) return fail(`Not done. ${error}`);
  rememberVersion();
  return { text: `Done. Placed ${overlay.id} (${templateName ?? "custom code"}) at ${secs(start)} for ${secs(duration)}. Look at it with render_overlay_frames or read_frames.` };
}

async function editOverlay(input: Record<string, unknown>): Promise<AgentResult> {
  const id = str(input.id);
  const overlays = projectNow().codeOverlays ?? [];
  const current = overlays.find((item) => item.id === id);
  if (!current) return fail("Not done. No overlay with that id. Call list_code_overlays.");
  const params = cleanParams(input.params);
  if (typeof params === "string") return fail(`Not done. ${params}`);
  if (typeof input.code === "string" && !CUSTOM_OVERLAY_CODE) {
    return fail("Not done. Custom overlay code is switched off because its sandbox has not passed every attack test. Change params, start or duration.");
  }
  const start = num(input.start) ?? current.start;
  const duration = num(input.duration) ?? current.duration;
  if (start < 0 || duration <= 0) return fail("Not done. The start must be 0 or more and the duration above 0.");
  const next: CodeOverlay = {
    ...current,
    start,
    duration,
    params: { ...(current.params ?? {}), ...params },
    ...(typeof input.code === "string" ? { code: input.code, template: undefined } : {}),
  };
  const broken = await probeOverlay(next);
  if (broken) return fail(`Not done. With that change the overlay fails: ${broken}. Nothing was changed.`);
  const error = await runGrouped("Edit motion overlay", [action("codeOverlay/setAll", { overlays: overlays.map((item) => (item.id === id ? next : item)) })]);
  if (error) return fail(`Not done. ${error}`);
  rememberVersion();
  return { text: `Done. ${id} is at ${secs(start)} for ${secs(duration)} with params ${JSON.stringify(next.params)}.` };
}

/** Overlay frames as pictures on grey, so white shows. */
async function overlayFrames(overlay: CodeOverlay, times: number[]): Promise<AgentResult> {
  if (!times.length) return fail("Not done. Pass times, in seconds from the overlay's start.");
  const frames = await renderInSandbox({ code: overlay.code, params: overlay.params ?? {}, size: PROBE_SIZE, times, seed: `${overlay.id}|${overlay.code}` });
  const images: Array<{ mimeType: string; data: string }> = [];
  const notes: string[] = [];
  for (const frame of frames) {
    if ("error" in frame) {
      notes.push(`${secs(frame.time)} failed: ${frame.error}`);
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.width = PROBE_SIZE.width;
    canvas.height = PROBE_SIZE.height;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#6b6b6b";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(frame.bitmap, 0, 0);
    images.push({ mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "" });
    notes.push(`Overlay at ${secs(frame.time)} from its start, on grey.`);
  }
  return { text: notes.join("\n"), images, isError: images.length === 0 };
}

/** Everything an edit can change that the timeline view does not show: clips' looks, text, masks, captions. */
function fullPrint(project: Project): string {
  return JSON.stringify([project.timeline.tracks, project.timeline.subtitles ?? [], project.textClips ?? [], project.masks ?? []]);
}

/** Tools from this file that change the cut without an edit_ name. */
const CUT_TOOLS = new Set(["remove_silence", "insert_clips", "swap_clip_media", "rename_media", "set_project"]);

/** Tools that change the cut itself. */
export function changesTheCut(tool: string): boolean {
  return tool.startsWith("edit_") || COLOR_AUDIO_EDITS.has(tool) || PICTURE_TOOLS.has(tool) || CUT_TOOLS.has(tool) || CUT_PLAN_TOOLS.has(tool) || tool === "apply_style" || tool === "undo" || tool === "redo" || tool === "fix_finding" || MADE_EDITS.has(tool) || LOOK_EDITS.has(tool) || tool === "place_overlay_template" || tool === "create_code_overlay" || tool === "remove_code_overlay";
}

/** What the colour, looking and sound tools borrow from here. */
const colorAudioHost: ColorAudioHost = {
  captureFrames,
  regionFrom,
  projectNow,
  run: (description, actions, followCaptions) => runGrouped(description, actions, followCaptions ? captionsFollow(projectNow()) : undefined),
};

/**
 * A fetched file kept on disk (the browser's private storage), not in memory: Chrome holds at most about 2 GB of
 * in-memory files, and a shoot is more than that. Falls back to memory where that storage is missing.
 */
async function diskBacked(response: Response, name: string): Promise<File> {
  const type = response.headers.get("content-type") ?? "";
  try {
    if (!response.body || !navigator.storage?.getDirectory) throw new Error("no private storage");
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle("cobble-imports", { create: true });
    const handle = await folder.getFileHandle(`${crypto.randomUUID()}-${name.replace(/[^\w.\- ]+/g, "_")}`, { create: true });
    const writable = await handle.createWritable();
    await response.body.pipeTo(writable);
    const stored = await handle.getFile();
    return new File([stored], name, { type: type || stored.type, lastModified: Date.now() });
  } catch (error) {
    if (response.bodyUsed) throw error;
    const blob = await response.blob();
    return new File([blob], name, { type: blob.type, lastModified: Date.now() });
  }
}

export async function handleTool(tool: string, args: unknown): Promise<AgentResult> {
  const input = isRecord(args) ? args : {};
  const store = theCut();
  const versions = useVersions.getState();
  // With variations about, an edit that does not say which version it is for could land in the main cut.
  if (changesTheCut(tool) && !str(input.versionId) && versions.set.versions.some((version) => version.brief)) {
    return fail(`Not done. This project has variations, so say which version to change: pass versionId (${versions.set.currentId} is on screen; list_versions lists them all).`);
  }
  if (offScreen() && (tool === "play_range" || tool === "export_project")) {
    return fail("Not done. That version is not on screen. Bring it to the front with switch_version first.");
  }
  if (COLOR_AUDIO_TOOLS.has(tool)) return handleColorAudioTool(tool, input, colorAudioHost);
  if (TRIAL_TOOLS.has(tool)) return handleTrialTool(tool, input);
  if (PICTURE_TOOLS.has(tool)) return handlePictureTool(tool, input);
  if (PLAN_TOOLS.has(tool)) return handlePlanTool(tool, input);
  // Lazy: views reach the project store and the sandbox, which reach back here.
  if (VIEW_TOOLS.has(tool)) return (await import("./view-tools")).handleViewTool(tool, input);
  if (PREVIEW_TOOLS.has(tool)) return (await import("./preview-tools")).handlePreviewTool(tool, input);
  if (INSPIRATION_TOOLS.has(tool)) return handleInspirationTool(tool, input);
  // Lazy: plan-refs reaches the bridge client through the study tools.
  if (tool === "read_reference") return (await import("../services/plan-refs/plan-refs")).readReference(input);
  if (PLAN_MATCH_TOOLS.has(tool)) return videoNote(tool, await handlePlanMatchTool(tool, input));
  if (CUT_PLAN_TOOLS.has(tool)) return handleCutTool(tool, input);
  if (CHECK_TOOLS.has(tool)) return handleCheckTool(tool);
  // Lazy: the review reaches the bridge client and the panel, which reach back here.
  if (REVIEW_TOOLS.has(tool)) return (await import("./review-tools")).handleReviewTool(tool, input);
  // Lazy: the buddy reaches the bridge client and the panel, which reach back here.
  if (BUDDY_TOOLS.has(tool)) return (await import("./buddy-tools")).handleBuddyTool(tool, input);
  // Lazy: made clips reach the panel and the plan, which reach back here.
  if (MADE_TOOLS.has(tool)) return (await import("./made-tools")).handleMadeTool(tool, input);
  // Lazy: the look of a cut reaches the bridge client and the plan, which reach back here.
  if (LOOK_TOOLS.has(tool)) return (await import("./look-tools")).handleLookTool(tool, input);
  if (CANVAS_TOOLS.has(tool)) {
    if (offScreen()) return fail("Not done. That version is not on screen. Bring it to the front with switch_version first.");
    return handleCanvasTool(tool, input);
  }
  if (INTERCHANGE_TOOLS.has(tool)) {
    if (!store.hasOpenProject) return fail("Not done. Open a project in Cobble first.");
    return handleInterchangeTool(tool, input);
  }
  if (tool === "read_style") return readStyle();
  if (tool === "read_profile") return { text: profileText(useProfileStore.getState()) };
  if (tool === "update_style") return updateStyle(input);
  if (tool === "list_overlay_examples") {
    return {
      text: overlayTemplateNames.map((name) => `${name}: ${overlayTemplates[name].description} Defaults ${JSON.stringify(overlayTemplates[name].params)}.`).join("\n")
        + "\nPlace one with place_overlay_template. To write your own, copy a template's code from read_overlay_code and change it.",
    };
  }
  if (tool === "place_overlay_template" || tool === "create_code_overlay") return placeOverlay(tool, input);
  if (tool === "edit_code_overlay") return editOverlay(input);
  if (tool === "remove_code_overlay") {
    const id = str(input.id);
    const overlays = projectNow().codeOverlays ?? [];
    if (!overlays.some((item) => item.id === id)) return fail("Not done. No overlay with that id. Call list_code_overlays.");
    const error = await runGrouped("Remove motion overlay", [action("codeOverlay/setAll", { overlays: overlays.filter((item) => item.id !== id) })]);
    if (error) return fail(`Not done. ${error}`);
    rememberVersion();
    return { text: `Done. Removed ${id}.` };
  }
  if (tool === "list_code_overlays") {
    const now = projectNow();
    const errors = overlayErrors(now);
    const overlays = now.codeOverlays ?? [];
    if (!overlays.length) return { text: "There are no motion overlays." };
    return {
      text: overlays.map((item) => `${item.id} ${item.template ?? "custom code"} at ${secs(item.start)} for ${secs(item.duration)} params ${JSON.stringify(item.params ?? {})}${errors.has(item.id) ? ` FAILED: ${errors.get(item.id)}` : ""}`).join("\n"),
    };
  }
  if (tool === "read_overlay_error") {
    const id = str(input.id);
    const overlay = (projectNow().codeOverlays ?? []).find((item) => item.id === id);
    if (!overlay) return fail("Not done. No overlay with that id. Call list_code_overlays.");
    const known = overlayErrors(projectNow()).get(overlay.id);
    if (known) return { text: `${overlay.id} failed: ${known}` };
    const probe = await probeOverlay(overlay);
    return { text: probe ? `${overlay.id} failed: ${probe}` : `${overlay.id} has no error. Its start, middle and end frames render.` };
  }
  if (tool === "read_overlay_code") {
    const name = str(input.template);
    const id = str(input.id);
    if (name) {
      const template = overlayTemplates[name];
      return template ? { text: template.code } : fail(`Not done. No template named ${name}. Call list_overlay_examples.`);
    }
    const overlay = (projectNow().codeOverlays ?? []).find((item) => item.id === id);
    return overlay ? { text: overlay.code } : fail("Not done. Pass a template name or an overlay id.");
  }
  if (tool === "render_overlay_frames") {
    const id = str(input.id);
    const times = Array.isArray(input.times) ? input.times.filter((time): time is number => typeof time === "number") : [];
    const overlay = (projectNow().codeOverlays ?? []).find((item) => item.id === id);
    if (!overlay) return fail("Not done. No overlay with that id. Call list_code_overlays.");
    return overlayFrames(overlay, times);
  }
  if (tool === "read_export_frames") {
    const times = Array.isArray(input.times) ? input.times.filter((time): time is number => typeof time === "number") : [];
    if (!times.length) return fail("Not done. Pass times, in seconds of the exported file.");
    const file = exportedFile(str(input.file));
    if (!file) return fail(`Not done. ${exportedNames().length ? `No exported file named that. These exist: ${exportedNames().join(", ")}.` : "Nothing has been exported yet. Call export_versions first."}`);
    const { images, notes } = await framesOfFile(file.blob, times);
    return { text: [`From ${file.name}.`, ...notes].join("\n"), images };
  }
  if (tool === "list_versions") {
    rememberVersion();
    const versions = useVersions.getState();
    return { text: versions.set.versions.map((version) => `${version.id} “${version.name}”${version.id === versions.set.currentId ? " in front" : ""}${version.id === versions.set.mainId ? " main" : ""} opening “${version.edits.opening || "none"}”${version.brief ? `, asked for: ${version.brief}` : ""}`).join("\n") };
  }
  if (tool === "create_version") {
    const name = str(input.name);
    if (!name) return fail("Not done. Name the version.");
    forkOntoNewVersion(name);
    return { text: `Done. Created “${name}” from the version that was in front, and switched to it. The other versions were not changed.` };
  }
  if (tool === "create_variations") {
    const specs: Array<{ name: string; brief: string }> = [];
    for (const item of Array.isArray(input.variations) ? input.variations : []) {
      const brief = isRecord(item) ? str(item.spec)?.trim() : str(item)?.trim();
      if (!brief) return fail("Not done. Each variation needs a one-line spec.");
      specs.push({ brief: brief.slice(0, 160), name: ((isRecord(item) ? str(item.name)?.trim() : undefined) ?? brief).slice(0, 40) });
    }
    if (!specs.length || specs.length > 8) return fail("Not done. Pass one to eight variations.");
    const from = str(input.from);
    if (from && !versions.set.versions.some((version) => version.id === from)) return fail(`Not done. No version ${from}. Call list_versions.`);
    const ids = addVersions(specs, from);
    window.dispatchEvent(new Event("cobble:variations-made"));
    return {
      text: `Done. Created ${ids.length} variations of ${from ?? versions.set.mainId}:\n${ids.map((id, index) => `${id} “${specs[index].name}”: ${specs[index].brief}`).join("\n")}\nThe version on screen did not change. Give each variation to its own helper. Every call for a variation must pass its versionId.`,
    };
  }
  if (tool === "switch_version") {
    const versionId = str(input.versionId);
    if (!versionId) return fail("Not done. Pass a versionId from list_versions.");
    try { switchToVersion(versionId); } catch (error) { return fail(`Not done. ${error instanceof Error ? error.message : "No such version."}`); }
    return { text: `Done. ${versionId} is in front. The timeline on screen is that version.` };
  }
  if (tool === "diff_versions") {
    rememberVersion();
    const versionId = str(input.versionId) ?? versions.set.currentId;
    try { return { text: useVersions.getState().diffAgainstMain(versionId).join(" ") }; } catch { return fail("Not done. That version is not in this project."); }
  }
  if (tool === "export_versions") {
    const ids = Array.isArray(input.versionIds) ? input.versionIds.filter((id): id is string => typeof id === "string") : [versions.set.currentId];
    const unknown = ids.filter((id) => !versions.set.versions.some((version) => version.id === id));
    if (!ids.length || unknown.length) return fail(`Not done. ${unknown.length ? `No version ${unknown.join(", ")}.` : "Name at least one version."} Call list_versions.`);
    let files;
    try {
      files = await exportVersionsAsVideo(ids);
    } catch (error) {
      return fail(`Not done. ${error instanceof Error ? error.message : "The export failed."} No file was saved.`);
    }
    const broken = files.flatMap((file) => file.overlayErrors.map((line) => `${file.name} drew without ${line}`));
    return {
      text: `Done. Saved ${files.map((file) => `${file.name} (${Math.round(file.blob.size / 1024)} KB)`).join(", ")} as downloads. The text file lists what differs. Nothing was posted. Look at the files with read_export_frames.${broken.length ? ` Overlays that failed and were left out: ${broken.join("; ")}.` : ""}`,
    };
  }
  if (tool === "edit_opening") {
    const versionId = theCut().versionId;
    const opening = typeof input.opening === "string" ? input.opening.trim() : "";
    if (!opening) return fail("Not done. Pass the opening line.");
    // Show it: a title over the first seconds of this version. The clips do not move.
    const project = theCut().project;
    const titles = ensureTrack(project.timeline.tracks, "titles", "titles");
    const trackId = titles.trackId;
    const shown = Math.min(3, Math.max(1, project.timeline.duration || 3));
    const actions: Action[] = [];
    if (titles.add) actions.push(action("track/add", titles.add));
    for (const clip of project.textClips ?? []) {
      if (clip.id.startsWith("opening-")) actions.push(action("text/remove", { clipId: clip.id }));
    }
    const id = `opening-${versionId}-${Date.now()}`;
    const clip: TextClip = { id, trackId, startTime: 0, duration: shown, ...openingTitle(opening, project, num(input.y)), keyframes: [] };
    actions.push(action("text/create", { clip }));
    const error = await runGrouped("Opening line", actions);
    if (error) return fail(`Not done. The opening was saved but is not on screen. ${error}`);
    rememberVersion();
    const placed = (theCut().project.textClips ?? []).find((item) => item.id === id);
    if (placed?.text !== clip.text) return fail("Can't tell. The opening was saved, but its title was not found on the timeline.");
    return { text: `Done. The opening of ${versionId} is “${opening}”, shown as a title from 0s to ${secs(shown)}. The clips did not move. Look at a frame: if it covers the face, call this again with another y.` };
  }
  if (!store.hasOpenProject) return fail("Not done. Open a project in Cobble before using the bridge.");
  const project = store.project;

  if (tool === "apply_style") return applyStyle(input);
  if (tool === "mark_first_cut") return markCut();
  if (tool === "read_project") return { text: readProject(projectNow()) };
  if (tool === "read_timeline") return { text: readTimeline(projectNow()) };
  if (tool === "read_media") return { text: readMedia(project) };
  if (tool === "read_transcript") {
    const mediaId = str(input.mediaId);
    const wait = Math.min(600, Math.max(0, num(input.wait) ?? 0));
    if (wait > 0) await waitForTranscripts(projectNow, mediaId, wait * 1000);
    const project = projectNow();
    const status = transcriptionStatus(project, mediaId);
    return { text: input.statusOnly === true ? status : `${status}\n\n${readTranscript(project, mediaId)}` };
  }
  if (tool === "read_takes") return { text: await readSpeechTakes(projectNow()) };
  if (tool === "read_frames") {
    const times = Array.isArray(input.times) ? input.times.filter((time): time is number => typeof time === "number") : [];
    if (!times.length) return fail("Not done. Pass times, in seconds, for the frames to look at.");
    const region = regionFrom(input.region);
    if (typeof region === "string") return fail(`Not done. ${region}`);
    return readFrames(times, region);
  }

  if (tool === "edit_keep" || tool === "edit_cut") {
    const resolved = rangesOf(input, project);
    if ("error" in resolved) return fail(resolved.error);
    if (tool === "edit_cut") {
      return applyPlan(`Cut ${secs(cutDuration(resolved.ranges))}.`, project, resolved.ranges);
    }
    const end = contentEnd(project);
    if (end <= 0) return fail("Not done. The timeline is empty, so there is nothing to keep.");
    const cuts = outside({ start: 0, end }, resolved.ranges);
    if (!cuts.length) return { text: "Done. The timeline already contains only those parts." };
    return applyPlan(`Kept the requested parts and removed ${secs(cutDuration(cuts))}.`, project, cuts);
  }

  if (tool === "edit_trim") {
    const clipId = str(input.clipId);
    const inPoint = num(input.inPoint);
    const outPoint = num(input.outPoint);
    if (!clipId || (inPoint === undefined && outPoint === undefined)) {
      return fail("Not done. Pass a clipId and an inPoint, an outPoint, or both.");
    }
    const before = viewFrom(project);
    return editChecked("Trim clip", [action("clip/trim", { clipId, ...(inPoint !== undefined ? { inPoint } : {}), ...(outPoint !== undefined ? { outPoint } : {}) })], [
      { kind: "trim", clipId, inPoint, outPoint },
    ], before);
  }

  if (tool === "edit_split") {
    const clipId = str(input.clipId);
    const time = num(input.time);
    if (!clipId || time === undefined) return fail("Not done. Pass a clipId and a time in seconds.");
    const before = viewFrom(project);
    return editChecked("Split clip", [action("clip/split", { clipId, time })], [{ kind: "split", clipId, time }], before);
  }

  if (tool === "edit_reorder") {
    const clipId = str(input.clipId);
    const startTime = num(input.startTime);
    const trackId = str(input.trackId);
    if (!clipId || startTime === undefined) return fail("Not done. Pass a clipId and a startTime in seconds.");
    const before = viewFrom(project);
    return editChecked(
      "Move clip",
      [action("clip/move", { clipId, startTime, ...(trackId ? { trackId } : {}) })],
      [{ kind: "moved", clipId, startTime, trackId }],
      before,
      false,
    );
  }

  if (tool === "edit_delete") {
    const clipIds = Array.isArray(input.clipIds) ? input.clipIds.filter((id): id is string => typeof id === "string") : [];
    if (!clipIds.length) return fail("Not done. Pass clipIds to delete.");
    const ripple = input.ripple === true;
    const before = viewFrom(project);
    const actions: Action[] = [];
    const media = clipIds.filter((id) => project.timeline.tracks.some((track) => track.clips.some((clip) => clip.id === id)));
    const texts = clipIds.filter((id) => (project.textClips ?? []).some((clip) => clip.id === id));
    const shapes = clipIds.filter((id) => (project.shapeClips ?? []).some((clip) => clip.id === id));
    const known = new Set([...media, ...texts, ...shapes]);
    const missing = clipIds.filter((id) => !known.has(id));
    if (missing.length) return fail(`Not done. These ids are not clips on the timeline: ${missing.join(", ")}.`);
    if (ripple) {
      const ordered = [...media].sort((a, b) => {
        const start = (id: string) => project.timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)?.startTime ?? 0;
        return start(b) - start(a);
      });
      for (const clipId of ordered) actions.push(action("clip/rippleDelete", { clipId }));
    } else if (media.length) {
      actions.push(action("clip/removeBatch", { clipIds: media }));
    }
    for (const clipId of texts) actions.push(action("text/remove", { clipId }));
    for (const clipId of shapes) actions.push(action("shape/remove", { clipId }));
    if (!actions.length) return fail(`Not done. None of those ids are clips on the timeline: ${clipIds.join(", ")}.`);
    return editChecked("Delete clips", actions, [{ kind: "deleted", clipIds }], before);
  }

  if (tool === "edit_add_clip") {
    const mediaId = str(input.mediaId);
    const trackId = str(input.trackId);
    const startTime = num(input.startTime);
    const duration = num(input.duration);
    if (!mediaId || !trackId || startTime === undefined) {
      return fail("Not done. Pass mediaId, trackId, and startTime. The media must already be in the library.");
    }
    // A new project has only "Main": a named editing track ("B-roll", "Music"…) is made in the same undo step.
    const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
    if (media && isReferenceOnly(project, media)) {
      return fail(`Not done. ${media.name} is marked reference only (it is in the Reference folder), so it does not go on the timeline. To use it, call rename_media with referenceOnly false first.`);
    }
    const target = trackForClip(project.timeline.tracks, trackId, media?.type === "audio" || media?.type === "video" || media?.type === "image" ? media.type : undefined, media ? hasSound(media) : false);
    if ("error" in target) return fail(`Not done. ${target.error}`);
    const range = sourceRange(media?.metadata.duration, num(input.sourceIn), num(input.sourceOut));
    if (range && "error" in range) return fail(`Not done. ${range.error}`);
    if (range && duration !== undefined) return fail("Not done. Pass either sourceIn/sourceOut or duration, not both.");
    // A video file's sound alone, on an audio track: the clip plays the file's audio and shows no picture.
    const before = viewFrom(project);
    const clipId = crypto.randomUUID();
    const result = await editChecked(
      "Add clip",
      [
        ...(target.add ? [action("track/add", target.add)] : []),
        action("clip/add", { trackId: target.trackId, mediaId, startTime, clipId, ...(duration !== undefined ? { duration } : {}) }),
        ...(range ? [action("clip/trim", { clipId, inPoint: range.inPoint, outPoint: range.outPoint })] : []),
      ],
      [{ kind: "added-clip", mediaId, trackId: target.trackId, startTime }],
      before,
    );
    if (!range || result.isError) return result;
    const placed = projectNow().timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId);
    if (!placed || Math.abs(placed.inPoint - range.inPoint) > 0.02 || Math.abs(placed.duration - (range.outPoint - range.inPoint) / (placed.speed ?? 1)) > 0.05) {
      await theCut().undo();
      return fail(`Not done. The clip did not take the part ${secs(range.inPoint)}–${secs(range.outPoint)} of the file. It was rolled back.`);
    }
    return { text: `${result.text} It plays ${secs(range.inPoint)}–${secs(range.outPoint)} of the file (clip ${clipId}, ${secs(placed.duration)} long, ${secs(placed.startTime)}–${secs(placed.startTime + placed.duration)} on the timeline).` };
  }

  if (tool === "remove_silence") {
    const maxPause = num(input.maxPause) ?? 0.4;
    const edge = num(input.edges) ?? 0.15;
    const words = cutWords(project);
    if (!words.length) return fail("Not done. There are no words on the timeline yet: the clips need transcripts first (read_transcript says which are done; it can wait for them).");
    const pauses = pauseCuts(words, maxPause);
    const ends = edgeCuts(words, contentEnd(project), edge);
    const cuts = mergeTimeRanges([...pauses, ...ends]);
    if (!cuts.length) return { text: `Done. Nothing to cut: no pause is longer than ${maxPause} s and the ends are already tight.` };
    const result = await applyPlan(`Removed silences: ${pauses.length} ${pauses.length === 1 ? "pause" : "pauses"} shortened to ${maxPause} s${ends.length ? `, dead air cut at ${ends.length === 2 ? "both ends" : "one end"}` : ""}, ${secs(cutDuration(cuts))} in all.`, project, cuts);
    return result;
  }

  if (tool === "insert_clips") {
    const mediaId = str(input.mediaId);
    const at = num(input.at);
    const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
    if (!mediaId || !media || at === undefined) return fail("Not done. Pass mediaId (from read_media) and at (timeline seconds).");
    if (isReferenceOnly(project, media)) return fail(`Not done. ${media.name} is marked reference only, so it does not go on the timeline.`);
    const target = trackForClip(project.timeline.tracks, str(input.trackId) ?? "Main", media.type === "audio" || media.type === "video" || media.type === "image" ? media.type : undefined, hasSound(media));
    if ("error" in target) return fail(`Not done. ${target.error}`);
    const range = sourceRange(media.metadata.duration, num(input.sourceIn), num(input.sourceOut)) ?? (media.metadata.duration ? { inPoint: 0, outPoint: media.metadata.duration } : { error: "This file's length is not known yet; pass sourceOut." });
    if ("error" in range) return fail(`Not done. ${range.error}`);
    const length = range.outPoint - range.inPoint;
    const clipId = crypto.randomUUID();
    const before = projectNow();
    const later = before.timeline.tracks.flatMap((track) => track.clips).filter((clip) => clip.startTime >= at - 0.01 || clip.startTime + clip.duration > at + 0.01);
    const steps = (list: Array<{ type: string; params: Record<string, unknown> }>) => list.map((step) => action(step.type, step.params));
    const error = await runGrouped("Insert clip", steps(splitsAt(before, at)), () => [
      ...steps(rippleMoves(projectNow(), at, length)),
      ...(target.add ? [action("track/add", target.add)] : []),
      action("clip/add", { trackId: target.trackId, mediaId, startTime: at, clipId }),
      action("clip/trim", { clipId, inPoint: range.inPoint, outPoint: range.outPoint }),
    ], captionsFollow(before));
    const after = projectNow();
    const placed = after.timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId);
    const lastBefore = Math.max(0, ...before.timeline.tracks.flatMap((track) => track.clips).map((clip) => clip.startTime + clip.duration));
    const lastAfter = Math.max(0, ...after.timeline.tracks.flatMap((track) => track.clips).map((clip) => clip.startTime + clip.duration));
    const pushed = later.length ? Math.abs(lastAfter - (lastBefore + length)) < 0.05 : true;
    if (error || !placed || Math.abs(placed.startTime - at) > 0.02 || Math.abs(placed.duration - length) > 0.05 || !pushed) {
      if (!error) await theCut().undo();
      return fail(`Not done. ${error ?? "The clip or the clips after it did not end up where they should."} It was rolled back.`);
    }
    rememberVersion();
    return { text: `Done. Inserted ${media.name} (${secs(range.inPoint)}–${secs(range.outPoint)} of the file) as clip ${clipId} at ${secs(at)}–${secs(at + length)}; ${later.length} ${later.length === 1 ? "clip" : "clips"} after it moved ${secs(length)} later. The cut now ends at ${secs(lastAfter)}.` };
  }

  if (tool === "swap_clip_media") {
    const clipId = str(input.clipId);
    const mediaId = str(input.mediaId);
    const track = project.timeline.tracks.find((item) => item.clips.some((clip) => clip.id === clipId));
    const clip = track?.clips.find((item) => item.id === clipId);
    const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
    if (!track || !clip) return fail("Not done. Pass clipId, a clip from read_timeline.");
    if (!mediaId || !media) return fail("Not done. Pass mediaId, a file from read_media.");
    if (isReferenceOnly(project, media)) return fail(`Not done. ${media.name} is marked reference only, so it does not go on the timeline.`);
    const speed = clip.speed ?? 1;
    const sourceIn = num(input.sourceIn) ?? 0;
    const needs = clip.duration * speed;
    const length = media.metadata.duration ?? 0;
    if (media.type !== "image" && length && sourceIn + needs > length + 0.05) {
      return fail(`Not done. The clip needs ${secs(needs)} of footage from ${secs(sourceIn)}, and ${media.name} is ${secs(length)} long. Pick an earlier sourceIn or a longer file.`);
    }
    const newId = crypto.randomUUID();
    const steps: Action[] = [
      action("clip/remove", { clipId: clip.id }),
      action("clip/add", { trackId: track.id, mediaId, startTime: clip.startTime, clipId: newId, ...(media.type === "image" ? { duration: clip.duration } : {}) }),
      ...(media.type === "image" ? [] : [action("clip/trim", { clipId: newId, inPoint: sourceIn, outPoint: sourceIn + needs })]),
      ...(speed !== 1 ? [action("clip/setSpeed", { clipId: newId, speed })] : []),
      ...(clip.volume !== undefined && clip.volume !== 1 ? [action("audio/setVolume", { clipId: newId, volume: clip.volume })] : []),
    ];
    const error = await runGrouped("Swap footage", steps);
    const placed = projectNow().timeline.tracks.flatMap((item) => item.clips).find((item) => item.id === newId);
    if (error || !placed || Math.abs(placed.startTime - clip.startTime) > 0.02 || Math.abs(placed.duration - clip.duration) > 0.05) {
      if (!error) await theCut().undo();
      return fail(`Not done. ${error ?? "The new clip did not take the old one's place and length."} It was rolled back.`);
    }
    rememberVersion();
    return { text: `Done. Clip ${clip.id} is now clip ${newId}: ${media.name} from ${secs(sourceIn)}, at ${secs(placed.startTime)}–${secs(placed.startTime + placed.duration)} on the same track, same length${speed !== 1 ? ` and speed ${speed}` : ""}.` };
  }

  if (tool === "edit_transition") {
    const clipAId = str(input.clipAId);
    const track = project.timeline.tracks.find((item) => item.clips.some((clip) => clip.id === clipAId));
    const clipA = track?.clips.find((clip) => clip.id === clipAId);
    if (!track || !clipA) return fail("Not done. Pass clipAId, a clip from read_timeline.");
    const existing = (track.transitions ?? []).filter((item) => item.clipAId === clipA.id);
    if (input.remove === true) {
      if (!existing.length) return { text: `Nothing to remove: there is no transition after clip ${clipA.id}.` };
      const error = await runGrouped("Remove transition", existing.map((item) => action("transition/remove", { transitionId: item.id })));
      const left = (projectNow().timeline.tracks.find((item) => item.id === track.id)?.transitions ?? []).filter((item) => item.clipAId === clipA.id);
      if (error || left.length) return fail(`Not done. ${error ?? "The transition is still there."}`);
      rememberVersion();
      return { text: `Done. Removed the transition after clip ${clipA.id}; it is a hard cut now.` };
    }
    const end = clipA.startTime + clipA.duration;
    const clipB = str(input.clipBId)
      ? track.clips.find((clip) => clip.id === input.clipBId)
      : [...track.clips].filter((clip) => clip.id !== clipA.id && clip.startTime >= end - 0.05).sort((a, b) => a.startTime - b.startTime)[0];
    if (!clipB) return fail(`Not done. No clip follows ${clipA.id} on its track, so there is no join to put a transition on.`);
    if (Math.abs(clipB.startTime - end) > 0.05) return fail(`Not done. Clip ${clipB.id} starts at ${secs(clipB.startTime)}, not where ${clipA.id} ends (${secs(end)}): a transition needs the two to touch. Close the gap first.`);
    const type = str(input.type) ?? "crossfade";
    const duration = Math.min(num(input.duration) ?? 0.5, clipA.duration, clipB.duration);
    const error = await runGrouped("Add transition", [
      ...existing.map((item) => action("transition/remove", { transitionId: item.id })),
      action("transition/add", { clipAId: clipA.id, clipBId: clipB.id, transitionType: type, duration }),
    ]);
    const made = (projectNow().timeline.tracks.find((item) => item.id === track.id)?.transitions ?? []).find((item) => item.clipAId === clipA.id && item.clipBId === clipB.id);
    if (error || !made || made.type !== type) {
      if (!error) await theCut().undo();
      return fail(`Not done. ${error ?? "The transition was not made."}`);
    }
    rememberVersion();
    return { text: `Done. A ${type} of ${secs(made.duration)} at ${secs(end)}, between clips ${clipA.id} and ${clipB.id} (transition ${made.id}).` };
  }

  if (tool === "edit_markers") {
    const verb = str(input.action);
    const markers = () => projectNow().timeline.markers ?? [];
    const listed = () => markers().map((item) => `- ${item.id} at ${secs(item.time)}${item.duration ? `–${secs(item.time + item.duration)}` : ""}: ${item.label || "(no label)"}`).join("\n") || "(none)";
    if (verb === "list") return { text: `Markers:\n${listed()}` };
    if (verb === "add") {
      const time = num(input.time);
      if (time === undefined) return fail("Not done. Pass time, in timeline seconds.");
      const label = typeof input.label === "string" ? input.label : "";
      const before = new Set(markers().map((item) => item.id));
      const error = await runGrouped("Add marker", [action("marker/add", { time, label, color: str(input.color) ?? "#e3a33b", ...(num(input.duration) ? { duration: num(input.duration) } : {}) })]);
      const made = markers().find((item) => !before.has(item.id));
      if (error || !made || Math.abs(made.time - time) > 0.01) return fail(`Not done. ${error ?? "The marker was not added."}`);
      rememberVersion();
      return { text: `Done. Marker ${made.id} at ${secs(made.time)}: ${made.label || "(no label)"}.\nMarkers:\n${listed()}` };
    }
    if (verb === "remove") {
      const markerId = str(input.markerId);
      if (!markerId || !markers().some((item) => item.id === markerId)) return fail(`Not done. Pass markerId, one of:\n${listed()}`);
      const error = await runGrouped("Remove marker", [action("marker/remove", { markerId })]);
      if (error || markers().some((item) => item.id === markerId)) return fail(`Not done. ${error ?? "The marker is still there."}`);
      rememberVersion();
      return { text: `Done. Removed marker ${markerId}.\nMarkers:\n${listed()}` };
    }
    return fail("Not done. action must be add, remove or list.");
  }

  if (tool === "edit_ducking") {
    const clipId = str(input.clipId);
    const clip = project.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId);
    if (!clip) return fail("Not done. Pass clipId, the music clip from read_timeline.");
    const amountDb = num(input.amountDb) ?? 12;
    const config = input.off === true ? null : { enabled: true, amountDb, attackMs: 250, releaseMs: 400, holdMs: 600 };
    const error = await runGrouped(config ? "Duck under speech" : "Stop ducking", [action("audio/setLiveDucking", { clipId: clip.id, config })]);
    const now = projectNow().timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clip.id);
    const live = now?.metadata?.liveDucking;
    const ok = config ? live?.enabled === true && Math.abs(live.amountDb - amountDb) < 0.01 : !live?.enabled;
    if (error || !ok) {
      if (!error) await theCut().undo();
      return fail(`Not done. ${error ?? "The clip did not take the ducking."}`);
    }
    rememberVersion();
    return { text: config ? `Done. Clip ${clip.id} dips ${amountDb} dB while someone speaks (down over 0.25 s, back up over 0.4 s, held through pauses under 0.6 s). It follows later edits.` : `Done. Clip ${clip.id} no longer ducks.` };
  }

  if (tool === "search_media") {
    const query = typeof input.query === "string" ? input.query.trim() : "";
    if (!query) return fail("Not done. Pass the words to look for.");
    const entries = getSourceTranscriptStore().getState().entries;
    const items = project.mediaLibrary.items;
    const files = items.flatMap((item) => {
      const words = entries[item.id]?.transcript?.words ?? [];
      return words.length ? [{ mediaId: item.id, name: item.name, words: words.map((word) => ({ text: word.text, start: word.start, end: word.end })) }] : [];
    });
    const matches = searchWords(files, query, num(input.limit) ?? 20);
    const named = items.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()));
    const waiting = items.filter((item) => hasSound(item) && ["transcribing", "queued", "none"].includes(entries[item.id]?.status ?? "none"));
    const lines = [
      matches.length ? `Said ${matches.length} ${matches.length === 1 ? "time" : "times"}:` : `“${query}” is not said in any transcribed file.`,
      ...matches.map((match) => `- ${match.mediaId} ${match.name}, ${secs(match.start)}–${secs(match.end)}: “${match.context}”`),
      ...(named.length ? [`File names with “${query}”: ${named.map((item) => `${item.id} ${item.name}`).join(", ")}.`] : []),
      ...(waiting.length ? [`Not searched yet (not transcribed): ${waiting.map((item) => item.name).join(", ")}.`] : []),
    ];
    return { text: lines.join("\n") };
  }

  if (tool === "import_media") {
    const paths = Array.isArray(input.paths) ? input.paths.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
    if (!paths.length) return fail("Not done. Pass paths: the full paths of the files to bring in.");
    if (offScreen()) return fail("Not done. Files are imported into the project in front; call import_media without a versionId.");
    const { companionBase, getBridgeSnapshot } = await import("./client");
    const base = await companionBase();
    const token = getBridgeSnapshot().token;
    const lines: string[] = [];
    let added = 0;
    for (const path of paths) {
      const name = path.split("/").pop() ?? path;
      try {
        const response = await fetch(`${base}/file?path=${encodeURIComponent(path)}`, { cache: "no-store", headers: token ? { authorization: `Bearer ${token}` } : {} });
        if (!response.ok) {
          const reason = ((await response.json().catch(() => ({}))) as { error?: string }).error ?? `The companion answered ${response.status}.`;
          lines.push(`${path}: not imported. ${reason}`);
          continue;
        }
        const size = Number(response.headers.get("content-length") ?? 0);
        const already = useProjectStore.getState().project.mediaLibrary.items.find((item) => item.name === name && (!size || !item.sourceFile?.size || item.sourceFile.size === size));
        if (already) {
          await response.body?.cancel();
          lines.push(`${path}: already in the library as ${already.id}.`);
          continue;
        }
        const file = await diskBacked(response, name);
        const ids = new Set(useProjectStore.getState().project.mediaLibrary.items.map((item) => item.id));
        const result = await useProjectStore.getState().importMedia(file);
        const item = useProjectStore.getState().project.mediaLibrary.items.find((entry) => !ids.has(entry.id));
        if (!result.success || !item) {
          lines.push(`${path}: not imported. ${result.error?.message ?? "The editor could not read it."}`);
          continue;
        }
        added += 1;
        const meta = item.metadata;
        const sound = item.type === "image" ? "" : hasSound(item) ? ", with sound" : ", no sound track";
        lines.push(`${path}: ${item.id} (${item.type}${meta.duration ? `, ${secs(meta.duration)}` : ""}${meta.width ? `, ${meta.width}×${meta.height}` : ""}${sound}).`);
      } catch (error) {
        lines.push(`${path}: not imported. ${error instanceof Error ? error.message : "The file could not be fetched."}`);
      }
    }
    if (added) rememberVersion();
    const head = added ? `Done. Imported ${added} of ${paths.length}.` : `Not done. Nothing was imported.`;
    return { text: [head, ...lines].join("\n"), isError: added === 0 && !lines.some((line) => line.includes("already in the library")) };
  }

  if (tool === "rename_media") {
    const mediaId = str(input.mediaId);
    const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
    if (!mediaId || !media) return fail("Not done. Pass mediaId, a file from read_media.");
    const name = typeof input.name === "string" ? input.name.trim() : undefined;
    const referenceOnly = typeof input.referenceOnly === "boolean" ? input.referenceOnly : undefined;
    if (!name && referenceOnly === undefined) return fail("Not done. Pass name, referenceOnly, or both.");
    const actions: Action[] = [];
    if (name && name !== media.name) actions.push(action("media/rename", { mediaId, name }));
    const plan = referenceOnly === undefined ? null : referencePlan(project, mediaId, referenceOnly, () => crypto.randomUUID());
    if (plan) actions.push(action("media/organize", plan));
    if (!actions.length) return { text: `Nothing to change: ${media.name} already ${referenceOnly ? "is reference only" : referenceOnly === false ? "is usable" : "has that name"}.` };
    const error = await runGrouped("Rename media", actions);
    if (error) return fail(`Not done. ${error}`);
    const now = projectNow().mediaLibrary.items.find((item) => item.id === mediaId);
    const wrong = !now || (name && now.name !== name) || (referenceOnly !== undefined && isReferenceOnly(projectNow(), now) !== referenceOnly);
    if (wrong) {
      await theCut().undo();
      return fail("Not done. The library did not take the change. It was rolled back.");
    }
    rememberVersion();
    const parts = [
      ...(name && name !== media.name ? [`renamed "${media.name}" to "${now.name}"`] : []),
      ...(plan ? [referenceOnly ? "marked reference only (in the Reference folder; it will not go on the timeline)" : "usable on the timeline again"] : []),
    ];
    return { text: `Done. ${mediaId}: ${parts.join("; ")}. The file on disk is unchanged.` };
  }

  if (tool === "create_project") {
    if (offScreen()) return fail("Not done. A new project is made in front; call create_project without a versionId.");
    const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : "New project";
    const out = settingsPatch({ width: 1080, height: 1920, frameRate: 30 }, { width: num(input.width), height: num(input.height), fps: num(input.fps) });
    if ("error" in out) return fail(`Not done. ${out.error}`);
    const chosen = num(input.width) !== undefined || num(input.height) !== undefined;
    const settings = { width: 1080, height: 1920, frameRate: 30, ...out.patch, ...(chosen ? { canvasChosen: true } : {}) };
    const previous = useProjectStore.getState().project;
    const { withAgentToolCall } = await import("../components/onboarding/shell/project-intent");
    await withAgentToolCall(async () => useProjectStore.getState().createNewProject(name, settings));
    const now = useProjectStore.getState().project;
    if (now.id === previous.id || now.settings.width !== settings.width || now.settings.height !== settings.height || Math.abs(now.settings.frameRate - settings.frameRate) > 1e-6) {
      return fail("Not done. The new project did not open with those settings.");
    }
    return { text: `Done. Made and opened project “${now.name}” (${now.id}): ${now.settings.width} × ${now.settings.height} at ${now.settings.frameRate} fps, empty. The project that was open (“${previous.name}”) is kept in Your projects. Bring files in with import_media.` };
  }

  if (tool === "set_project") {
    const settings = project.settings;
    const out = settingsPatch(settings, { width: num(input.width), height: num(input.height), fps: num(input.fps) });
    if ("error" in out) return fail(`Not done. ${out.error}`);
    const name = typeof input.name === "string" ? input.name.trim() : undefined;
    const actions: Action[] = [];
    const sized = out.patch.width !== undefined || out.patch.height !== undefined;
    if (Object.keys(out.patch).length) actions.push(action("project/updateSettings", { ...out.patch, ...(sized ? { canvasChosen: true } : {}) }));
    if (name && name !== project.name) actions.push(action("project/rename", { name }));
    const was = `${settings.width} × ${settings.height} at ${settings.frameRate} fps, named "${project.name}"`;
    if (!actions.length) return { text: `Nothing to change: the project is already ${was}.` };
    const error = await runGrouped("Project settings", actions);
    if (error) return fail(`Not done. ${error}`);
    const after = projectNow();
    const s2 = after.settings;
    const wrong = (out.patch.width !== undefined && s2.width !== out.patch.width) || (out.patch.height !== undefined && s2.height !== out.patch.height) || (out.patch.frameRate !== undefined && Math.abs(s2.frameRate - out.patch.frameRate) > 1e-6) || (name && after.name !== name);
    if (wrong) {
      await theCut().undo();
      return fail("Not done. The project did not take the new settings. It was rolled back.");
    }
    rememberVersion();
    return { text: `Done. The project is now ${s2.width} × ${s2.height} at ${s2.frameRate} fps, named "${after.name}"; it was ${was}.` };
  }

  if (tool === "edit_detach_audio") {
    const clipId = str(input.clipId);
    if (!clipId) return fail("Not done. Pass clipId, a video clip from read_timeline.");
    const plan = detachAudioActions(project, clipId, str(input.trackId));
    if ("error" in plan) return fail(`Not done. ${plan.error}`);
    const before = viewFrom(project);
    const clip = project.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId)!;
    return editChecked("Detach audio", plan.actions, [{ kind: "added-clip", mediaId: clip.mediaId, trackId: plan.trackId, startTime: clip.startTime }], before);
  }

  if (tool === "edit_add_overlay") {
    const kind = input.kind === "shape" ? "shape" : input.kind === "text" ? "text" : undefined;
    const trackId = str(input.trackId);
    const startTime = num(input.startTime);
    const duration = num(input.duration) ?? 5;
    const text = typeof input.text === "string" ? input.text : "";
    if (!kind || !trackId || startTime === undefined) return fail("Not done. Pass kind (text or shape), trackId, and startTime.");
    if (kind === "text" && !text.trim()) return fail("Not done. Pass the words to put on screen.");
    const shapeType = str(input.shapeType) ?? "rectangle";
    if (kind === "shape" && !SHAPES.has(shapeType)) return fail(`Not done. shapeType must be one of ${[...SHAPES].join(", ")}.`);
    const before = viewFrom(project);
    const actions: Action[] = [];
    if (!project.timeline.tracks.some((track) => track.id === trackId)) {
      actions.push(action("track/add", { trackId, trackType: kind === "text" ? "text" : "graphics", name: kind === "text" ? "Text" : "Graphics", position: 0 }));
    }
    if (kind === "text") {
      const clip: TextClip = {
        id: crypto.randomUUID(),
        trackId,
        startTime,
        duration,
        text,
        style: DEFAULT_TEXT_STYLE,
        transform: DEFAULT_TEXT_TRANSFORM,
        keyframes: [],
      };
      actions.push(action("text/create", { clip }));
      return editChecked("Add text", actions, [{ kind: "added-text", text, startTime }], before);
    }
    const clip: ShapeClip = {
      id: crypto.randomUUID(),
      type: "shape",
      shapeType: shapeType as ShapeType,
      trackId,
      startTime,
      duration,
      style: DEFAULT_SHAPE_STYLE,
      transform: DEFAULT_GRAPHIC_TRANSFORM,
      keyframes: [],
    };
    actions.push(action("shape/create", { clip }));
    return editChecked("Add shape", actions, [{ kind: "added-shape", startTime, shapeType }], before);
  }

  if (tool === "edit_captions") {
    const styleName = str(input.style);
    const wordsPerCaption = num(input.wordsPerCaption);
    const size = num(input.size);
    const position = str(input.position);
    if (size !== undefined && (size < 12 || size > 200)) return fail("Not done. The caption size must be from 12 to 200.");
    if (position !== undefined && position !== "top" && position !== "center" && position !== "bottom") return fail("Not done. The caption position is top, center or bottom.");
    const extras = captionExtrasFrom(input);
    if (typeof extras === "string") return fail(`Not done. ${extras}`);
    if (!styleName && wordsPerCaption === undefined && size === undefined && position === undefined && !hasCaptionExtras(extras)) {
      return fail("Not done. Pass a style, a size, a position, a wordsPerCaption, a font, bold, color, shadow, y or hideUnderText, or any of them together.");
    }
    const before = viewFrom(project);
    const expectations: Expectation[] = [];
    const actions: Action[] = [];
    let cues = project.timeline.subtitles ?? [];
    const created = cues.length === 0;
    if (created) {
      const placed = placedTranscriptWords(project);
      if (!placed.length) return fail("Not done. There are no caption words on the timeline and no transcript words inside the clips.");
      const perCaption = wordsPerCaption ?? 3;
      cues = cuesFromPlacedWords(placed, perCaption).map((cue) => ({ id: crypto.randomUUID(), ...cue }));
      expectations.push({ kind: "words-per-caption", maxWords: perCaption });
    } else if (wordsPerCaption !== undefined) {
      if (!Number.isInteger(wordsPerCaption) || wordsPerCaption < 1) {
        return fail("Not done. wordsPerCaption must be a whole number of at least 1.");
      }
      cues = chunkCues(cues, wordsPerCaption);
      expectations.push({ kind: "words-per-caption", maxWords: wordsPerCaption });
    }
    if (styleName) {
      const preset = styleName === "pop-words" ? SUBTITLE_STYLE_PRESETS.modern : SUBTITLE_STYLE_PRESETS[styleName];
      if (!preset) return fail(`Not done. Unknown caption style “${styleName}”.`);
      if (created || wordsPerCaption !== undefined) {
        cues = cues.map((cue) => ({
          ...cue,
          style: preset,
          ...(styleName === "pop-words" ? { animationStyle: "word-highlight" as const } : {}),
        }));
      } else {
        actions.push(action("subtitle/setStyle", { style: preset }));
        if (styleName === "pop-words") {
          cues = cues.map((cue) => ({ ...cue, animationStyle: "word-highlight" as const }));
        }
      }
      expectations.push({
        kind: "caption-style",
        fontFamily: preset.fontFamily,
        fontSize: preset.fontSize,
        color: preset.color,
        position: preset.position,
        ...(styleName === "pop-words" ? { animationStyle: "word-highlight" } : {}),
      });
    }
    if (size !== undefined) {
      const preset = styleName ? (styleName === "pop-words" ? SUBTITLE_STYLE_PRESETS.modern : SUBTITLE_STYLE_PRESETS[styleName]) : undefined;
      cues = cues.map((cue) => ({ ...cue, style: { ...(preset ?? cue.style ?? SUBTITLE_STYLE_PRESETS.default), fontSize: size } }));
      const style = cues[0]?.style;
      const last = expectations.findIndex((item) => item.kind === "caption-style");
      if (last >= 0) expectations[last] = { ...(expectations[last] as Extract<Expectation, { kind: "caption-style" }>), fontSize: size };
      else if (style) expectations.push({ kind: "caption-style", fontFamily: style.fontFamily, fontSize: size, color: style.color, position: style.position });
      for (let index = actions.length - 1; index >= 0; index -= 1) if (actions[index].type === "subtitle/setStyle") actions.splice(index, 1);
    }
    if (position) {
      // A height set before would win over the new position, so it goes, unless this call sets one.
      cues = cues.map(({ cueSettings, ...cue }) => {
        const { line: _line, snapToLines: _snap, lineAlign: _align, ...kept } = cueSettings ?? {};
        return { ...cue, style: { ...(cue.style ?? SUBTITLE_STYLE_PRESETS.default), position }, ...(Object.keys(kept).length ? { cueSettings: kept } : {}) };
      });
      for (let index = actions.length - 1; index >= 0; index -= 1) if (actions[index].type === "subtitle/setStyle") actions.splice(index, 1);
      const style = cues[0]?.style;
      const last = expectations.findIndex((item) => item.kind === "caption-style");
      if (style) {
        const expected = { kind: "caption-style" as const, fontFamily: style.fontFamily, fontSize: style.fontSize, color: style.color, position, ...(styleName === "pop-words" ? { animationStyle: "word-highlight" } : {}) };
        if (last >= 0) expectations[last] = expected; else expectations.push(expected);
      }
    }
    let extraFamily: string | undefined;
    const extraNotes: string[] = [];
    if (hasCaptionExtras(extras)) {
      if (!cues.length) return fail("Not done. There are no captions to change. Make some first with edit_captions and a style.");
      const { cues: looked, notes, family } = await applyCaptionLook(cues, extras, SUBTITLE_STYLE_PRESETS.default);
      extraFamily = family;
      extraNotes.push(...notes);
      cues = looked;
      if (extras.hideUnderText !== undefined) {
        const hidden = hideCaptionsUnderText(cues, textSpans(project), extras.hideUnderText);
        cues = hidden.cues;
        extraNotes.push(extras.hideUnderText ? `${hidden.changed} caption${hidden.changed === 1 ? "" : "s"} hidden under text (a caption is cut at the edges of the text; run this again if the text moves).` : `${hidden.changed} caption${hidden.changed === 1 ? "" : "s"} shown again.`);
      }
      for (let index = actions.length - 1; index >= 0; index -= 1) if (actions[index].type === "subtitle/setStyle") actions.splice(index, 1);
      // The look now carries the extras: expect the cue style as it is.
      const style = cues.find((cue) => cue.style)?.style;
      const last = expectations.findIndex((item) => item.kind === "caption-style");
      if (style) {
        const expected = { kind: "caption-style" as const, fontFamily: style.fontFamily, fontSize: style.fontSize, color: style.color, position: style.position, ...(styleName === "pop-words" ? { animationStyle: "word-highlight" } : {}) };
        if (last >= 0) expectations[last] = expected; else expectations.push(expected);
      }
    }
    // New captions keep off faces, unless this call says where they go.
    if (created && position === undefined && extras.y === undefined) {
      const off = await keepCaptionsOffFaces(project, cues, { keepSize: true });
      cues = off.cues;
      if (off.moved !== undefined) extraNotes.push(captionsMoved(off.moved));
    }
    if (created || wordsPerCaption !== undefined || size !== undefined || position !== undefined || styleName === "pop-words" || hasCaptionExtras(extras)) {
      actions.unshift(action("subtitle/setAll", { subtitles: cues }));
    }
    const done = await editChecked("Edit captions", actions, expectations, before);
    if (done.isError) return done;
    if (!hasCaptionExtras(extras)) return extraNotes.length ? { ...done, text: `${done.text} ${extraNotes.join(" ")}` } : done;
    const missing = captionExtrasMissing(extras, projectNow(), extraFamily);
    if (missing) {
      await theCut().undo();
      return fail(`Not done. ${missing} It was rolled back.`);
    }
    return { ...done, text: `${done.text}${extraNotes.length ? ` ${extraNotes.join(" ")}` : ""}` };
  }

  if (tool === "edit_text") {
    const clipId = str(input.clipId);
    const text = typeof input.text === "string" ? input.text : undefined;
    if (!clipId || text === undefined) return fail("Not done. Pass a clipId and the new text.");
    const before = viewFrom(project);
    return editChecked("Edit text", [action("text/update", { clipId, updates: { text } })], [{ kind: "text", clipId, text }], before);
  }

  if (tool === "edit_volume") {
    const clipId = str(input.clipId);
    const volume = num(input.volume);
    if (!clipId || volume === undefined) return fail("Not done. Pass a clipId and a volume from 0 (silent) to 1 (full).");
    const before = viewFrom(project);
    return editChecked("Set volume", [action("audio/setVolume", { clipId, volume })], [{ kind: "volume", clipId, volume }], before);
  }

  if (tool === "edit_fades") {
    const clipId = str(input.clipId);
    const fadeIn = num(input.fadeIn);
    const fadeOut = num(input.fadeOut);
    if (!clipId || (fadeIn === undefined && fadeOut === undefined)) return fail("Not done. Pass a clipId and a fadeIn, a fadeOut, or both, in seconds.");
    if ((fadeIn !== undefined && (fadeIn < 0 || fadeIn > 30)) || (fadeOut !== undefined && (fadeOut < 0 || fadeOut > 30))) return fail("Not done. A fade is from 0 to 30 seconds.");
    const target = project.timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId);
    if (!target) return fail(`Not done. No clip ${clipId}. Call read_timeline.`);
    const room = target.duration;
    if ((fadeIn ?? target.fade?.fadeIn ?? 0) + (fadeOut ?? target.fade?.fadeOut ?? 0) > room + 1e-6) return fail(`Not done. The two fades together are longer than the clip (${secs(room)}).`);
    const before = viewFrom(project);
    return editChecked("Set fades", [action("audio/setFade", { clipId, ...(fadeIn !== undefined ? { fadeIn } : {}), ...(fadeOut !== undefined ? { fadeOut } : {}) })], [{ kind: "fades", clipId, fadeIn, fadeOut }], before);
  }

  if (tool === "edit_speed") {
    const clipId = str(input.clipId);
    const speed = num(input.speed);
    if (!clipId || speed === undefined) return fail("Not done. Pass a clipId and a speed from 0.1 to 16.");
    const before = viewFrom(project);
    return editChecked("Set speed", [action("clip/setSpeed", { clipId, speed })], [{ kind: "speed", clipId, speed }], before);
  }

  if (tool === "edit_pace") {
    const factor = num(input.factor);
    if (factor === undefined || factor < 0.5 || factor > 2) return fail("Not done. Pass a factor from 0.5 to 2. 1.1 is ten percent faster.");
    if (!project.timeline.tracks.some((track) => track.clips.length)) return fail("Not done. The timeline is empty.");
    return editPace(project, factor);
  }

  if (tool === "undo" || tool === "redo") {
    // Take choices belong to the project, so only the cut on screen undoes them.
    if (tool === "undo" && !offScreen()) {
      const projectId = store.project.id;
      const board = await getTakesStore().getState().load(projectId);
      const newest = board.history[board.history.length - 1];
      if (newest?.by === "agent") {
        const takeUndo = await undoAgentTakeChange();
        const after = getTakesStore().getState().boards[projectId];
        if (!takeUndo.ok || !after || after.history.length !== board.history.length - 1) {
          return fail(`Not done. The agent take change is still the newest take change${takeUndo.ok ? "" : ` (${takeUndo.reason})`}.`);
        }
        return { text: "Done. Undid the last agent take change. A choice made by hand would have been left as it is. The timeline was not changed." };
      }
    }
    const before = viewFrom(projectNow());
    const beforePrint = fullPrint(projectNow());
    const result = tool === "undo" ? await store.undo() : await store.redo();
    if (result.success) rememberVersion();
    const kept = tool === "undo" && !offScreen() && (await getTakesStore().getState().load(store.project.id)).history.at(-1)?.by === "manual"
      ? " The newest take choice was made by hand and was left in place."
      : "";
    if (!result.success) return fail(`Not done. ${result.error?.message ?? (tool === "undo" ? "Nothing to undo." : "Nothing to redo.")}${kept}`);
    const label = tool === "undo" ? `Undid the last timeline step.${kept}` : "Redid the last step.";
    const checked = fromCheck(checkEdit([{ kind: "state-changed", label }], before, readView()));
    // The view is the timeline's shape. A picture, effect, text style or mask change shows only in the project itself.
    if (checked.isError && fullPrint(projectNow()) !== beforePrint) return { text: `Done. ${label}` };
    return checked;
  }

  if (tool === "play_range") {
    const start = num(input.start);
    const end = num(input.end);
    if (start === undefined || end === undefined || end <= start) {
      return fail("Not done. Pass a start and a later end, in seconds.");
    }
    const timeline = useTimelineStore.getState();
    if (timeline.playbackLockedReason) return fail(`Not done. Playback is locked (${timeline.playbackLockedReason}).`);
    timeline.pause();
    timeline.setLoopRange(start, end);
    timeline.setLoopEnabled(true);
    timeline.seekTo(start);
    timeline.play();
    return fromCheck(checkEdit([{ kind: "playing", start, end }], viewFrom(project), readView()));
  }

  if (tool === "export_project") {
    if (hasExportParams(input)) return exportWithSettings(input, colorAudioHost);
    useUIStore.getState().openModal("export");
    return fromCheck(
      checkEdit(
        [{ kind: "modal", id: "export", label: "The export dialog is open. Nothing has been saved yet. Choose the format there and save." }],
        viewFrom(project),
        readView(),
      ),
    );
  }

  return fail(`Not done. There is no tool named ${tool}. Call what_can_you_do.`);
}
