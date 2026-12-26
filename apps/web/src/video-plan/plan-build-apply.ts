/**
 * Making the cut from the plan, in the open project: gather what the builder needs (transcripts, clip kinds, the style),
 * run the pure builder (core `buildCutFromPlan`), and apply its actions, the captions and the plan state in ONE history
 * group, so the whole build (or one line's rebuild) is one undo step. Progress is kept per project in a small store,
 * so the Making the cut screen and the project card on Home both show it, and the build goes on if the screen is left.
 */
import { buildPreferences } from "../services/style-notes";
import { create } from "zustand";
import {
  buildCutFromPlan,
  lineLabels,
  placeholderTimeline,
  stillToFilmLengths,
  readLayoutFromTracks,
  SOUND_TARGET,
  SUBTITLE_STYLE_PRESETS,
  summarizeAutoChanges,
  type Action,
  type AutoChange,
  type BuildCutResult,
  type LayoutId,
  type PlanDecision,
  type PlanWord,
  type Project,
  type ProjectVideoPlan,
  type Subtitle,
} from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { activeStyle } from "../stores/style-store";
import { keepCaptionsOffFaces, placedByHand } from "../services/faces/caption-clear";
import { captionLook } from "../services/style/style-apply";
import { DEFAULT_STYLE, type StyleValues } from "../services/style/style-profile";
import { cuesFromPlacedWords } from "../agent-bridge/caption-cues";
import { madeLengths, placeMade } from "./made-lines";
import { planAction } from "./plan-commands";
import { currentSpeakingRate } from "./speaking-rate-store";
import { dressFor } from "../services/shots/visual-plan";

export type BuildStage = "match" | "pick" | "look" | "layouts" | "captions" | "check";
export const BUILD_STAGES: readonly BuildStage[] = ["match", "pick", "look", "layouts", "captions", "check"];

export interface BuildProgress {
  readonly projectId: string;
  readonly stage: BuildStage | "done" | "failed";
  /** Lines in the plan, and the line being laid out (1-based) in the layouts stage. */
  readonly lineCount: number;
  readonly lineIndex: number;
  readonly startedAt: number;
  readonly finishedAt?: number;
  /** Media still being transcribed, while the build waits for them. */
  readonly waitingFor?: number;
  readonly error?: string;
  readonly summary?: BuildSummary;
}

export interface BuildSummary {
  readonly placed: number;
  readonly missing: string[];
  readonly questions: number;
  readonly autoChanges: string;
  /** Lines whose layout on the timeline is not the plan's, after the build. */
  readonly layoutsOff: string[];
  readonly orderOk: boolean;
  /** The captions sit at this percent of the frame's height: their usual place was on a face. */
  readonly captionsAt?: number;
  readonly seconds: number;
}

interface BuildStore {
  builds: Record<string, BuildProgress>;
  set: (progress: BuildProgress) => void;
  clear: (projectId: string) => void;
}

export const useCutBuild = create<BuildStore>((set) => ({
  builds: {},
  set: (progress) => set((state) => ({ builds: { ...state.builds, [progress.projectId]: progress } })),
  clear: (projectId) => set((state) => {
    const { [projectId]: _gone, ...rest } = state.builds;
    return { builds: rest };
  }),
}));

/** Seconds left, from how long each stage took so far: a rough estimate for the screen. */
export function estimateSeconds(progress: BuildProgress, now: number): number | null {
  if (progress.stage === "done" || progress.stage === "failed") return 0;
  // How long somebody else takes to answer can't be told from the stages before.
  if (progress.waitingFor || progress.stage === "look") return null;
  const elapsed = Math.max(0, (now - progress.startedAt) / 1000);
  const step = BUILD_STAGES.indexOf(progress.stage as BuildStage);
  // Laying out a line is most of the work; the other stages are about one line's worth each.
  const total = progress.lineCount + 5;
  const done = step < 3 ? step : step === 3 ? 3 + Math.max(0, progress.lineIndex - 1) : progress.lineCount + step - 1;
  if (done <= 0) return Math.max(1, Math.round(total * 0.2));
  return Math.max(1, Math.round((elapsed / done) * (total - done)));
}

const store = () => useProjectStore.getState();
const tick = () => new Promise<void>((resolve) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 0)));

