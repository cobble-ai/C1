/**
 * What the person (or the agent) does from the Plan tab, the plan row and the plan check. Reading never changes the
 * timeline; each change here is one undo step, and nothing is changed without being asked.
 */
import { lineCandidates, spansOverlap, type CheckItem, type ReviewLens } from "@openreel/core";
import { translateNow } from "@openreel/i18n/translate";
import { create } from "zustand";
import { useProjectStore } from "../stores/project-store";
import { useTimelineStore } from "../stores/timeline-store";
import { getPlaybackBridge } from "../bridges/playback-bridge";
import { useUIStore } from "../stores/ui-store";
import { planAction, planState, runPlanActions } from "./plan-commands";
import { clipStates, matchClips, rematchPlan } from "./plan-matching";
import { chooseSpeech } from "./plan-choices";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { runCutBuild, undoAutoChange, type RunBuildOutcome } from "./plan-build-apply";
import { recheckPlan, usePlanLineUi } from "./plan-check-store";

export type Done = { ok: true } | { ok: false; error: string };
const fromOutcome = (outcome: RunBuildOutcome): Done => (outcome.ok ? { ok: true } : { ok: false, error: outcome.error });

/** The line's stretch of the timeline and its clips now (the check takes milliseconds; the shared one may be a beat behind an edit). */
function lineOf(lineId: string) {
  return recheckPlan().lines.find((line) => line.lineId === lineId);
}

/** Clicking a line: the playhead goes to its start and its clips are selected. */
export function goToLine(lineId: string): boolean {
  usePlanLineUi.getState().setSelected(lineId);
  const line = lineOf(lineId);
  if (!line || line.start === undefined) return false;
  // Through the playback bridge, as the ruler does, so the viewer's own clock moves with the playhead.
  const bridge = getPlaybackBridge();
  bridge.pause();
  void bridge.seek(line.start);
  useTimelineStore.getState().seekTo(line.start);
  const tracks = useProjectStore.getState().project.timeline.tracks;
  const selection = line.clipIds.map((id) => ({ type: "clip" as const, id, trackId: tracks.find((track) => track.clips.some((clip) => clip.id === id))?.id }));
  useUIStore.getState().selectMultiple(selection);
  return true;
}

let stopPreview: (() => void) | null = null;

/** Plays a line once in the editor's viewer, from its start to its end, then stops there. */
export function previewLine(lineId: string): boolean {
  stopPreview?.();
  const line = lineOf(lineId);
  if (!line || line.start === undefined || line.end === undefined || !goToLine(lineId)) return false;
  const start = line.start;
  const end = line.end;
  if (useTimelineStore.getState().playbackLockedReason) return true;
  void getPlaybackBridge().seek(start).then(() => getPlaybackBridge().play());
  let started = false;
  const off = useTimelineStore.subscribe((state) => {
    if (state.playbackState !== "playing") {
      if (started) finish();
      return;
    }
    started = true;
    if (state.playheadPosition >= end - 0.02 || state.playheadPosition < start - 0.5) {
      getPlaybackBridge().pause();
      finish();
    }
  });
  const finish = () => {
    off();
    if (stopPreview === finish) stopPreview = null;
  };
  stopPreview = finish;
  return true;
}

/** Keep the cut: this difference is the person's, so it stops counting until the cut changes again. One undo step. */
export async function keepCut(item: CheckItem): Promise<Done> {
  const state = planState();
  if (!state) return { ok: false, error: "This project has no plan. Make one on the Plan screen first." };
  const result = await runPlanActions("Keep the cut as it is", [planAction("plan/setState", { patch: { checkKept: { ...(state.checkKept ?? {}), [item.id]: item.signature } } })]);
  recheckPlan();
  return result.success ? { ok: true } : { ok: false, error: result.error?.message ?? "The plan did not change. Try again." };
}

const textMissing = (lineId: string) => recheckPlan().items.some((item) => item.lineId === lineId && item.kind === "text" && item.state === "open");

