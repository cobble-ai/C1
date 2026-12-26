/**
 * What the person does on the Plan screen, each as plan/* actions in one undo step. A clip the person puts on a
 * line is `chosenBy: "person"` (or `pictureChosenBy: "person"`) and live matching never moves it.
 */
import {
  DEFAULT_PICTURE_SECONDS,
  draftPlanFromClips,
  lineCandidates,
  needsPicture,
  pickAttempt,
  pictureStart,
  type ActionResult,
  type ClipSpan,
  type LayoutId,
  type LineMatch,
  type PictureStatus,
} from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { planAction, planState, runPlanActions } from "./plan-commands";
import { findStart } from "../services/clip-picture";
import { clipStates, matchClips } from "./plan-matching";

const round = (n: number) => Math.round(n * 1000) / 1000;
const notDone = (message: string): Promise<ActionResult> => Promise.resolve({ success: false, actionId: "", error: { code: "INVALID_PARAMS", message } });

function currentMatch(lineId: string): LineMatch {
  return planState()?.matches.find((m) => m.lineId === lineId) ?? { lineId, status: "missing", candidates: [], confidence: 0, chosenBy: "cobble" };
}

function setMatch(description: string, match: LineMatch) {
  return runPlanActions(description, [planAction("plan/setMatch", { match })]);
}

/** Use this span for the line's speech (a candidate, or a clip from the picker). */
export function chooseSpeech(lineId: string, span: ClipSpan) {
  const m = currentMatch(lineId);
  const candidates = m.candidates.some((c) => c.mediaId === span.mediaId && c.sourceIn === span.sourceIn) ? m.candidates : [span, ...m.candidates];
  return setMatch("Choose a clip for a line", { ...m, status: "matched", speech: span, candidates, chosenBy: "person", confidence: 1 });
}

/** The best span of this clip for the line: its best attempt at the line, or the whole clip when it never says it. */
export function spanForClip(lineId: string, mediaId: string): ClipSpan | null {
  const { project } = useProjectStore.getState();
  const state = project.videoPlan;
  const line = state?.plan.lines.find((l) => l.id === lineId);
  const media = project.mediaLibrary.items.find((m) => m.id === mediaId);
  if (!state || !line || !media) return null;
  const clips = matchClips(clipStates(project.mediaLibrary.items, state, getSourceTranscriptStore().getState().entries), state).filter((c) => c.mediaId === mediaId);
  const best = clips.length ? pickAttempt(lineCandidates(line.text, clips.map((c) => ({ ...c, kind: "talking" as const })))) : undefined;
  if (best) return { mediaId, sourceIn: round(best.sourceIn), sourceOut: round(best.sourceOut), score: round(best.score) };
  return { mediaId, sourceIn: 0, sourceOut: round(media.metadata.duration ?? 0) };
}

/** Put a clip on a line: as its speech (a Talking clip) or its picture (when the layout needs one and the clip is not Talking). */
export function assignClip(lineId: string, mediaId: string, slot: "speech" | "picture") {
  if (slot === "picture") return assignPicture(lineId, mediaId);
  const span = spanForClip(lineId, mediaId);
  return span ? chooseSpeech(lineId, span) : notDone("That clip is no longer in the project. Pick another clip.");
}

export async function assignPicture(lineId: string, mediaId: string) {
  const { project } = useProjectStore.getState();
  const media = project.mediaLibrary.items.find((m) => m.id === mediaId);
  if (!media) return notDone("That clip is no longer in the project. Pick another clip.");
  // A screen recording is shown from its start; B-roll from where something happens in it, if that is found quickly.
  const kind = clipStates([media], project.videoPlan, getSourceTranscriptStore().getState().entries)[0]?.kind;
  const start = kind === "broll" ? await Promise.race([findStart(media, true), new Promise<number>((resolve) => setTimeout(resolve, 4000, 0))]) : 0;
  const m = currentMatch(lineId);
  const seconds = m.speech ? m.speech.sourceOut - m.speech.sourceIn : DEFAULT_PICTURE_SECONDS;
  const duration = media.metadata.duration ?? seconds;
  const from = pictureStart({ startsAt: start, duration }, seconds);
  const picture: ClipSpan = { mediaId, sourceIn: round(from), sourceOut: round(Math.min(duration, from + seconds)) };
  return setMatch("Choose a picture for a line", { ...m, picture, pictureStatus: "matched" as PictureStatus, pictureChosenBy: "person" });
}

export function editLineText(lineId: string, text: string) {
  return runPlanActions("Edit a line", [planAction("plan/updateLine", { lineId, patch: { text, editedByPerson: true } })]);
}

export function setLineLayout(lineId: string, layout: LayoutId) {
  const actions = [planAction("plan/setLayout", { lineId, layout })];
  // A layout that no longer needs a picture drops the one it had.
  const m = planState()?.matches.find((x) => x.lineId === lineId);
  if (m && !needsPicture(layout) && (m.picture || m.pictureStatus)) {
    const { picture: _p, pictureStatus: _s, pictureChosenBy: _c, ...rest } = m;
    actions.push(planAction("plan/setMatch", { match: rest }));
  }
  return runPlanActions("Change a line's layout", actions);
}

export function dropLine(lineId: string) {
  return runPlanActions("Drop a line", [planAction("plan/removeLine", { lineId })]);
}

export function reorderLines(lineIds: readonly string[]) {
  return runPlanActions("Reorder lines", [planAction("plan/reorder", { lineIds: [...lineIds] })]);
}

/** Moves one line up or down by one (keyboard reordering). */
export function moveLine(lineId: string, by: -1 | 1) {
  const ids = planState()?.plan.lines.map((l) => l.id) ?? [];
  const at = ids.indexOf(lineId);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return Promise.resolve<ActionResult>({ success: true, actionId: "" });
  const next = [...ids];
  next.splice(at, 1);
  next.splice(to, 0, lineId);
  return reorderLines(next);
}

/** No plan yet: draft one from what is said in the clips (deterministic). Not from one the person called B-roll or a screen recording. */
export function draftFromClips(defaultLayout?: LayoutId) {
  const { project } = useProjectStore.getState();
  const clips = matchClips(clipStates(project.mediaLibrary.items, project.videoPlan, getSourceTranscriptStore().getState().entries), project.videoPlan)
    .filter((c) => c.words?.length && (c.kind === "talking" || (c.kind === "broll" && project.videoPlan?.mediaKinds?.[c.mediaId]?.chosenBy !== "person")))
    .map((c) => ({ mediaId: c.mediaId, order: c.order, words: c.words!, quiet: c.kind !== "talking" }));
  const plan = draftPlanFromClips(clips, { defaultLayout });
  if (!plan.lines.length) return notDone("No sentences were found in the clips yet. Wait for them to be transcribed, then try again.");
  return runPlanActions("Draft a plan from the clips", [planAction("plan/set", { plan, matches: [] })]);
}