/** Transcript words per media id (source seconds) for every media the matches use. */
export function wordsFor(project: Project, state: ProjectVideoPlan): Record<string, PlanWord[]> {
  const entries = getSourceTranscriptStore().getState().entries;
  const ids = new Set<string>();
  for (const match of state.matches) {
    if (match.speech) ids.add(match.speech.mediaId);
    for (const candidate of match.candidates) ids.add(candidate.mediaId);
  }
  const words: Record<string, PlanWord[]> = {};
  for (const id of ids) {
    if (!project.mediaLibrary.items.some((item) => item.id === id)) continue;
    words[id] = (entries[id]?.transcript?.words ?? []).map((word) => ({ text: word.text, start: word.start, end: word.end }));
  }
  return words;
}

const WAITING = new Set(["queued", "transcribing"]);

/** Media the build needs whose transcription is still running. */
export function transcriptsPending(state: ProjectVideoPlan): string[] {
  const entries = getSourceTranscriptStore().getState().entries;
  const ids = new Set(state.matches.flatMap((match) => [match.speech?.mediaId, ...match.candidates.map((c) => c.mediaId)]).filter(Boolean) as string[]);
  return [...ids].filter((id) => WAITING.has(entries[id]?.status ?? ""));
}

/**
 * The style the build uses: the active style (or the defaults), with what the person's style notes say they change
 * every time (prompt 21): their pauses kept, their words per caption.
 */
function styleValues(): { values: StyleValues; fromStyle: boolean } {
  const style = activeStyle();
  const base = style ? style.values : DEFAULT_STYLE;
  const notes = buildPreferences();
  const values: StyleValues = {
    ...base,
    ...(notes.keepPauses ? { pauseSeconds: Math.max(base.pauseSeconds ?? 0, KEPT_PAUSE) } : {}),
    ...(notes.wordsPerCaption ? { wordsPerCaption: notes.wordsPerCaption } : {}),
  };
  return { values, fromStyle: Boolean(style) || notes.keepPauses };
}

/** "You keep your pauses in": only pauses longer than this are cut. */
const KEPT_PAUSE = 2;

/** Caption cues for words already on the timeline, in the style's look (the playbook's defaults without one). */
export function captionCues(words: readonly PlanWord[], project: Project, values: StyleValues, base?: Subtitle["style"]): Subtitle[] {
  const look = captionLook(values, project.settings.height, base ?? SUBTITLE_STYLE_PRESETS.default, project.settings.height > project.settings.width);
  return cuesFromPlacedWords(words, values.wordsPerCaption).map((cue) => ({ id: crypto.randomUUID(), ...cue, style: look }));
}

/** The captions after a one-line rebuild: the line's old cues out, later ones moved, the line's new ones in. */
export function spliceCues(cues: readonly Subtitle[], range: BuildCutResult["range"], fresh: readonly Subtitle[]): Subtitle[] {
  const delta = range.newEnd - range.oldEnd;
  const shift = (cue: Subtitle): Subtitle => ({
    ...cue,
    startTime: cue.startTime + delta,
    endTime: cue.endTime + delta,
    ...(cue.words ? { words: cue.words.map((word) => ({ ...word, startTime: word.startTime + delta, endTime: word.endTime + delta })) } : {}),
  });
  const before = cues.filter((cue) => cue.endTime <= range.start + 1e-3);
  const after = cues.filter((cue) => cue.startTime >= range.oldEnd - 1e-3 && !(range.oldEnd === range.start && cue.endTime <= range.start + 1e-3)).map(shift);
  return [...before, ...fresh, ...after].sort((a, b) => a.startTime - b.startTime);
}

