/**
 * The cut builder: a video plan, the clips matched to it and the transcripts in; the editor actions that make the cut,
 * the questions it could not settle alone, and every change it made that nobody asked for, out.
 *
 * Pure and deterministic: the same project, plan, matches, words and answers give the same actions (ids included,
 * unless `newId` is given), so running it twice gives the same timeline. The caller applies `actions` in one history
 * group, so the whole build is one undo step (apps/web/src/video-plan/plan-build-apply.ts).
 *
 * For each line in plan order:
 *  1. The speech span is trimmed to word boundaries with a small pad, and pauses longer than the style's longest pause
 *     (0.5 s without a style) are cut, by the same rule remove_silence uses (plan-build-speech.ts).
 *  2. The layout is applied (plan-layouts.ts): the speaker on the speaker track ("Main"), the screen or B-roll on the
 *     track above it ("B-roll"), muted, for the line's length.
 *  3. A picture more than 1 s longer or shorter than the line takes a default and asks a question (a decision).
 *  4. Every placed clip carries `metadata.planLineId`.
 *  5. Each change nobody asked for is an auto-change with its own undo.
 *
 * Invariants (tested): the cut's line order is the plan's; no source span is used twice; a missing line places
 * nothing; the build is one undo step; running it twice gives the same timeline.
 */
import { spokenPlan } from "./plan-gaps";
import type { Action } from "../types/actions";
import type { Project } from "../types/project";
import type { Clip, Track, Transform } from "../types/timeline";
import { inPlaceSimilarity } from "./plan-match-align";
import { normaliseText } from "./plan-match-normalise";
import { FUZZY_MIN_LENGTH, IN_PLACE_MIN_SIMILARITY } from "./plan-match-constants";
import { lineLabels, lineSignature } from "./plan-state";
import { layoutFrame, type LayoutPoint, type LayoutSize } from "./plan-layouts";
import { planSpeech, speechLength, speechTimeAt, type PlanWord, type SpeechPlan } from "./plan-build-speech";
import { dressLines, FACE_LAYOUTS, unseen, type DressFacts } from "../taste/dress";
import type { VisualPlan } from "../taste/visuals";
import {
  PICTURE_LAYOUTS,
  PLAN_LINE_META_KEY,
  type AutoChange,
  type ClipKind,
  type ClipSpan,
  type LayoutId,
  type LineMatch,
  type PlanDecision,
  type PlanDecisionOption,
  type PlanLine,
  type VideoPlan,
} from "./plan-types";

/** Prompt 23: the label a line still to film carries on the timeline (a range marker over its kept length). */
export const STILL_TO_FILM = "Still to film";
const STILL_TO_FILM_COLOR = "#E5A50A";

/** A picture more than this much longer or shorter than its line is a question. */
export const LENGTH_QUESTION_SECONDS = 1;

export interface BuildStyle {
  /** The longest pause kept, in seconds (the style's "Longest pause"). */
  readonly pauseSeconds?: number;
}

/** Per-line switches that undo one auto-change each. */
export interface LineOverride {
  readonly keepPauses?: boolean;
  readonly exactEdges?: boolean;
  readonly centreFace?: boolean;
  /** Without the pictures Cobble put over its words (prompt 31). */
  readonly noPictures?: boolean;
  /** The best match, even when their face can't be seen in it. */
  readonly firstClip?: boolean;
}

export interface BuildCutOptions {
  /** Transcript words per media id, in source seconds. */
  readonly words: Readonly<Record<string, readonly PlanWord[]>>;
  /** Talking, B-roll or Screen per media id (from the plan state). */
  readonly kinds?: Readonly<Record<string, ClipKind>>;
  /** A detected face per media id (0..1 of the source). There is no detector yet, so this is usually empty. */
  readonly faces?: Readonly<Record<string, LayoutPoint>>;
  /** The plan state's decisions: a person's answer is kept, and so is a default already in effect. */
  readonly decisions?: readonly PlanDecision[];
  /** The plan state's auto-changes: an undone one stays undone, one marked fine stays fine. */
  readonly autoChanges?: readonly AutoChange[];
  /** Build one line only, replacing only that line's clips; the rest of the cut moves to make room. */
  readonly onlyLineId?: string;
  /** Ids for new clips and tracks. Default: derived from the line id, so two builds give the same ids. */
  readonly newId?: (hint: string) => string;
  readonly pad?: number;
  readonly now?: number;
  /**
   * Prompt 23: the placeholder timeline's length per line id (plan-preview.ts stillToFilmLengths). A line with no
   * clip keeps that length in the cut, marked "Still to film", instead of closing up; absent, a missing line places
   * nothing, as before.
   */
  readonly stillToFilm?: Readonly<Record<string, number>>;
  /**
   * Prompt 31: the visual plan and what the clips really show. With it the cut is dressed as it is built: B-roll on
   * the words it shows, faces framed where they are, long shots alive. Without it every clip is placed as filmed.
   */
  readonly dress?: Pick<DressFacts, "shots" | "style" | "seen"> & { readonly visuals: VisualPlan };
}

export interface LineBuild {
  readonly lineId: string;
  readonly label: string;
  readonly status: "placed" | "missing";
  /** Prompt 23: a missing line that keeps its placeholder's length in the cut (start < end, nothing placed). */
  readonly stillToFilm?: boolean;
  /** Timeline seconds; equal when nothing was placed. */
  readonly start: number;
  readonly end: number;
  /** What was built: the plan's layout, or the plain face when the picture it needs was not found. */
  readonly layout?: LayoutId;
  readonly clipIds: readonly string[];
  readonly speech?: SpeechPlan;
  readonly picture?: ClipSpan;
  /** Why the line or its layout was not built as planned, in plain words. */
  readonly note?: string;
}

