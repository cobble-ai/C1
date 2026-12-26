/**
 * Live plan matching in the app: the open project's plan against its clips, re-run as transcripts arrive.
 *
 * - The matcher itself is pure (`matchPlan` in @openreel/core); this module gathers its inputs (clip kinds,
 *   transcript words, descriptions) and writes the result to `project.videoPlan.matches`.
 * - Cobble's own re-matching is not an edit: it is written straight to the project (it autosaves) without an undo
 *   step, so undo only ever walks back what the person did. A person's choice goes through `plan/setMatch` (undoable),
 *   carries `chosenBy: "person"`, and is never moved by a re-match.
 * - New or changed transcripts, clips or clip kinds re-match every line Cobble placed. A line whose text, layout or shot
 *   note changed re-matches that line only.
 */
import {
  clipKindOf,
  matchPlan,
  normaliseText,
  withVisualPictures,
  type ClipKind,
  type LineMatch,
  type MatchClip,
  type MediaItem,
  type PlanLine,
  type ProjectVideoPlan,
} from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore, type SourceTranscriptEntry } from "../stores/source-transcript-store";
import { hasSound } from "../services/auto-transcribe";
import { findStart, knownStart, onStartsChanged } from "../services/clip-picture";
import { shotLogs } from "../services/shots/shot-log";

/** Transcription states that are still on their way to words. */
const WAITING = new Set(["idle", "checking", "queued", "transcribing"]);

export interface ClipState {
  readonly media: MediaItem;
  /** null: not decided yet (a clip with sound whose transcript is not ready). */
  readonly kind: ClipKind | null;
  /** Transcription is still to come or running for this clip. */
  readonly waiting: boolean;
  readonly words?: readonly { text: string; start: number; end: number }[];
}

export function wordsOf(entry: SourceTranscriptEntry | undefined): readonly { text: string; start: number; end: number }[] | undefined {
  if (entry?.status !== "ready") return undefined;
  return entry.transcript?.words ?? [];
}

/** Every media item of the project with its kind and transcript state, in import order. */
export function clipStates(
  items: readonly MediaItem[],
  state: ProjectVideoPlan | undefined,
  entries: Readonly<Record<string, SourceTranscriptEntry>>,
): ClipState[] {
  return items
    .filter((item) => !item.isPlaceholder && item.type !== "image")
    .map((media) => {
      const entry = entries[media.id];
      const sound = hasSound(media);
      const ready = wordsOf(entry);
      // A clip whose transcription ended without words (none found, or an error) has no speech.
      const finished = ready ?? (entry && (entry.status === "error" || entry.status === "none" || entry.status === "offline") ? [] : undefined);
      const waiting = sound && !ready && (!entry || WAITING.has(entry.status));
      const kind = clipKindOf(state?.mediaKinds?.[media.id], {
        name: media.name,
        duration: media.metadata.duration ?? 0,
        hasSound: sound,
        words: sound ? finished : [],
      });
      return { media, kind, waiting, ...(ready ? { words: ready } : {}) };
    });
}

export function matchClips(clips: readonly ClipState[], state: ProjectVideoPlan | undefined): MatchClip[] {
  return clips
    .map((c, order) => ({ c, order }))
    .filter(({ c }) => c.kind !== null)
    .map(({ c, order }) => ({
      mediaId: c.media.id,
      name: c.media.name,
      kind: c.kind!,
      duration: c.media.metadata.duration ?? 0,
      order,
      words: c.words ?? [],
      ...(state?.mediaDescriptions?.[c.media.id] ? { description: state.mediaDescriptions[c.media.id] } : {}),
      ...(c.kind === "broll" && knownStart(c.media.id) ? { startsAt: knownStart(c.media.id) } : {}),
    }));
}

/** What a line's match depends on in the line itself. */
const lineKey = (line: PlanLine) => JSON.stringify([normaliseText(line.text).join(" "), line.layout, line.shotNote ?? ""]);

/** What the matches depend on in the clips. */
function clipsKey(clips: readonly MatchClip[]): string {
  return JSON.stringify(clips.map((c) => [c.mediaId, c.kind, c.duration, c.words?.length ?? -1, c.words?.[0]?.start ?? 0, c.words?.[c.words.length - 1]?.end ?? 0, c.description ?? "", c.startsAt ?? 0]));
}

const sameMatches = (a: readonly LineMatch[], b: readonly LineMatch[]) => JSON.stringify(a) === JSON.stringify(b);

/** Writes matches without an undo step (Cobble's own matching is not an edit). */
function writeMatches(matches: LineMatch[]): boolean {
  const store = useProjectStore.getState();
  const current = store.project.videoPlan;
  if (!current || sameMatches(current.matches, matches)) return false;
  useProjectStore.setState({ project: { ...store.project, videoPlan: { ...current, matches } } });
  return true;
}

/**
 * Clips whose words are not known yet: undecided, or Talking with no transcript loaded. A line Cobble placed on one of
 * them keeps its match until the words arrive (on reload, cached transcripts load a moment after the project; a
 * re-match in between would empty every line).
 */