/** Whether the cut on the timeline follows the plan: line order, and each built line's layout read back from the tracks. */
export function checkAgainstPlan(project: Project, state: ProjectVideoPlan, result: BuildCutResult): { orderOk: boolean; layoutsOff: string[] } {
  const tag = (clip: { metadata?: Record<string, unknown> }) => clip.metadata?.planLineId as string | undefined;
  const speakerOrder = project.timeline.tracks
    .flatMap((track) => track.clips)
    .filter((clip) => clip.metadata?.planPart === "speech")
    .sort((a, b) => a.startTime - b.startTime)
    .map(tag)
    .filter((id, index, list) => id && list.indexOf(id) === index) as string[];
  const planOrder = state.plan.lines.map((line) => line.id).filter((id) => speakerOrder.includes(id));
  const sizes = Object.fromEntries(project.mediaLibrary.items.map((item) => [item.id, { width: item.metadata.width, height: item.metadata.height }]));
  const kinds = Object.fromEntries(Object.entries(state.mediaKinds ?? {}).map(([id, tagged]) => [id, tagged.kind]));
  const canvas = { width: project.settings.width, height: project.settings.height };
  const labels = lineLabels(state.plan.lines);
  const layoutsOff: string[] = [];
  for (const line of result.lines) {
    if (line.status !== "placed" || !line.layout || line.layout === "custom") continue;
    // Read where the picture is on screen: the first half of the line (a picture that ends early is still there).
    const end = line.start + Math.min(line.end - line.start, 0.5);
    const read = readLayoutFromTracks({ tracks: project.timeline.tracks, start: line.start, end, canvas, sizes, kinds: { ...kinds, [line.speech?.mediaId ?? ""]: "talking" } });
    if (read.layout !== (line.layout as LayoutId | "none" | "unknown")) layoutsOff.push(labels[state.plan.lines.findIndex((l) => l.id === line.lineId)] ?? line.lineId);
  }
  return { orderOk: JSON.stringify(speakerOrder) === JSON.stringify(planOrder), layoutsOff };
}

export interface RunBuildOptions {
  /** Build one line only, replacing only its clips. */
  readonly lineId?: string;
  /** Wait this long for transcripts that are still running (ms). Default 10 minutes. */
  readonly waitMs?: number;
  /** Decisions to use instead of the plan state's (an answer just given). */
  readonly decisions?: readonly PlanDecision[];
  readonly autoChanges?: readonly AutoChange[];
  /** Report progress in the shared store (the screen and Home). Default true for a whole build. */
  readonly track?: boolean;
  readonly description?: string;
  /** Use this for what is seen on every line, and ask nobody (a second try after the picture was measured). */
  readonly visuals?: NonNullable<ProjectVideoPlan["visuals"]>;
  /** Change this line's layout in the plan first, in the same undo step (apply_layout on a plan line). */
  readonly layoutFor?: { readonly lineId: string; readonly layout: LayoutId };
}

export type RunBuildOutcome = { ok: true; result: BuildCutResult; summary: BuildSummary } | { ok: false; error: string };

/**
 * Every spoken clip at the level phones play at, so the first cut can be heard (prompt 29: real clips came out 9 dB
 * too quiet, one line 10 dB under the next). Only what this build placed: a volume set by hand elsewhere stays.
 * A cut that can't be measured keeps its own sound, and the sound check says so.
 */
async function levelVoices(project: Project, onlyLineId?: string): Promise<Action[]> {
  try {
    const { MAX_SOUND_SECONDS, contentSeconds, planSoundFix, soundClips } = await import("../cut-review/sound");
    if (contentSeconds(project) > MAX_SOUND_SECONDS) return [];
    const clipIds = soundClips(project).filter((clip) => clip.role === "voice" && (!onlyLineId || clip.key === onlyLineId)).map((clip) => clip.id);
    return clipIds.length ? await planSoundFix(project, { kind: "even-out", clipIds, toLufs: SOUND_TARGET.lufs }) : [];
  } catch (error) {
    console.warn("[cobble] the voices were not levelled:", error);
    return [];
  }
}

let running: Promise<RunBuildOutcome> | null = null;

/** Build the cut (or one line of it) in the open project. One call is one undo step. */
export async function runCutBuild(options: RunBuildOptions = {}): Promise<RunBuildOutcome> {
  if (running) return { ok: false, error: "A build is already running. Wait for it to finish, then try again." };
  running = (options.lineId ? runBuild(options) : runSettled(options)).finally(() => {
    running = null;
  });
  return running;
}

export const isBuilding = () => running !== null;

const steps = () => store().actionExecutor.getHistory().getHistoryEntries();
/** Takes back what the build itself did, and nothing else: false when somebody has edited since. */
async function takeBack(before: number, after: number): Promise<boolean> {
  if (steps().length !== after || after <= before) return false;
  for (let i = 0; i < 6 && steps().length > before; i += 1) await store().undo();
  return steps().length <= before;
}

