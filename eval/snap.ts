/**
 * Turns what the editor held after each prompt into the CutResult and
 * FollowUpSnap shapes that score.ts and follow-ups.ts already check.
 * It reads where each attempt sits from the shoot manifest written by
 * eval/make-shoots.mjs, never from the editor's own take list.
 */
import { scoreCut, type AnswerKey, type CutResult } from "./score.ts";
import { checkThreeHooks, checkCountingNumber, checkTighterPauses, checkCaptionsMaxThree, checkUndoLast, checkExportAll, type FollowUpSnap, type FollowUpVersion } from "./follow-ups.ts";

/** The number each shoot says, as a word and as digits. */
export const NUMBERS: Record<string, [string, number]> = { retakes: ["nine", 9], kettle: ["four", 4], "scripted-desk": ["two", 2], "unscripted-walk": ["twenty", 20] };
const PROMPTS = ["first-cut", "three-hooks", "counting-number", "tighter-pauses", "captions", "undo", "export"];

export interface Piece { kind: "speech" | "silence"; line?: string; attempt?: string; text?: string; start: number; end: number; inside?: boolean; id?: string }
export interface Manifest { id: string; duration: number; pieces: Piece[] }

export interface StateClip { id: string; track: string; trackType: string; mediaId: string; media: string; start: number; duration: number; inPoint: number; speed: number; text?: string }
export interface StateVersion { id: string; name: string; opening: string; clips: { mediaId: string; media: string; track: string; start: number; duration: number; inPoint: number; speed: number }[]; captions: { text: string; start: number; end: number }[] }
export interface EditorState {
  duration: number;
  clips: StateClip[];
  captions: { text: string; start: number; end: number }[];
  versions: StateVersion[];
  currentVersion: string;
  overlays: { start: number; end: number; code: string }[];
}

const SPEECH_MEDIA = "talking-head.wav";
const KEPT = 0.4;
const PAUSE = 0.6;

interface Segment { kind: "speech" | "silence"; line?: string; attempt?: string; seconds: number; timelineStart: number; inside?: boolean; piece?: string }

/**
 * The pause blind spot (rounds 2 to 4): a voice piece in the manifest is one
 * span, so a pause inside it (a comma, an "uh, for") was invisible, and so was
 * an edit that trimmed it. This splits each voice piece at the silences found
 * in its own audio (eval/loop.mjs measures them with ffmpeg silencedetect)
 * into voice parts and inside-silence parts that carry their line and attempt.
 */
export function splitVoice(manifest: Manifest, silences: { start: number; end: number }[]): Manifest {
  const pieces: Piece[] = [];
  for (const piece of manifest.pieces) {
    if (piece.kind !== "speech") {
      pieces.push(piece);
      continue;
    }
    const inner = silences
      .filter((run) => run.start > piece.start + 0.05 && run.end < piece.end - 0.05)
      .sort((a, b) => a.start - b.start);
    let at = piece.start;
    inner.forEach((run, index) => {
      if (run.start > at) pieces.push({ ...piece, start: at, end: run.start });
      pieces.push({ kind: "silence", inside: true, line: piece.line, attempt: piece.attempt, start: run.start, end: run.end, id: `${piece.attempt}#${index}` });
      at = run.end;
    });
    pieces.push({ ...piece, start: at, end: piece.end });
  }
  return { ...manifest, pieces };
}

/** The source pieces each kept clip plays, in timeline order. */
function segments(clips: { media: string; start: number; duration: number; inPoint: number; speed: number }[], manifest: Manifest): Segment[] {
  const speech = clips.filter((clip) => clip.media === SPEECH_MEDIA).sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  for (const clip of speech) {
    const speed = clip.speed || 1;
    const from = clip.inPoint;
    const to = clip.inPoint + clip.duration * speed;
    for (const piece of manifest.pieces) {
      const a = Math.max(from, piece.start);
      const b = Math.min(to, piece.end);
      if (b - a <= 0.02) continue;
      out.push({ kind: piece.kind, line: piece.line, attempt: piece.attempt, seconds: (b - a) / speed, timelineStart: clip.start + (a - from) / speed, inside: piece.inside, piece: piece.id });
    }
  }
  return out.sort((a, b) => a.timelineStart - b.timelineStart);
}

function keptAttempts(segs: Segment[], manifest: Manifest, line: string): string[] {
  // Per attempt: its voice in the source against its voice that plays (voice parts only, after splitVoice).
  const total = new Map<string, number>();
  for (const piece of manifest.pieces) {
    if (piece.kind !== "speech" || piece.line !== line) continue;
    total.set(piece.attempt!, (total.get(piece.attempt!) ?? 0) + piece.end - piece.start);
  }
  const out: string[] = [];
  for (const [attempt, length] of total) {
    const kept = segs.filter((seg) => seg.kind === "speech" && seg.attempt === attempt).reduce((sum, seg) => sum + seg.seconds, 0);
    if (kept / length > KEPT) out.push(attempt);
  }
  return out;
}