export interface BuildCutResult {
  readonly actions: Action[];
  /** The part of `actions` that clears room (removals, moves, new tracks); the rest is per line. */
  readonly prelude: Action[];
  readonly lineActions: ReadonlyArray<{ lineId: string; actions: Action[] }>;
  readonly decisions: PlanDecision[];
  readonly autoChanges: AutoChange[];
  readonly lines: LineBuild[];
  /** The words of the placed speech, in timeline seconds (for captions). For a one-line build, only that line's. */
  readonly captionWords: PlanWord[];
  /** Timeline seconds the build changed: the whole cut, or the one line (before and after). */
  readonly range: { start: number; oldEnd: number; newEnd: number };
  /** For `ProjectVideoPlan.built`. */
  readonly built: { at: number; lines: Record<string, string> };
  readonly error?: string;
}

type Kind = "speech" | "picture" | "hold";

const round = (value: number, places = 4) => {
  const k = 10 ** places;
  return Math.round(value * k) / k;
};

let actionSeq = 0;
function act(type: string, params: Record<string, unknown>, at: number): Action {
  actionSeq = (actionSeq + 1) % 1_000_000;
  return { type, id: `build-${at.toString(36)}-${actionSeq.toString(36)}`, timestamp: at, params };
}

const isPictureTrack = (track: Track) => track.type === "video" || track.type === "image";

/** The track the speaker goes on: the video track named Main, else the lowest picture track. */
export function speakerTrackOf(tracks: readonly Track[]): Track | undefined {
  const main = tracks.find((track) => isPictureTrack(track) && track.name === "Main");
  if (main) return main;
  const pictures = tracks.filter(isPictureTrack);
  return pictures[pictures.length - 1];
}

/** The track pictures go on: the video track named B-roll above the speaker's. */
export function pictureTrackOf(tracks: readonly Track[], speaker: Track | undefined): Track | undefined {
  const speakerIndex = speaker ? tracks.indexOf(speaker) : tracks.length;
  return tracks.find((track, index) => track.type === "video" && track.name === "B-roll" && index < speakerIndex);
}

/** A picture on a line nobody says: at least this long, or as long as the words take to say. */
const PICTURE_ONLY_MIN_SECONDS = 1.2;
const PICTURE_ONLY_WORDS_PER_SECOND = 2.6;

const lineName = (label: string) => (label === "Hook" ? "The hook" : label === "End" ? "The end" : `Line ${label}`);
const lineNameLower = (label: string) => (label === "Hook" ? "the hook" : label === "End" ? "the end" : `line ${label}`);
const secs = (value: number) => `${round(value, 1)} s`;

/**
 * The plan's spelling of its words, by their lower-case letters: captions say "Slack", not the transcript's "slack"
 * (prompt 21). Only capitals the person wrote mid-sentence count (a name), not a sentence's first word.
 */