/** Puts the best clip that says the whole line on it and re-cuts the line. Changes nothing when there is none. */
async function useClipThatSaysIt(lineId: string): Promise<Done> {
  const nothing: Done = { ok: false, error: translateNow("No clip says all of this line. Keep the cut, or change the line.") };
  const state = planState();
  const line = state?.plan.lines.find((item) => item.id === lineId);
  const match = state?.matches.find((item) => item.lineId === lineId);
  if (!state || !line || !match) return nothing;
  const { project } = useProjectStore.getState();
  const clips = matchClips(clipStates(project.mediaLibrary.items, state, getSourceTranscriptStore().getState().entries), state);
  const taken = state.matches.filter((item) => item.lineId !== lineId && item.speech).map((item) => item.speech!);
  const whole = lineCandidates(line.text, clips)
    .filter((candidate) => candidate.complete && !(match.speech && spansOverlap(candidate, match.speech)) && !taken.some((span) => spansOverlap(candidate, span)))
    .sort((a, b) => b.score - a.score)[0];
  if (!whole) return nothing;
  const chosen = await chooseSpeech(lineId, { mediaId: whole.mediaId, sourceIn: whole.sourceIn, sourceOut: whole.sourceOut, score: whole.score });
  if (!chosen.success) return { ok: false, error: chosen.error?.message ?? nothing.error };
  const outcome = await runCutBuild({ lineId, track: false, description: "Use the plan for a line" });
  return outcome.ok && textMissing(lineId) ? nothing : fromOutcome(outcome);
}

/**
 * Use the plan: re-cut this line only from its plan, one undo step. Every other line keeps its hand edits. `keepClip`:
 * the person has just picked this clip for it, so another is never taken instead.
 */
export async function useThePlan(lineId: string, options: { keepClip?: boolean } = {}): Promise<Done> {
  const outcome = await runCutBuild({ lineId, track: false, description: "Use the plan for a line" });
  recheckPlan();
  // The line was re-cut but still could not follow the plan (no picture for it, say): say why instead of nothing.
  const built = outcome.ok ? outcome.result.lines.find((line) => line.lineId === lineId) : undefined;
  if (built?.note) return { ok: false, error: built.note };
  // Re-cut, and the words still are not all there: this clip does not say them. Pressing again would change nothing
  // (prompt 29: it did just that, and said nothing), so take another clip that says the whole line, or say so.
  if (outcome.ok && !options.keepClip && textMissing(lineId)) {
    const other = await useClipThatSaysIt(lineId);
    if (!other.ok) return other;
  }
  return fromOutcome(outcome);
}

/** A change Cobble made that the person is fine with. One undo step. */
export async function markFine(changeId: string): Promise<Done> {
  const state = planState();
  const change = state?.autoChanges.find((item) => item.id === changeId);
  if (!state || !change) return { ok: false, error: "That change is not in the list any more. Reopen the check to see the current list." };
  const result = await runPlanActions("Fine with a change Cobble made", [
    planAction("plan/setState", { patch: { autoChanges: state.autoChanges.map((item) => (item.id === changeId ? { ...item, status: "fine" } : item)) } }),
  ]);
  recheckPlan();
  return result.success ? { ok: true } : { ok: false, error: result.error?.message ?? "The plan did not change. Try again." };
}

/** Undo one change Cobble made: that line is re-cut without it, one undo step. */
export async function undoChange(changeId: string): Promise<Done> {
  const outcome = await undoAutoChange(changeId);
  recheckPlan();
  return fromOutcome(outcome);
}

/** A line nobody filmed, taken out of the plan. One undo step. */
export async function removeFromPlan(lineId: string): Promise<Done> {
  const result = await runPlanActions("Remove a line from the plan", [planAction("plan/removeLine", { lineId })]);
  recheckPlan();
  return result.success ? { ok: true } : { ok: false, error: result.error?.message ?? "The line was not removed. Try again." };
}

/**
 * Re-cut the lines whose words, layout or shot note changed since the cut was built: each is matched again to its
 * clips, then re-cut on its own (one undo step per line), in plan order. Hand edits on other lines stay.
 */
export async function recutChangedLines(): Promise<Done & { lines?: number }> {
  const state = planState();
  if (!state) return { ok: false, error: "This project has no plan. Make one on the Plan screen first." };
  const changed = [...recheckPlan().changed];
  if (!changed.length) return { ok: true, lines: 0 };
  rematchPlan(changed);
  let done = 0;
  for (const lineId of state.plan.lines.map((line) => line.id).filter((id) => changed.includes(id))) {
    const outcome = await runCutBuild({ lineId, track: false, description: "Re-cut a changed line" });
    if (!outcome.ok) {
      recheckPlan();
      return { ok: false, error: outcome.error, lines: done };
    }
    done += 1;
  }
  recheckPlan();
  return { ok: true, lines: done };
}

/** Opens Check the cut over the editor, at one lens when named (else where it was left). */
export const openCheck = (lens?: ReviewLens) => window.dispatchEvent(new CustomEvent("cobble:plan-check", { detail: { lens } }));
/** The same, at the plan's lens. */
export const openPlanCheck = () => openCheck("plan");

/** Whether Check the cut is open (the path bar's Check the cut step). */
export const usePlanCheckOpen = create<{ open: boolean }>(() => ({ open: false }));
export const usePlanCheckPanelOpen = () => usePlanCheckOpen((s) => s.open);