/** How long the person waits, at most, for a second try at the pictures. */
const SETTLE_MS = 60_000;

/**
 * The whole cut, looked at before the person is told it is ready (prompt 31): what the pictures got wrong goes back to
 * whoever chose them, twice at most. The best one stays, as one undo step.
 */
async function runSettled(options: RunBuildOptions): Promise<RunBuildOutcome> {
  const startedAt = Date.now();
  const before = steps().length;
  let best = await runBuild({ ...options, startedAt, holdDone: true });
  const visuals = () => store().project.videoPlan?.visuals;
  const projectId = store().project.id;
  const show = (patch: Partial<BuildProgress>) => { const now = useCutBuild.getState().builds[projectId]; if (now && (options.track ?? true)) useCutBuild.getState().set({ ...now, ...patch }); };
  if (best.ok && visuals()) {
    try {
      const { pictureProblems, ROUNDS } = await import("../cut-review/auto-look");
      const { reviseVisuals } = await import("../services/shots/visual-plan");
      let kept = visuals()!, problems = await pictureProblems(store().project);
      let end = steps().length;
      for (let round = 0; round < ROUNDS && problems.length && Date.now() - startedAt < SETTLE_MS + best.summary.seconds * 1000; round += 1) {
        const next = await reviseVisuals(store().project, problems);
        if (!next || JSON.stringify(next.lines) === JSON.stringify(kept.lines) || store().project.id !== projectId || !(await takeBack(before, end))) break;
        const again = await runBuild({ ...options, track: false, visuals: next });
        end = steps().length;
        const left = again.ok ? await pictureProblems(store().project) : problems;
        if (again.ok && left.length < problems.length) { best = again; kept = next; problems = left; continue; }
        // No better: the one before comes back, made the same way.
        if (await takeBack(before, end)) { const back = await runBuild({ ...options, track: false, visuals: kept }); if (back.ok) best = back; end = steps().length; }
        break;
      }
    } catch (error) {
      console.warn("[cobble] the new cut was not looked at again:", error);
    }
  }
  if (!best.ok) return best;
  const summary = { ...best.summary, seconds: Math.round((Date.now() - startedAt) / 100) / 10 };
  show({ stage: "done", finishedAt: Date.now(), summary });
  return { ...best, summary };
}