export function planSpelling(text: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  const words = text.split(/\s+/);
  words.forEach((raw, index) => {
    const word = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    const sentenceStart = index === 0 || /[.!?]["”’)]*$/.test(words[index - 1]);
    if (word && !sentenceStart && /\p{Lu}/u.test(word)) map.set(word.toLowerCase(), word);
  });
  return map;
}
/** A transcript word in the plan's spelling, its punctuation kept. */
export function spelled(text: string, spelling: ReadonlyMap<string, string>): string {
  return text.replace(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu, (word) => {
    const planned = spelling.get(word.toLowerCase());
    return planned && planned !== word ? planned : word;
  });
}

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/**
 * Caption words in the plan's own writing (prompt 21): the transcript says "i built my habit tracker" with no
 * capitals or full stops when the recogniser drops them. The transcript's words are lined up with the line's words
 * (longest common run, by letters only); a word that lines up takes the plan's spelling, capitals and punctuation,
 * and the rest keep the transcript's, with mid-sentence names spelled as the plan does and "i" as "I".
 */
export function captionTexts(heard: readonly string[], planText: string): string[] {
  const planned = planText.split(/\s+/).filter(Boolean);
  const b = planned.map(bare);
  // "sixteen" heard where the plan writes 16 is that word, and the caption is the plan's: digits read faster.
  const a = heard.map(bare).map((word) => { const [number, more] = normaliseText(word); return !more && number !== word && /^\d+$/.test(number ?? "") && b.includes(number) ? number : word; });
  // lcs[i][j]: the longest common run of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] && a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const spelling = planSpelling(planText);
  const out = heard.map((word) => spelled(word, spelling).replace(/^i(?=$|[^\p{L}])/u, "I"));
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] && a[i] === b[j]) {
      out[i] = planned[j];
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i += 1;
    else j += 1;
  }
  // The word heard where the line's own word belongs, and near it in letters, is that word said unclearly: the plan's
  // spelling, not the recogniser's guess ("usups" was "users"). Only at the line's two ends, where the matcher takes
  // such a word in, and never for a short one ("found" in the middle stays what was said).
  const lined = new Map<number, number>();
  for (let x = 0, y = 0; x < a.length && y < b.length; ) {
    if (a[x] && a[x] === b[y]) lined.set(x++, y++);
    else if (lcs[x + 1][y] >= lcs[x][y + 1]) x += 1;
    else y += 1;
  }
  const near = (x: number, y: number) =>
    a[x]?.length >= FUZZY_MIN_LENGTH && b[y]?.length >= FUZZY_MIN_LENGTH && inPlaceSimilarity(b[y], a[x]) >= IN_PLACE_MIN_SIMILARITY;
  const ends = [...lined.entries()];
  if (ends.length) {
    // Word for word only: "back end" for "backend" is two words for one, and stays as heard.
    const [lastX, lastY] = ends[ends.length - 1];
    if (a.length - lastX === b.length - lastY) for (let k = 1; near(lastX + k, lastY + k); k += 1) out[lastX + k] = planned[lastY + k];
    const [firstX, firstY] = ends[0];
    if (firstX === firstY) for (let k = 1; near(firstX - k, firstY - k); k += 1) out[firstX - k] = planned[firstY - k];
  }
  // A line ends a sentence: its last word takes the plan's closing mark, so a caption never runs into the next line.
  const close = planned[planned.length - 1]?.match(/[.!?…]+["”’)]*$/)?.[0];
  const last = out.length - 1;
  if (close && last >= 0 && !/[.!?…]["”’)]*$/.test(out[last])) out[last] = `${out[last].replace(/[,;:]+$/, "")}${close}`;
  return out;
}

function overlaps(used: ReadonlyMap<string, Array<[number, number]>>, mediaId: string, from: number, to: number): boolean {
  return (used.get(mediaId) ?? []).some(([a, b]) => Math.min(b, to) - Math.max(a, from) > 0.02);
}
/**
 * Where a picture can start when the part asked for is already used by another line (two lines sharing one screen
 * recording): the first moment after `from` with `length` free, or the most free time there is (at least 1 s). None
 * when the file has no free part left.
 */
export function freePictureStart(used: ReadonlyMap<string, Array<[number, number]>>, mediaId: string, from: number, length: number, duration: number): number | undefined {
  const taken = [...(used.get(mediaId) ?? [])].sort((a, b) => a[0] - b[0]);
  const end = duration > 0 ? duration : Infinity;
  const starts = [from, ...taken.map(([, b]) => b).filter((b) => b > from)];
  let best: { at: number; room: number } | undefined;
  for (const at of starts) {
    if (at >= end - 0.02) continue;
    const next = taken.map(([a]) => a).filter((a) => a > at + 0.02).sort((a, b) => a - b)[0] ?? end;
    if (overlaps(used, mediaId, at, Math.min(at + 0.05, end))) continue;
    const room = Math.min(next, end) - at;
    if (room >= length - 0.02) return at;
    if (!best || room > best.room) best = { at, room };
  }
  return best && best.room >= 1 ? best.at : undefined;
}
function use(used: Map<string, Array<[number, number]>>, mediaId: string, from: number, to: number) {
  const list = used.get(mediaId) ?? [];
  list.push([from, to]);
  used.set(mediaId, list);
}

function baseClip(id: string, mediaId: string, trackId: string, startTime: number, inPoint: number, outPoint: number, transform: Transform, volume: number, metadata: Record<string, unknown>): Clip {
  return {
    id,
    mediaId,
    trackId,
    startTime: round(startTime, 6),
    duration: round(outPoint - inPoint, 6),
    inPoint: round(inPoint, 6),
    outPoint: round(outPoint, 6),
    effects: [],
    audioEffects: [],
    transform: structuredClone(transform),
    volume,
    keyframes: [],
    metadata,
  } as Clip;
}

interface PictureChoice {
  readonly segments: ReadonlyArray<{ in: number; out: number; hold?: boolean }>;
  readonly decision?: PlanDecision;
  readonly autoChange?: AutoChange;
}

const PICTURE_NAME: Record<string, string> = { screen: "screen recording", broll: "B-roll", talking: "clip" };

/** How a picture span fills a line `length` long: the default, and a question when it is more than 1 s off. */
function choosePicture(
  line: PlanLine,
  label: string,
  span: ClipSpan,
  length: number,
  media: { duration: number; frameRate: number; still: boolean },
  kind: ClipKind | undefined,
  previous: PlanDecision | undefined,
): PictureChoice {
  if (media.still) return { segments: [{ in: span.sourceIn, out: span.sourceIn + length }] };
  const have = span.sourceOut - span.sourceIn;
  const roomAfter = media.duration > 0 ? media.duration - span.sourceIn : Infinity;
  const name = PICTURE_NAME[kind ?? (line.layout === "screen-only" ? "screen" : "broll")] ?? "picture";
  const frame = 1 / (media.frameRate > 0 ? media.frameRate : 30);
  const split = line.layout === "face-top-screen-bottom";
  const first = { in: span.sourceIn, out: span.sourceIn + length };
  if (have >= length - 1e-3) {
    if (have - length <= LENGTH_QUESTION_SECONDS) return { segments: [first] };
    const options: PlanDecisionOption[] = [
      { id: "first", label: "Use the first part", recommended: true },
      { id: "middle", label: "Use the middle" },
      { id: "last", label: "Use the last part" },
    ];
    const decision = decide(line, label, "picture-longer", `The ${name} for ${lineNameLower(label)} runs ${secs(have - length)} longer. Which part?`, options, [span], previous, { name, seconds: round(have - length, 1) });
    const at = decision.answer === "middle" ? span.sourceIn + (have - length) / 2 : decision.answer === "last" ? span.sourceOut - length : span.sourceIn;
    return {
      segments: [{ in: at, out: at + length }],
      decision,
      autoChange: lengthChange(line, label, decision, `${lineName(label)}: the ${name} was ${secs(have - length)} longer than the line, so its ${decision.answer === "middle" ? "middle" : decision.answer === "last" ? "last part" : "first part"} is used.`, name),
    };
  }
  const short = length - have;
  const hold = (): PictureChoice["segments"] => {
    const at = Math.max(span.sourceIn, span.sourceOut - frame);
    return [{ in: span.sourceIn, out: span.sourceOut }, { in: at, out: at + short, hold: true }];
  };
  const early = (): PictureChoice["segments"] => [{ in: span.sourceIn, out: span.sourceOut }];
  const playOn = roomAfter >= length - 1e-3;
  if (short <= LENGTH_QUESTION_SECONDS) {
    if (playOn) return { segments: [first] };
    return { segments: split ? hold() : early() };
  }
  const options: PlanDecisionOption[] = split
    ? [
        { id: "hold", label: "Hold its last frame", recommended: true },
        ...(playOn ? [{ id: "play-on", label: "Keep playing the clip past its part" }] : []),
        { id: "end-early", label: "End it early" },
      ]
    : [
        { id: "end-early", label: "End it early and show your face", recommended: true },
        ...(playOn ? [{ id: "play-on", label: "Keep playing the clip past its part" }] : []),
        { id: "hold", label: "Hold its last frame" },
      ];
  const decision = decide(line, label, "picture-shorter", `The ${name} for ${lineNameLower(label)} is ${secs(short)} short. What fills the rest?`, options, [span], previous, { name, seconds: round(short, 1) });
  const segments = decision.answer === "play-on" ? [first] : decision.answer === "hold" ? hold() : early();
  const said = decision.answer === "play-on" ? "the clip keeps playing past its part" : decision.answer === "hold" ? "its last frame is held" : "it ends early";
  return {
    segments,
    decision,
    autoChange: lengthChange(line, label, decision, `${lineName(label)}: the ${name} was ${secs(short)} shorter than the line, so ${said}.`, name),
  };
}

function decide(
  line: PlanLine,
  label: string,
  kind: string,
  question: string,
  options: PlanDecisionOption[],
  about: ClipSpan[],
  previous: PlanDecision | undefined,
  params: Record<string, string | number>,
): PlanDecision {
  const recommended = options.find((option) => option.recommended)!;
  const kept = previous && previous.kind === kind && previous.answeredBy === "person" && options.some((option) => option.id === previous.answer) ? previous : undefined;
  return {
    id: `dec-${line.id}-${kind}`,
    lineId: line.id,
    kind,
    question,
    options,
    about,
    answer: kept?.answer ?? recommended.id,
    answeredBy: kept ? "person" : "default",
    params: { ...params, line: label },
  };
}

/** The auto-change for a length default; its undo answers the question with the next option. None when a person chose. */
function lengthChange(line: PlanLine, label: string, decision: PlanDecision, text: string, name: string): AutoChange | undefined {
  if (decision.answeredBy === "person") return undefined;
  const other = decision.options.find((option) => option.id !== decision.answer);
  return {
    id: `ac-${line.id}-picture-length`,
    lineId: line.id,
    kind: "picture-length",
    text,
    status: "open",
    undo: { lineId: line.id, decisionId: decision.id, answer: other?.id },
    params: { line: label, name, answer: decision.answer ?? "" },
  };
}

/** The clips placed for one line, from `at`. */
interface Placed {
  clips: Clip[];
  end: number;
  build: LineBuild;
  decisions: PlanDecision[];
  autoChanges: AutoChange[];
  captionWords: PlanWord[];
}

export function buildCutFromPlan(
  project: Project,
  plan: VideoPlan,
  matches: readonly LineMatch[],
  style: BuildStyle | null | undefined,
  options: BuildCutOptions,
): BuildCutResult {
  // Bracketed words (gaps, stage directions) are never said, so they never reach the cut.
  plan = spokenPlan(plan);
  const at = options.now ?? 0;
  const labels = lineLabels(plan.lines);
  const labelOf = new Map(plan.lines.map((line, index) => [line.id, labels[index]]));
  const matchOf = new Map(matches.map((match) => [match.lineId, match]));
  const mediaOf = new Map(project.mediaLibrary.items.map((item) => [item.id, item]));
  const canvas: LayoutSize = { width: project.settings.width, height: project.settings.height };
  const maxPause = style?.pauseSeconds && style.pauseSeconds > 0 ? style.pauseSeconds : undefined;
  const previousDecisions = new Map((options.decisions ?? []).map((decision) => [decision.id, decision]));
  const previousChanges = options.autoChanges ?? [];
  const overrides = new Map<string, LineOverride>();
  for (const change of previousChanges) {
    if (change.status !== "undone" || !change.lineId) continue;
    const override = (change.undo?.override ?? {}) as LineOverride;
    overrides.set(change.lineId, { ...overrides.get(change.lineId), ...override });
  }
  const counters = new Map<string, number>();
  const newId = options.newId ?? ((hint: string) => {
    const n = (counters.get(hint) ?? 0) + 1;
    counters.set(hint, n);
    return `${hint}-${n}`;
  });
  const tracks = project.timeline.tracks;
  const only = options.onlyLineId ? plan.lines.find((line) => line.id === options.onlyLineId) : undefined;
  const empty = (error: string): BuildCutResult => ({
    actions: [], prelude: [], lineActions: [], decisions: [...(options.decisions ?? [])], autoChanges: [...previousChanges], lines: [], captionWords: [],
    range: { start: 0, oldEnd: 0, newEnd: 0 }, built: { at, lines: {} }, error,
  });
  if (options.onlyLineId && !only) return empty(`There is no plan line ${options.onlyLineId}.`);
  if (!plan.lines.length) return empty("The plan has no lines.");

  // Tracks: the speaker's, and the pictures' just above it. Made in the same undo step when missing.
  const prelude: Action[] = [];
  let speakerTrack = speakerTrackOf(tracks);
  let speakerTrackId = speakerTrack?.id;
  const trackAdds: Action[] = [];
  if (!speakerTrackId) {
    speakerTrackId = newId("track-main");
    const firstAudio = tracks.findIndex((track) => track.type === "audio");
    trackAdds.push(act("track/add", { trackType: "video", trackId: speakerTrackId, name: "Main", role: "general", mode: "standard", position: firstAudio === -1 ? tracks.length : firstAudio }, at));
  }
  const visuals: VisualPlan = Object.fromEntries(Object.entries(options.dress?.visuals ?? {}).map(([id, visual]) => [id, overrides.get(id)?.noPictures ? { ...visual, pictures: visual.pictures.filter((part) => part.asked) } : visual]));
  const needsPicture = plan.lines.some((line) => (!only || line.id === only.id) && ((PICTURE_LAYOUTS.has(line.layout) && matchOf.get(line.id)?.picture) || visuals[line.id]?.pictures.length));
  let pictureTrack = pictureTrackOf(tracks, speakerTrack);
  let pictureTrackId = pictureTrack?.id;
  if (!pictureTrackId && needsPicture) {
    pictureTrackId = newId("track-broll");
    const position = speakerTrack ? tracks.indexOf(speakerTrack) : tracks.findIndex((track) => track.type === "audio") === -1 ? tracks.length : tracks.findIndex((track) => track.type === "audio");
    trackAdds.push(act("track/add", { trackType: "video", trackId: pictureTrackId, name: "B-roll", role: "general", mode: "standard", position }, at));
  }
  const locked = [speakerTrack, pictureTrack].find((track) => track?.locked);
  if (locked) return empty(`The track "${locked.name}" is locked. Unlock it and build again.`);

  const lineIds = new Set(plan.lines.map((line) => line.id));
  const tagOf = (clip: Clip) => clip.metadata?.[PLAN_LINE_META_KEY] as string | undefined;
  const allClips = tracks.flatMap((track) => track.clips);

  // What goes: the whole build owns the speaker and picture tracks and every clip tagged with a line of this plan;
  // a one-line build replaces only that line's clips.
  const doomed = only
    ? allClips.filter((clip) => tagOf(clip) === only.id)
    : allClips.filter((clip) => (tagOf(clip) && lineIds.has(tagOf(clip)!)) || clip.trackId === speakerTrackId || clip.trackId === pictureTrackId);
  const doomedIds = new Set(doomed.map((clip) => clip.id));

  // Source spans already used by clips that stay (a one-line build), so the new line does not reuse them.
  const used = new Map<string, Array<[number, number]>>();
  for (const clip of allClips) if (!doomedIds.has(clip.id) && only) use(used, clip.mediaId, clip.inPoint, clip.outPoint);

  // Where the build starts.
  let start = 0;
  let oldEnd = 0;
  if (only) {
    if (doomed.length) {
      start = Math.min(...doomed.map((clip) => clip.startTime));
      oldEnd = Math.max(...doomed.map((clip) => clip.startTime + clip.duration));
    } else {
      // A line not in the cut yet goes after the nearest earlier line that is.
      const index = plan.lines.findIndex((line) => line.id === only.id);
      const earlier = new Set(plan.lines.slice(0, index).map((line) => line.id));
      const ends = allClips.filter((clip) => earlier.has(tagOf(clip) ?? "")).map((clip) => clip.startTime + clip.duration);
      start = ends.length ? Math.max(...ends) : 0;
      oldEnd = start;
    }
  }

  const placeLine = (line: PlanLine, from: number): Placed => {
    const label = labelOf.get(line.id)!;
    const match = matchOf.get(line.id);
    const override = overrides.get(line.id) ?? {};
    const missing = (note: string): Placed => {
      const hold = options.stillToFilm?.[line.id];
      if (hold && hold > 0) {
        const end = round(from + hold, 6);
        return {
          clips: [], end, decisions: [], autoChanges: [], captionWords: [],
          build: { lineId: line.id, label, status: "missing", stillToFilm: true, start: round(from, 6), end, clipIds: [], note: `Still to film. ${note}` },
        };
      }
      return {
        clips: [], end: from, decisions: [], autoChanges: [], captionWords: [],
        build: { lineId: line.id, label, status: "missing", start: from, end: from, clipIds: [], note },
      };
    };
    // Nobody says it, but a picture was put on it (a shot of the goal on a wall, a silent shot): the picture still
    // goes in, for as long as the words would take. Before prompt 29 it was dropped and the cut had a black hole.
    const shown = match && !match.speech && !match.candidates.length ? match.picture : undefined;
    const shownMedia = shown ? mediaOf.get(shown.mediaId) : undefined;
    if (match && shown && shownMedia) {
      const spokenWords = line.text.trim() ? line.text.trim().split(/\s+/).length : 0;
      const want = options.stillToFilm?.[line.id] || (spokenWords ? Math.max(PICTURE_ONLY_MIN_SECONDS, spokenWords / PICTURE_ONLY_WORDS_PER_SECOND) : shown.sourceOut - shown.sourceIn);
      const room = shownMedia.type === "image" || !(shownMedia.metadata.duration > 0) ? want : Math.min(want, shownMedia.metadata.duration);
      const at = shownMedia.type === "image" ? 0 : Math.max(0, Math.min(shown.sourceIn, (shownMedia.metadata.duration > 0 ? shownMedia.metadata.duration : Infinity) - room));
      const size = { width: shownMedia.metadata.width, height: shownMedia.metadata.height };
      const frame = layoutFrame({ layout: "broll-over-voice", canvas, speakerSize: size, pictureSize: size });
      if (room > 0.04 && frame.picture && pictureTrackId) {
        use(used, shown.mediaId, at, at + room);
        const clip = baseClip(newId(`pc-${line.id}-picture`), shown.mediaId, pictureTrackId, from, at, at + room, frame.picture, 0, { [PLAN_LINE_META_KEY]: line.id, planLayout: line.layout, planPart: "picture" });
        return {
          clips: [clip], end: from + room, decisions: [], autoChanges: [], captionWords: [],
          build: {
            lineId: line.id, label, status: "placed", start: round(from, 6), end: round(from + room, 6), layout: line.layout, clipIds: [clip.id],
            picture: { mediaId: shown.mediaId, sourceIn: round(at, 3), sourceOut: round(at + room, 3) },
            ...(spokenWords ? { note: "No clip says this line, so it only shows its picture." } : {}),
          },
        };
      }
    }
    if (!match || match.status === "missing") return missing("No clip matches this line.");
    const decisions: PlanDecision[] = [];
    const autoChanges: AutoChange[] = [];

    // The speech span: the chosen one, or the person's answer between the top two.
    let candidates = match.speech ? [match.speech, ...match.candidates.filter((c) => !sameSpan(c, match.speech!))] : [...match.candidates];
    if (match.status === "choose" && candidates.length >= 2) {
      const options: PlanDecisionOption[] = [
        { id: "a", label: "The first clip", recommended: true },
        { id: "b", label: "The second clip" },
      ];
      const decision = decide(line, label, "choose-clip", `Two clips fit ${lineNameLower(label)}. Which one?`, options, candidates.slice(0, 2), previousDecisions.get(`dec-${line.id}-choose-clip`), {});
      decisions.push(decision);
      if (decision.answer === "b") candidates = [candidates[1], candidates[0], ...candidates.slice(2)];
    }
    // A clip where nobody could see the face loses to one that says the line as well (prompt 31). Their own choice stays.
    const poor = (span: ClipSpan) => { const seen = options.dress?.seen(span.mediaId, span.sourceIn, span.sourceOut); return seen ? unseen(seen) : null; };
    const wrong = match.chosenBy === "cobble" && !override.firstClip && !decisions.some((decision) => decision.answeredBy === "person") && candidates.length > 1 && FACE_LAYOUTS.has(line.layout) ? poor(candidates[0]) : null;
    if (wrong) {
      const better = candidates.findIndex((span, i) => i > 0 && poor(span) === null && (span.score ?? 0) >= (candidates[0].score ?? 0) - 0.12 && options.dress?.seen(span.mediaId, span.sourceIn, span.sourceOut));
      if (better > 0) {
        candidates = [candidates[better], ...candidates.filter((_, i) => i !== better)];
        autoChanges.push({
          id: `ac-${line.id}-better-clip`, lineId: line.id, kind: "better-clip", status: "open", undo: { lineId: line.id, override: { firstClip: true } }, params: { line: label, why: wrong },
          text: `${lineName(label)}: another clip is used, because ${wrong === "dark" ? "the face is too dark to see" : wrong === "cut-off" ? "the head is cut off" : wrong === "too-close" ? "the face fills the whole picture" : "the face can't be seen"} in the first one.`,
        });
      }
    }
    let speech: SpeechPlan | undefined;
    let reused = false;
    for (const candidate of candidates) {
      const media = mediaOf.get(candidate.mediaId);
      if (!media) continue;
      const planned = planSpeech(candidate, options.words[candidate.mediaId] ?? [], {
        pad: options.pad,
        maxPause,
        keepPauses: override.keepPauses,
        exactEdges: override.exactEdges,
        mediaDuration: media.metadata.duration,
      });
      if (!planned.segments.length) continue;
      if (overlaps(used, candidate.mediaId, planned.in, planned.out)) {
        reused = true;
        continue;
      }
      speech = planned;
      break;
    }
    if (!speech) return missing(reused ? "Its clip is already used by another line." : "No clip matches this line.");
    use(used, speech.mediaId, speech.in, speech.out);
    const length = round(speechLength(speech), 6);
    const speakerMedia = mediaOf.get(speech.mediaId)!;
    const speakerSize = { width: speakerMedia.metadata.width, height: speakerMedia.metadata.height };

    // The picture.
    let layout: LayoutId = line.layout;
    let note: string | undefined;
    let picture: PictureChoice | undefined;
    let pictureSpan: ClipSpan | undefined;
    if (PICTURE_LAYOUTS.has(layout)) {
      const asked = match.picture;
      const media = asked ? mediaOf.get(asked.mediaId) : undefined;
      let span: ClipSpan | undefined = asked;
      if (asked && media && overlaps(used, asked.mediaId, asked.sourceIn, asked.sourceIn + Math.min(length, asked.sourceOut - asked.sourceIn))) {
        // Another line already shows this part (two lines sharing one recording): show the next free part of the same
        // file, and say so, instead of dropping the picture.
        const at = media.type === "image" ? undefined : freePictureStart(used, asked.mediaId, asked.sourceIn, length, media.metadata.duration);
        if (at === undefined) span = undefined;
        else {
          const want = at + Math.max(length, asked.sourceOut - asked.sourceIn);
          span = { ...asked, sourceIn: round(at, 3), sourceOut: round(media.metadata.duration > 0 ? Math.min(media.metadata.duration, want) : want, 3) };
          autoChanges.push({
            id: `ac-${line.id}-picture-shared`,
            lineId: line.id,
            kind: "picture-shared",
            text: `${lineName(label)}: another line already shows the start of ${media.name}, so this line shows its next part (from ${secs(at)}).`,
            status: "open",
            params: { line: label, name: media.name, from: round(at, 1) },
          });
        }
      }
      if (!asked || !media) {
        note = `No ${layout === "screen-only" ? "screen recording" : "screen or B-roll"} was picked for this line, so it shows the face.`;
        layout = "face-full";
      } else if (!span) {
        note = "Its picture is already used by another line, so it shows the face.";
        layout = "face-full";
      } else {
        pictureSpan = span;
        const kind = options.kinds?.[span.mediaId];
        picture = choosePicture(line, label, span, length, {
          duration: media.metadata.duration,
          frameRate: media.metadata.frameRate,
          still: media.type === "image",
        }, kind, previousDecisions.get(`dec-${line.id}-${span.sourceOut - span.sourceIn >= length ? "picture-longer" : "picture-shorter"}`));
        for (const segment of picture.segments) if (!segment.hold) use(used, span.mediaId, segment.in, segment.out);
        if (picture.decision) decisions.push(picture.decision);
        if (picture.autoChange) autoChanges.push(picture.autoChange);
      }
    }
    if (layout === "custom") note = `Layout not built: ${line.shotNote?.trim() || "custom"}`;

    const pictureMedia = pictureSpan ? mediaOf.get(pictureSpan.mediaId) : undefined;
    const seen = options.dress?.seen(speech.mediaId, speech.in, speech.out)?.head;
    const face = seen ? { x: seen.x + seen.w / 2, y: seen.y + seen.h / 2 } : options.faces?.[speech.mediaId];
    const frame = layoutFrame({
      layout,
      canvas,
      speakerSize,
      pictureSize: pictureMedia ? { width: pictureMedia.metadata.width, height: pictureMedia.metadata.height } : undefined,
      face,
      centreFace: override.centreFace,
    });
    const faceMeta = layout === "face-close" || layout === "face-top-screen-bottom" ? (face ? "detected" : override.centreFace ? "centred" : frame.faceAssumed ? "assumed" : undefined) : undefined;
    const meta = (kind: Kind): Record<string, unknown> => ({
      [PLAN_LINE_META_KEY]: line.id,
      planLayout: layout,
      planPart: kind,
      ...(kind === "speech" && faceMeta ? { planFace: faceMeta } : {}),
    });

    const clips: Clip[] = [];
    let t = from;
    for (const segment of speech.segments) {
      clips.push(baseClip(newId(`pc-${line.id}-speech`), speech.mediaId, speakerTrackId!, t, segment.in, segment.out, frame.speaker, 1, meta("speech")));
      t += segment.out - segment.in;
    }
    if (picture && pictureSpan && frame.picture) {
      let p = from;
      for (const segment of picture.segments) {
        const length = segment.out - segment.in;
        const kind: Kind = segment.hold ? "hold" : "picture";
        const clip = baseClip(newId(`pc-${line.id}-${kind}`), pictureSpan.mediaId, pictureTrackId!, p, segment.in, segment.out, frame.picture, 0, meta(kind));
        clips.push(segment.hold ? ({ ...clip, freezeFrames: [{ id: `${clip.id}-freeze`, clipId: clip.id, sourceTime: 0, startTime: 0, duration: round(length, 6) }] } as Clip) : clip);
        p += length;
      }
    }

    // Auto-changes for this line.
    const name = lineName(label);
    if (speech.pausesCut > 0) {
      autoChanges.push({
        id: `ac-${line.id}-pauses`,
        lineId: line.id,
        kind: "pauses-cut",
        text: `${name}: ${speech.pausesCut === 1 ? "a pause" : `${speech.pausesCut} pauses`} longer than ${maxPause ?? 0.5} s cut (${secs(speech.secondsCut)} in all).`,
        status: "open",
        undo: { lineId: line.id, override: { keepPauses: true } },
        params: { line: label, count: speech.pausesCut, seconds: round(speech.secondsCut, 1), max: maxPause ?? 0.5 },
      });
    }
    for (const edge of speech.wordEdges) {
      autoChanges.push({
        id: `ac-${line.id}-word-${edge.edge}`,
        lineId: line.id,
        kind: "word-boundary",
        text: edge.kept
          ? `${name}: ${edge.edge === "start" ? "starts" : "ends"} ${secs(edge.moved)} ${edge.edge === "start" ? "earlier" : "later"} than the match, so “${edge.word}” is whole.`
          : `${name}: the cut-off word “${edge.word}” at the ${edge.edge} was left out.`,
        status: "open",
        undo: { lineId: line.id, override: { exactEdges: true } },
        params: { line: label, word: edge.word, edge: edge.edge, kept: edge.kept ? 1 : 0, seconds: round(edge.moved, 1) },
      });
    }
    if (faceMeta === "assumed") {
      autoChanges.push({
        id: `ac-${line.id}-face`,
        lineId: line.id,
        kind: "face-assumed",
        text: `${name}: the face was taken to be in the upper third of the frame (face position assumed).`,
        status: "open",
        undo: { lineId: line.id, override: { centreFace: true } },
        params: { line: label },
      });
    }

    const captionWords: PlanWord[] = [];
    const written = captionTexts(speech.words.map((word) => word.text), line.text);
    for (const [index, word] of speech.words.entries()) {
      const s = speechTimeAt(speech, from, word.start);
      const e = speechTimeAt(speech, from, word.end);
      if (s !== undefined && e !== undefined && e > s) captionWords.push({ text: written[index], start: round(s, 6), end: round(e, 6) });
    }
    return {
      clips,
      end: from + length,
      decisions,
      autoChanges,
      captionWords,
      build: {
        lineId: line.id,
        label,
        status: "placed",
        start: round(from, 6),
        end: round(from + length, 6),
        layout,
        clipIds: clips.map((clip) => clip.id),
        speech,
        ...(pictureSpan ? { picture: pictureSpan } : {}),
        ...(note ? { note } : {}),
      },
    };
  };

  const lineActions: Array<{ lineId: string; actions: Action[] }> = [];
  const builds: LineBuild[] = [];
  const decisions: PlanDecision[] = [];
  const autoChanges: AutoChange[] = [];
  const captionWords: PlanWord[] = [];
  let cursor = start;
  const all: Array<{ line: PlanLine; placed: Placed }> = [];
  for (const line of only ? [only] : plan.lines) {
    const placed = placeLine(line, cursor);
    all.push({ line, placed });
    cursor = placed.end;
  }
  const dressed = options.dress ? dressLines(all.map(({ line, placed }) => ({ lineId: line.id, layout: placed.build.layout ?? line.layout, start: placed.build.start, end: placed.build.end, clips: placed.clips, words: placed.captionWords })), visuals, {
    canvas, newId, pictureTrackId: pictureTrackId ?? "", shots: options.dress.shots, style: options.dress.style, seen: options.dress.seen,
    sizes: Object.fromEntries(project.mediaLibrary.items.map((item) => [item.id, { width: item.metadata.width, height: item.metadata.height, seconds: item.metadata.duration, still: item.type === "image" }])),
  }) : undefined;
  all.forEach(({ line, placed }, index) => {
    const clips = dressed?.lines[index].clips ?? placed.clips;
    const framed = clips.some((clip) => clip.metadata?.planFace === "measured");
    builds.push({ ...placed.build, clipIds: clips.map((clip) => clip.id) });
    decisions.push(...placed.decisions);
    autoChanges.push(...placed.autoChanges.filter((change) => !(framed && change.kind === "face-assumed")));
    for (const picture of dressed?.added.filter((item) => item.lineId === line.id && !item.part.asked) ?? []) {
      const name = mediaOf.get(picture.part.mediaId)?.name ?? "";
      autoChanges.push({
        id: `ac-${line.id}-broll-${round(picture.part.at, 1)}`,
        lineId: line.id,
        kind: "broll-added",
        text: `${lineName(placed.build.label)}: ${name} shows while you say “${picture.part.words}”.`,
        status: "open",
        undo: { lineId: line.id, override: { noPictures: true } },
        params: { line: placed.build.label, name, words: picture.part.words },
      });
    }
    captionWords.push(...placed.captionWords);
    const hold = placed.build.stillToFilm
      ? [act("marker/add", { time: placed.build.start, duration: round(placed.build.end - placed.build.start, 6), label: `${STILL_TO_FILM} · ${lineName(placed.build.label)}`, color: STILL_TO_FILM_COLOR, kind: "comment", comment: line.text || line.shotNote || "" }, at)]
      : [];
    lineActions.push({ lineId: line.id, actions: [...(clips.length ? [act("clip/addBatch", { clips: clips.map((clip) => ({ clipId: clip.id, trackId: clip.trackId, startTime: clip.startTime, sourceClip: clip })) }, at)] : []), ...hold] });
  });
  const newEnd = round(cursor, 6);

  // Clear room: remove what goes, then (one line) move the rest of the cut by the change in length.
  if (doomed.length) prelude.push(act("clip/removeBatch", { clipIds: doomed.map((clip) => clip.id) }, at));
  // "Still to film" markers from an earlier build: all of them (the whole cut), or the one in this line's place.
  for (const marker of project.timeline.markers ?? []) {
    if (!marker.label.startsWith(STILL_TO_FILM)) continue;
    if (!only || (marker.time >= start - 1e-6 && marker.time < Math.max(oldEnd, start + 1e-3) - 1e-6)) prelude.push(act("marker/remove", { markerId: marker.id }, at));
  }
  if (only) {
    const delta = round(newEnd - oldEnd, 6);
    if (Math.abs(delta) > 1e-6) {
      const after = allClips.filter((clip) => !doomedIds.has(clip.id) && clip.startTime >= oldEnd - 1e-6);
      if (after.length) prelude.push(act("clip/moveBatch", { moves: after.map((clip) => ({ clipId: clip.id, startTime: round(clip.startTime + delta, 6) })) }, at));
      for (const text of project.textClips ?? []) {
        if (text.startTime >= oldEnd - 1e-6) prelude.push(act("text/update", { clipId: text.id, updates: { startTime: round(text.startTime + delta, 6) } }, at));
      }
      for (const marker of project.timeline.markers ?? []) {
        if (marker.label.startsWith(STILL_TO_FILM) && marker.time >= oldEnd - 1e-6) prelude.push(act("marker/update", { markerId: marker.id, updates: { time: round(marker.time + delta, 6) } }, at));
      }
    }
  }
  prelude.push(...trackAdds);

  // Decisions and auto-changes: this build's, plus (one line) everyone else's as they were. A change the person marked
  // fine stays fine; one they undid stays undone (it does not come back, because its override is in force).
  const priorStatus = new Map(previousChanges.map((change) => [change.id, change.status]));
  const fresh = autoChanges
    .filter((change) => priorStatus.get(change.id) !== "undone")
    .map((change) => (priorStatus.get(change.id) === "fine" ? { ...change, status: "fine" as const } : change));
  const builtIds = new Set(only ? [only.id] : plan.lines.map((line) => line.id));
  const keptChanges = previousChanges.filter((change) => (change.status === "undone" && change.lineId && lineIds.has(change.lineId)) || (change.lineId && !builtIds.has(change.lineId) && lineIds.has(change.lineId)));
  const keptDecisions = (options.decisions ?? []).filter((decision) => !builtIds.has(decision.lineId) && lineIds.has(decision.lineId));
  const orderOf = new Map(plan.lines.map((line, index) => [line.id, index]));
  const byLine = <T extends { lineId?: string }>(a: T, b: T) => (orderOf.get(a.lineId ?? "") ?? 0) - (orderOf.get(b.lineId ?? "") ?? 0);
  const allDecisions = [...keptDecisions, ...decisions].sort(byLine);
  const freshIds = new Set(fresh.map((change) => change.id));
  const allChanges = [...keptChanges.filter((change) => !freshIds.has(change.id)), ...fresh].sort(byLine);

  const actions = [...prelude, ...lineActions.flatMap((entry) => entry.actions)];
  const built = { at, lines: Object.fromEntries(plan.lines.map((line) => [line.id, lineSignature(line)])) };
  return {
    actions,
    prelude,
    lineActions,
    decisions: allDecisions,
    autoChanges: allChanges,
    lines: builds,
    captionWords,
    range: { start: round(start, 6), oldEnd: round(oldEnd, 6), newEnd },
    built,
  };
}

const sameSpan = (a: ClipSpan, b: ClipSpan) => a.mediaId === b.mediaId && Math.abs(a.sourceIn - b.sourceIn) < 1e-6 && Math.abs(a.sourceOut - b.sourceOut) < 1e-6;

/** One line of plain words for the auto-changes, grouped by kind ("3 pauses cut on 2 lines; face position assumed on 4 lines"). */
export function summarizeAutoChanges(changes: readonly AutoChange[]): string {
  const open = changes.filter((change) => change.status === "open");
  if (!open.length) return "No changes you did not ask for.";
  const lines = (kind: string) => new Set(open.filter((change) => change.kind === kind).map((change) => change.lineId)).size;
  const parts: string[] = [];
  const pauses = open.filter((change) => change.kind === "pauses-cut").reduce((sum, change) => sum + Number(change.params?.count ?? 1), 0);
  if (pauses) parts.push(`${pauses} ${pauses === 1 ? "pause" : "pauses"} cut on ${lines("pauses-cut")} ${lines("pauses-cut") === 1 ? "line" : "lines"}`);
  const words = lines("word-boundary");
  if (words) parts.push(`a cut-off word fixed on ${words} ${words === 1 ? "line" : "lines"}`);
  const lengths = lines("picture-length");
  if (lengths) parts.push(`a picture length default on ${lengths} ${lengths === 1 ? "line" : "lines"}`);
  const faces = lines("face-assumed");
  if (faces) parts.push(`face position assumed on ${faces} ${faces === 1 ? "line" : "lines"}`);
  const pictures = open.filter((change) => change.kind === "broll-added").length;
  if (pictures) parts.push(`${pictures} ${pictures === 1 ? "picture" : "pictures"} put over your voice`);
  const better = lines("better-clip");
  if (better) parts.push(`a clearer clip on ${better} ${better === 1 ? "line" : "lines"}`);
  const rest = open.filter((change) => !["pauses-cut", "word-boundary", "picture-length", "face-assumed", "broll-added", "better-clip"].includes(change.kind)).length;
  if (rest) parts.push(`${rest} other ${rest === 1 ? "change" : "changes"}`);
  return `${parts.join("; ")}.`.replace(/^./, (c) => c.toUpperCase());
}