export function pendingMedia(clips: readonly ClipState[]): Set<string> {
  return new Set(clips.filter((c) => c.kind === null || (c.kind === "talking" && !c.words)).map((c) => c.media.id));
}

/** Matches the open project's plan now. `onlyLineIds` re-matches just those lines. Returns whether anything changed. */
export function rematchPlan(onlyLineIds?: readonly string[]): boolean {
  const matches = computeMatches(onlyLineIds);
  return matches ? writeMatches(matches) : false;
}

/** What matching the open project's plan gives now, without writing it. */
export function computeMatches(onlyLineIds?: readonly string[]): LineMatch[] | null {
  const { project } = useProjectStore.getState();
  const state = project.videoPlan;
  if (!state) return null;
  const entries = getSourceTranscriptStore().getState().entries;
  const states = clipStates(project.mediaLibrary.items, state, entries);
  const clips = matchClips(states, state);
  const pending = pendingMedia(states);
  const held = new Set(
    state.matches
      .filter((m) => [m.speech, m.picture].some((span) => span && pending.has(span.mediaId)) || m.candidates.some((span) => pending.has(span.mediaId)))
      .map((m) => m.lineId),
  );
  // Lines with no match yet are matched too, whatever else is asked.
  const known = new Set(state.matches.map((m) => m.lineId));
  const fresh = state.plan.lines.filter((l) => !known.has(l.id)).map((l) => l.id);
  const asked = onlyLineIds ? [...onlyLineIds, ...fresh] : state.plan.lines.map((l) => l.id);
  const only = [...new Set(asked)].filter((id) => !held.has(id) || !known.has(id));
  const { matches } = matchPlan({ lines: state.plan.lines, clips, previous: state.matches, onlyLineIds: only });
  return state.visuals ? withVisualPictures(matches, state.plan.lines, state.visuals.lines, shotLogs(project)) : matches;
}

let stop: (() => void) | null = null;
let users = 0;

/**
 * Starts live matching for as long as a screen needs it (call the returned function to stop). Re-runs a moment after
 * the plan, the clips or a transcript changes.
 */
export function startPlanMatching(delayMs = 150): () => void {
  users++;
  if (!stop) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastClips = "";
    let lastLines = new Map<string, string>();
    let lastPlanId = "";
    const run = () => {
      timer = undefined;
      const { project } = useProjectStore.getState();
      const state = project.videoPlan;
      if (!state) {
        lastPlanId = "";
        return;
      }
      const entries = getSourceTranscriptStore().getState().entries;
      const states = clipStates(project.mediaLibrary.items, state, entries);
      // Once every clip is heard, B-roll is looked through for where something happens in it, so a picture does not
      // start on the empty room before the shot. Not before: hearing the clips comes first.
      if (!states.some((clip) => clip.waiting)) for (const clip of states) if (clip.kind === "broll") void findStart(clip.media);
      const clipsNow = clipsKey(matchClips(states, state));
      const linesNow = new Map(state.plan.lines.map((l) => [l.id, lineKey(l)]));
      const changed = state.plan.lines.filter((l) => lastLines.get(l.id) !== linesNow.get(l.id)).map((l) => l.id);
      const full = clipsNow !== lastClips || state.plan.id !== lastPlanId;
      lastClips = clipsNow;
      lastLines = linesNow;
      lastPlanId = state.plan.id;
      if (full) rematchPlan();
      else if (changed.length || state.matches.length !== state.plan.lines.length) rematchPlan(changed);
    };
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delayMs);
    };
    // Actions change the project in place before the store publishes a copy, so `prev` may already hold the new plan:
    // compare with what this matcher last looked at instead.
    let seen: unknown[] = [];
    const offProject = useProjectStore.subscribe((s) => {
      const vp = s.project.videoPlan;
      const now = [vp?.plan, s.project.mediaLibrary.items, vp?.mediaKinds, vp?.mediaDescriptions, vp?.matches.length];
      if (now.some((value, i) => value !== seen[i])) {
        seen = now;
        soon();
      }
    });
    const offTranscripts = getSourceTranscriptStore().subscribe((s, prev) => {
      if (s.entries !== prev.entries) soon();
    });
    const offStarts = onStartsChanged(soon);
    run();
    stop = () => {
      if (timer) clearTimeout(timer);
      offProject();
      offTranscripts();
      offStarts();
      stop = null;
    };
  }
  return () => {
    users = Math.max(0, users - 1);
    if (users === 0) stop?.();
  };
}

/**
 * How far transcription has got over the clips with sound: `done` of `total` (a clip that could not be transcribed is
 * neither). Continue on New video and the plan's counts wait on it, so "0 matched" never means "not transcribed yet".
 */
export function transcribingProgress(clips: readonly Pick<ClipState, "waiting" | "words">[]): { done: number; total: number; pending: number } {
  const done = clips.filter((clip) => !clip.waiting && clip.words !== undefined).length;
  const pending = clips.filter((clip) => clip.waiting).length;
  return { done, total: done + pending, pending };
}