async function runBuild(options: RunBuildOptions & { readonly startedAt?: number; readonly holdDone?: boolean }): Promise<RunBuildOutcome> {
  const startedAt = options.startedAt ?? Date.now();
  const first = store();
  if (!first.hasOpenProject) return { ok: false, error: "Open a project first, then try again." };
  const projectId = first.project.id;
  const state = first.project.videoPlan;
  if (!state) return { ok: false, error: "This project has no plan yet. Make one on the Plan screen first." };
  const lineCount = options.lineId ? 1 : state.plan.lines.length;
  const track = options.track ?? !options.lineId;
  const report = (patch: Partial<BuildProgress>) => {
    if (!track) return;
    const now = useCutBuild.getState().builds[projectId];
    useCutBuild.getState().set({ projectId, stage: "match", lineCount, lineIndex: 0, startedAt, ...(now?.startedAt === startedAt ? now : {}), ...patch });
  };
  const failed = (error: string): RunBuildOutcome => {
    report({ stage: "failed", error, finishedAt: Date.now() });
    return { ok: false, error };
  };
  report({ stage: "match" });
  if (!state.matches.some((match) => match.status !== "missing")) return failed("No clip matches a line of the plan yet. Add footage, or match clips on the Plan screen.");
  await tick();

  // Kept the best clip for each line: the transcripts must be in to trim on words.
  report({ stage: "pick" });
  const deadline = Date.now() + (options.waitMs ?? 10 * 60_000);
  for (;;) {
    const pending = transcriptsPending(store().project.videoPlan ?? state);
    if (!pending.length) break;
    if (Date.now() > deadline) return failed(`${pending.length} ${pending.length === 1 ? "clip is" : "clips are"} still being transcribed. Try again when they are done.`);
    report({ stage: "pick", waitingFor: pending.length });
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  report({ stage: "pick", waitingFor: 0 });
  const live = store();
  if (!live.hasOpenProject || live.project.id !== projectId) return failed("Another project was opened, so the build stopped. Open this project and build again.");
  const project = live.project;
  const stored = project.videoPlan ?? state;
  const relayout = options.layoutFor;
  const planNow: ProjectVideoPlan = relayout
    ? { ...stored, plan: { ...stored.plan, lines: stored.plan.lines.map((line) => (line.id === relayout.lineId ? { ...line, layout: relayout.layout, layoutSuggested: undefined } : line)) } }
    : stored;
  // What is seen on every line is decided before anything is placed (prompt 31).
  report({ stage: "look" });
  const { dress, visuals, matches } = await dressFor({ ...project, videoPlan: planNow }, { ...(options.lineId ? { lineId: options.lineId } : {}), ...(options.visuals ? { visuals: options.visuals } : {}) });
  if (!store().hasOpenProject || store().project.id !== projectId) return failed("Another project was opened, so the build stopped. Open this project and build again.");
  const { values, fromStyle } = styleValues();
  const cards = placeholderTimeline(planNow.plan, currentSpeakingRate(), planNow.radio);
  const result = buildCutFromPlan(project, planNow.plan, matches, fromStyle ? { pauseSeconds: values.pauseSeconds } : null, {
    words: wordsFor(project, planNow),
    kinds: Object.fromEntries(Object.entries(planNow.mediaKinds ?? {}).map(([id, tagged]) => [id, tagged.kind])),
    decisions: options.decisions ?? planNow.decisions,
    autoChanges: options.autoChanges ?? planNow.autoChanges,
    onlyLineId: options.lineId,
    newId: () => crypto.randomUUID(),
    now: Date.now(),
    // Prompt 23: once the plan was seen as a video, its placeholder timeline is the cut's starting point: a line with
    // no clip yet keeps its card's length, marked "Still to film".
    // Prompt 27: so does a line whose graphic is made; the graphic fills it.
    stillToFilm: planNow.preview ? stillToFilmLengths(cards) : madeLengths(planNow, cards.cards),
    dress,
  });
  if (result.error) return failed(result.error);
  await tick();

  // One history group: the clips, line by line, then the captions and the plan state.
  const s = store();
  s.beginHistoryGroup(options.description ?? (options.lineId ? "Re-cut a line from the plan" : "Make the cut from the plan"));
  let error: string | undefined;
  let captionsAt: number | undefined;
  let applied = 0;
  const run = async (actions: readonly Action[]) => {
    for (const action of actions) {
      const outcome = await store().executeAction(action);
      applied += 1;
      if (!outcome.success) {
        error = outcome.error?.message ?? `The editor refused ${action.type}.`;
        return false;
      }
    }
    return true;
  };
  try {
    const before = [
      ...(relayout ? [planAction("plan/setLayout", { lineId: relayout.lineId, layout: relayout.layout })] : []),
      ...(matches !== planNow.matches && visuals ? [planAction("plan/setMatch", { matches, replaceAll: true })] : []),
    ];
    if ((await run(before)) && (await run(result.prelude))) {
      for (let index = 0; index < result.lineActions.length; index += 1) {
        report({ stage: "layouts", lineIndex: index + 1 });
        if (!(await run(result.lineActions[index].actions))) break;
        await tick();
      }
    }
    if (!error) {
      report({ stage: "captions" });
      const after = store().project;
      const made = placeMade(after, planNow, result, options.lineId);
      if (made.changed || made.markerIds.length) await run([planAction("codeOverlay/setAll", { overlays: made.overlays }), ...made.markerIds.map((markerId) => planAction("marker/remove", { markerId }))]);
      const existing = after.timeline.subtitles ?? [];
      const fresh = captionCues(result.captionWords, after, values, existing[0]?.style);
      // A height or a position the person gave the captions stays; otherwise they keep off faces (prompt 29).
      const byHand = placedByHand(existing, projectId);
      const moved = existing.some((cue) => cue.style && cue.style.position !== values.captionPosition);
      const all = (options.lineId ? spliceCues(existing, result.range, fresh.map((cue) => ({ ...cue, ...(existing[0]?.style ? { style: existing[0].style } : {}) }))) : fresh)
        .map((cue) => (byHand && !cue.cueSettings ? { ...cue, cueSettings: byHand } : cue));
      const placed = byHand || (moved && options.lineId) ? { cues: all } : await keepCaptionsOffFaces(store().project, all);
      captionsAt = placed.moved;
      const subtitles = placed.cues;
      await run([
        planAction("subtitle/setAll", { subtitles }),
        planAction("plan/setDecision", { decisions: result.decisions }),
        planAction("plan/setState", { patch: { autoChanges: result.autoChanges, ...(visuals ? { visuals } : {}), built: options.lineId ? { at: result.built.at, lines: { ...(planNow.built?.lines ?? {}), ...pick(result.built.lines, options.lineId) } } : result.built } }),
      ]);
      if (!error) await run(await levelVoices(store().project, options.lineId));
    }
  } finally {
    store().endHistoryGroup();
  }
  if (error) {
    // Nothing half-built stays: the group is one step, so one undo takes it all back.
    if (applied > 0) await store().undo();
    return failed(`${error} Nothing was changed.`);
  }

  // Prompt 23: the read-through is the video's sound only when the person chose "Use this as voice-over".
  if (!options.lineId && project.videoPlan?.voiceOver) await import("./voice-over").then((m) => m.placeVoiceOver()).catch(() => false);
  report({ stage: "check" });
  await tick();
  const check = checkAgainstPlan(store().project, store().project.videoPlan ?? planNow, result);
  const labels = lineLabels(planNow.plan.lines);
  const summary: BuildSummary = {
    placed: result.lines.filter((line) => line.status === "placed").length,
    missing: result.lines.filter((line) => line.status === "missing").map((line) => labels[planNow.plan.lines.findIndex((l) => l.id === line.lineId)] ?? line.lineId),
    questions: result.decisions.filter((decision) => decision.answeredBy === "default" && (!options.lineId || decision.lineId === options.lineId)).length,
    autoChanges: summarizeAutoChanges(result.autoChanges),
    layoutsOff: check.layoutsOff,
    orderOk: check.orderOk,
    ...(captionsAt === undefined ? {} : { captionsAt }),
    seconds: Math.round((Date.now() - startedAt) / 100) / 10,
  };
  if (!options.holdDone) report({ stage: "done", finishedAt: Date.now(), summary });
  return { ok: true, result, summary };
}

const pick = (lines: Record<string, string>, id: string) => (id in lines ? { [id]: lines[id] } : {});

/** Answer a question from the build: the answer is kept, and that line is re-cut with it, as one undo step. */
export async function answerDecision(decisionId: string, optionId: string): Promise<RunBuildOutcome> {
  const state = store().project.videoPlan;
  const decision = state?.decisions.find((item) => item.id === decisionId);
  if (!state || !decision) return { ok: false, error: "That question is no longer open. Look at the cut to see what was used." };
  if (!decision.options.some((option) => option.id === optionId)) return { ok: false, error: "That is not one of the options. Pick one of the buttons." };
  const decisions = state.decisions.map((item) => (item.id === decisionId ? { ...item, answer: optionId, answeredBy: "person" as const } : item));
  return runCutBuild({ lineId: decision.lineId, decisions, track: false, description: "Answer a question about the cut" });
}

/** Undo one auto-change: that line is re-cut without it (or with the question's other answer), as one undo step. */
export async function undoAutoChange(changeId: string): Promise<RunBuildOutcome> {
  const state = store().project.videoPlan;
  const change = state?.autoChanges.find((item) => item.id === changeId);
  if (!state || !change || !change.lineId) return { ok: false, error: "That change is not in the list any more. Reopen the check to see the current list." };
  const undo = (change.undo ?? {}) as { decisionId?: string; answer?: string };
  if (undo.decisionId && undo.answer) {
    const decisions = state.decisions.map((item) => (item.id === undo.decisionId ? { ...item, answer: undo.answer, answeredBy: "person" as const } : item));
    return runCutBuild({ lineId: change.lineId, decisions, track: false, description: "Undo a change Cobble made" });
  }
  const autoChanges = state.autoChanges.map((item) => (item.id === changeId ? { ...item, status: "undone" as const } : item));
  return runCutBuild({ lineId: change.lineId, autoChanges, track: false, description: "Undo a change Cobble made" });
}