/**
 * Pauses inside a kept attempt, from splitVoice's inside-silences: a missed
 * pause is one that still plays for PAUSE or more; a trimmed pause was PAUSE or
 * more and now is not; a breath was shorter than PAUSE (trimmed when it lost
 * more than 0.05 s).
 */
function insidePauses(segs: Segment[], manifest: Manifest, kept: Set<string>) {
  const missed: string[] = [];
  const trimmed: string[] = [];
  let breaths = 0;
  let trimmedBreaths = 0;
  let seconds = 0;
  for (const piece of manifest.pieces) {
    if (!piece.inside || !kept.has(piece.attempt!)) continue;
    const plays = segs.filter((seg) => seg.piece === piece.id).reduce((sum, seg) => sum + seg.seconds, 0);
    const was = piece.end - piece.start;
    seconds += plays;
    if (plays >= PAUSE) missed.push(`${piece.id} ${plays.toFixed(2)}s`);
    else if (was >= PAUSE) trimmed.push(`${piece.id} ${was.toFixed(2)}→${plays.toFixed(2)}s`);
    else if (plays < was - 0.05) trimmedBreaths += 1;
    else breaths += 1;
  }
  return { missed, trimmed, breaths, trimmedBreaths, seconds: Number(seconds.toFixed(2)) };
}

export function cutFacts(clips: EditorState["clips"], manifest: Manifest, key: AnswerKey) {
  const segs = segments(clips, manifest);
  const chosen: Record<string, string> = {};
  for (const line of key.lines) chosen[line.id] = keptAttempts(segs, manifest, line.id).join("+") || "none";
  const order: string[] = [];
  for (const seg of segs) if (seg.kind === "speech" && seg.line && !order.includes(seg.line)) order.push(seg.line);
  const pausesCut: string[] = [];
  const pauseBefore: Record<string, number> = {};
  for (const line of key.lines) {
    const first = segs.findIndex((seg) => seg.kind === "speech" && seg.line === line.id);
    if (first < 0) continue;
    let silence = 0;
    for (let i = first - 1; i >= 0 && segs[i].kind === "silence"; i -= 1) silence += segs[i].seconds;
    pauseBefore[line.id] = Number(silence.toFixed(2));
    if (silence < PAUSE) pausesCut.push(line.id);
  }
  // The old measure: silence between attempts only, as rounds 1 to 4 counted it.
  const silenceSeconds = segs.filter((seg) => seg.kind === "silence" && !seg.inside).reduce((sum, seg) => sum + seg.seconds, 0);
  const kept = new Set(Object.values(chosen).flatMap((value) => value.split("+")));
  const inside = insidePauses(segs, manifest, kept);
  return { chosen, order, pausesCut, pauseBefore, silenceSeconds, inside, allSilenceSeconds: silenceSeconds + inside.seconds };
}

const round = (value: number) => Math.round(value * 100) / 100;

function versionOf(version: StateVersion): FollowUpVersion {
  const speech = version.clips.filter((clip) => clip.media === SPEECH_MEDIA).sort((a, b) => a.start - b.start);
  const other = version.clips.filter((clip) => clip.media !== SPEECH_MEDIA).sort((a, b) => a.start - b.start);
  return {
    id: version.id,
    opening: version.opening,
    tail: JSON.stringify(speech.map((clip) => [round(clip.inPoint), round(clip.duration), clip.speed])),
    captions: JSON.stringify(version.captions.map((cue) => cue.text)),
    broll: JSON.stringify(other.map((clip) => [clip.media, round(clip.start)])),
  };
}

/**
 * How each version differs from the main one: opening, pace, none, or mixed.
 * Pace: the same opening, the same attempts in the same order, the same caption
 * words and the same B-roll scenes, with different timing. (Round 1 compared
 * B-roll start times too, which called every pace change mixed. Scorer bug.)
 */
export function versionChanges(state: EditorState, manifest: Manifest, key: AnswerKey): Record<string, string> {
  const [main, ...rest] = state.versions;
  const out: Record<string, string> = {};
  if (!main) return out;
  const base = versionOf(main);
  const story = (version: StateVersion) => JSON.stringify(cutFacts(version.clips as EditorState["clips"], manifest, key).chosen) + JSON.stringify(cutFacts(version.clips as EditorState["clips"], manifest, key).order);
  const scenes = (version: StateVersion) => JSON.stringify(version.clips.filter((clip) => clip.media !== SPEECH_MEDIA).sort((a, b) => a.start - b.start).map((clip) => clip.media));
  for (const version of rest) {
    const other = versionOf(version);
    const opening = other.opening.trim() !== base.opening.trim();
    const tail = other.tail !== base.tail;
    const captions = other.captions !== base.captions;
    const broll = other.broll !== base.broll;
    if (!opening && !tail && !captions && !broll) out[version.id] = "none";
    else if (opening && !tail && !captions && !broll) out[version.id] = "opening";
    else if (!opening && !captions && story(version) === story(main) && scenes(version) === scenes(main)) out[version.id] = "pace";
    else out[version.id] = "mixed";
  }
  return out;
}

