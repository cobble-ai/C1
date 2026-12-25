/**
 * The plan check in the open project, kept fresh: the pure check (core `checkCut`) re-runs a moment after every edit,
 * every plan change and every transcript that arrives, and its result is shared by the Plan tab, the plan row above the
 * tracks, the top bar, the check panel and the export dialog. It only reads; it never changes the timeline.
 */
import { create } from "zustand";
import { checkCut, linesChangedSinceBuild, type CheckItem, type CheckSummary, type ClipKind, type LineCheck, type Project, type TimedWord } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";

export interface PlanCheckState {
  /** The project the result is for; a result for another project is not shown. */
  readonly projectId: string | null;
  readonly items: readonly CheckItem[];
  readonly lines: readonly LineCheck[];
  readonly summary: CheckSummary | null;
  /** Lines whose text, layout or shot note changed since the cut was built (for "Re-cut changed lines"). */
  readonly changed: readonly string[];
  /** Whether the plan was ever built into a cut. */
  readonly built: boolean;
  readonly at: number;
}

const EMPTY: PlanCheckState = { projectId: null, items: [], lines: [], summary: null, changed: [], built: false, at: 0 };

export const usePlanCheck = create<PlanCheckState>(() => EMPTY);

/** Hover and selection of a plan line, shared by the Plan tab and the plan row. */
export const usePlanLineUi = create<{ hovered: string | null; selected: string | null; setHovered: (id: string | null) => void; setSelected: (id: string | null) => void }>((set) => ({
  hovered: null,
  selected: null,
  setHovered: (hovered) => set({ hovered }),
  setSelected: (selected) => set({ selected }),
}));

/** Transcript words for every clip in the cut, when they are loaded: a line can be said by a clip nobody tied to it. */
function wordsFor(project: Project): Record<string, readonly TimedWord[]> {
  const entries = getSourceTranscriptStore().getState().entries;
  const words: Record<string, readonly TimedWord[]> = {};
  for (const track of project.timeline.tracks) {
    for (const clip of track.clips) {
      if (words[clip.mediaId]) continue;
      const entry = entries[clip.mediaId];
      if (entry?.status === "ready") words[clip.mediaId] = (entry.transcript?.words ?? []).map((word) => ({ text: word.text, start: word.start, end: word.end }));
    }
  }
  return words;
}

/** Runs the check on the open project now and publishes it. */
export function recheckPlan(): PlanCheckState {
  const { project, hasOpenProject } = useProjectStore.getState();
  const state = project.videoPlan;
  if (!hasOpenProject || !state) {
    usePlanCheck.setState({ ...EMPTY, projectId: hasOpenProject ? project.id : null, at: Date.now() });
    return usePlanCheck.getState();
  }
  const kinds = Object.fromEntries(Object.entries(state.mediaKinds ?? {}).map(([id, tag]) => [id, tag.kind])) as Record<string, ClipKind>;
  const result = checkCut(project, { words: wordsFor(project), kinds });
  const next: PlanCheckState = {
    projectId: project.id,
    items: result?.items ?? [],
    lines: result?.lines ?? [],
    summary: result?.summary ?? null,
    changed: linesChangedSinceBuild(state),
    built: !!state.built,
    at: Date.now(),
  };
  usePlanCheck.setState(next);
  return next;
}

let stop: (() => void) | null = null;
let users = 0;

/** How long after the last edit the check runs again. */
export const RECHECK_DELAY_MS = 250;

/**
 * Keeps the check fresh while something shows it. Returns the function that stops it. A burst of edits (a drag, a
 * build) runs the check once, after the last one.
 */
export function startPlanCheck(delayMs = RECHECK_DELAY_MS): () => void {
  users += 1;
  if (!stop) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        recheckPlan();
      }, delayMs);
    };
    // Actions change the project in place and then publish it, so any publish may be an edit: run again after each.
    const offProject = useProjectStore.subscribe(soon);
    const offTranscripts = getSourceTranscriptStore().subscribe((s, prev) => {
      if (s.entries !== prev.entries) soon();
    });
    recheckPlan();
    stop = () => {
      if (timer) clearTimeout(timer);
      offProject();
      offTranscripts();
      stop = null;
    };
  }
  return () => {
    users = Math.max(0, users - 1);
    if (users === 0) stop?.();
  };
}