export function toCutResult(first: EditorState, versionsState: EditorState, manifest: Manifest, key: AnswerKey): CutResult & { pauseBefore: Record<string, number> } {
  const facts = cutFacts(first.clips, manifest, key);
  return {
    order: facts.order,
    chosen: facts.chosen,
    pausesCut: facts.pausesCut,
    pauseBefore: facts.pauseBefore,
    captionWords: first.captions.map((cue) => cue.text.trim().split(/\s+/).filter(Boolean).length),
    versionChanges: versionChanges(versionsState, manifest, key),
  };
}

export function toSnap(state: EditorState, manifest: Manifest, key: AnswerKey, exportNames: string[]): FollowUpSnap {
  const facts = cutFacts(state.clips, manifest, key);
  return {
    versions: state.versions.map(versionOf),
    captionWords: state.captions.map((cue) => cue.text.trim().split(/\s+/).filter(Boolean).length),
    silenceSeconds: facts.silenceSeconds,
    order: facts.order,
    chosen: facts.chosen,
    overlays: state.overlays,
    exportNames,
  };
}

/** Timeline time at which the number word is said in the kept attempt, or NaN. */
export function saidAt(state: EditorState, manifest: Manifest, key: AnswerKey, word: string): number {
  const keepers = new Set(key.lines.map((line) => line.keeper));
  const pieces = manifest.pieces.filter((piece) => piece.kind === "speech" && piece.text?.toLowerCase().includes(word));
  const ordered = [...pieces.filter((piece) => keepers.has(piece.attempt!)), ...pieces.filter((piece) => !keepers.has(piece.attempt!))];
  for (const piece of ordered) {
    const text = piece.text!.toLowerCase();
    const source = piece.start + (text.indexOf(word) / text.length) * (piece.end - piece.start);
    for (const clip of state.clips.filter((item) => item.media === SPEECH_MEDIA)) {
      const speed = clip.speed || 1;
      if (source >= clip.inPoint && source <= clip.inPoint + clip.duration * speed) return clip.start + (source - clip.inPoint) / speed;
    }
  }
  return Number.NaN;
}

/** The whole score of one run, from the editor states read after each prompt. */
export function scoreRun(states: Record<string, EditorState>, manifest: Manifest, key: AnswerKey & { versionChange: string }, exportNames: string[], shootId: string) {
  const [numberWord, spokenNumber] = NUMBERS[shootId];
  const cut = toCutResult(states["first-cut"], states["three-hooks"], manifest, key);
  const score = scoreCut(key, cut);
  const snap = (name: string) => toSnap(states[name], manifest, key, exportNames);
  const changes = versionChanges(states["three-hooks"], manifest, key);
  const versionsCheck = key.versionChange === "pace"
    ? { id: "three-paces", pass: states["three-hooks"].versions.length >= 3 && Object.keys(changes).length >= 2 && Object.values(changes).every((change) => change === "pace"), detail: `changes: ${JSON.stringify(changes)}` }
    : checkThreeHooks(snap("three-hooks"));
  const at = saidAt(states["counting-number"], manifest, key, numberWord);
  const followUps = [
    versionsCheck,
    { ...checkCountingNumber(snap("counting-number"), spokenNumber, at), saidAt: Number.isFinite(at) ? Number(at.toFixed(2)) : null },
    checkTighterPauses(snap("counting-number"), snap("tighter-pauses")),
    checkCaptionsMaxThree(snap("captions")),
    checkUndoLast(snap("tighter-pauses"), snap("undo")),
    checkExportAll(snap("export")),
  ];
  const silence = Object.fromEntries(PROMPTS.map((name) => [name, Number(snap(name).silenceSeconds.toFixed(2))]));
  // The blind spot, fixed: silence inside voice pieces counts too, and each inside pause is told apart.
  const facts = (name: string) => cutFacts(states[name].clips, manifest, key);
  const allSilence = Object.fromEntries(PROMPTS.map((name) => [name, Number(facts(name).allSilenceSeconds.toFixed(2))]));
  const insidePausesByPrompt = Object.fromEntries(PROMPTS.map((name) => [name, facts(name).inside]));
  const before = facts("counting-number");
  const after = facts("tighter-pauses");
  const tighterInside = {
    id: "tighter-pauses-inside",
    pass: after.allSilenceSeconds < before.allSilenceSeconds - 0.05 && after.inside.missed.length <= before.inside.missed.length
      && JSON.stringify(after.order) === JSON.stringify(before.order),
    detail: `all silence ${before.allSilenceSeconds.toFixed(2)}s → ${after.allSilenceSeconds.toFixed(2)}s; missed pauses inside lines ${before.inside.missed.length} → ${after.inside.missed.length}; trimmed breaths ${after.inside.trimmedBreaths}`,
  };
  return { cut, score, followUps, silence, allSilence, insidePauses: insidePausesByPrompt, tighterInside, exportNames };
}
