/**
 * Making the cut from the video plan, for the agent: build_cut_from_plan, build_cut_for_line and apply_layout.
 * The cut is built by code (core buildCutFromPlan through video-plan/plan-build-apply.ts); these only start it and
 * say what happened. Each call is one undo step.
 */
import { lineLabels, planLayoutForClip, type LayoutId, type PlanDecision, type ProjectVideoPlan } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { answerDecision, runCutBuild, undoAutoChange, type RunBuildOutcome } from "../video-plan/plan-build-apply";
import { action, fail, projectNow, secs, str, num, type AgentResult } from "./session";
import { afterTheCut } from "../video-plan/standing-asks";
import { offScreen, rememberVersion, theCut } from "./version-timeline";

export const CUT_PLAN_TOOLS = new Set(["build_cut_from_plan", "build_cut_for_line", "apply_layout"]);

const LAYOUTS: readonly LayoutId[] = ["face-close", "face-full", "face-top-screen-bottom", "screen-only", "broll-over-voice"];

export async function handleCutTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  if (offScreen()) return fail("Not done. The cut is built in the version on screen. Bring that version to the front with switch_version, or leave versionId out.");
  if (tool === "build_cut_from_plan") return replyFor(await runCutBuild({ track: true }), null);
  if (tool === "build_cut_for_line") return buildForLine(input);
  if (tool === "apply_layout") return applyLayout(input);
  return fail(`Not done. Unknown tool ${tool}.`);
}

function planOrFail(): ProjectVideoPlan | AgentResult {
  const state = projectNow().videoPlan;
  return state ?? fail("Not done. This project has no plan. The person makes one on the Plan screen (or pastes one there); without a plan, cut as usual.");
}

async function buildForLine(input: Record<string, unknown>): Promise<AgentResult> {
  const state = planOrFail();
  if ("text" in state) return state;
  const lineId = str(input.lineId);
  if (!lineId || !state.plan.lines.some((line) => line.id === lineId)) return fail(`Not done. Pass lineId, one of: ${lineList(state)}.`);
  const decisionId = str(input.decisionId);
  const answer = str(input.answer);
  const undoChangeId = str(input.undoChangeId);
  if (decisionId || answer) {
    const decision = state.decisions.find((item) => item.id === decisionId);
    if (!decision || decision.lineId !== lineId) return fail(`Not done. ${decisionId ? `${decisionId} is not a question about this line.` : "Pass decisionId with answer."} Questions on this line: ${questionList(state.decisions.filter((d) => d.lineId === lineId)) || "none"}.`);
    if (!answer || !decision.options.some((option) => option.id === answer)) return fail(`Not done. answer must be one of ${decision.options.map((option) => option.id).join(", ")}.`);
    return replyFor(await answerDecision(decision.id, answer), lineId);
  }
  if (undoChangeId) {
    const change = state.autoChanges.find((item) => item.id === undoChangeId);
    if (!change || change.lineId !== lineId) return fail(`Not done. ${undoChangeId} is not a change on this line. Changes on it: ${state.autoChanges.filter((c) => c.lineId === lineId && c.status === "open").map((c) => c.id).join(", ") || "none"}.`);
    if (change.status === "undone") return fail("Not done. That change is already undone.");
    return replyFor(await undoAutoChange(undoChangeId), lineId);
  }
  return replyFor(await runCutBuild({ lineId, track: false }), lineId);
}

async function applyLayout(input: Record<string, unknown>): Promise<AgentResult> {
  const layout = str(input.layout) as LayoutId | undefined;
  if (!layout || !LAYOUTS.includes(layout)) return fail(`Not done. layout is one of ${LAYOUTS.join(", ")}.`);
  const lineId = str(input.lineId);
  const clipId = str(input.clipId);
  if (lineId && clipId) return fail("Not done. Pass lineId (a plan line) or clipId (a speaker clip), not both.");
  if (lineId) {
    const state = planOrFail();
    if ("text" in state) return state;
    if (!state.plan.lines.some((line) => line.id === lineId)) return fail(`Not done. No plan line ${lineId}. Lines: ${lineList(state)}.`);
    return replyFor(await runCutBuild({ lineId, track: false, layoutFor: { lineId, layout }, description: "Change a line's layout" }), lineId);
  }
  if (!clipId) return fail("Not done. Pass lineId (a plan line) or clipId (the speaker clip from read_timeline).");
  const pictureClipId = str(input.pictureClipId);
  const pictureMediaId = str(input.pictureMediaId);
  if (pictureClipId && pictureMediaId) return fail("Not done. Pass pictureClipId or pictureMediaId, not both.");
  const project = projectNow();
  const planned = planLayoutForClip(project, {
    speakerClipId: clipId,
    layout,
    picture: pictureClipId ? { clipId: pictureClipId } : pictureMediaId ? { mediaId: pictureMediaId, sourceIn: num(input.pictureSourceIn) } : undefined,
    newId: () => crypto.randomUUID(),
    now: Date.now(),
  });
  if (planned.error) return fail(`Not done. ${planned.error}`);
  const store = useProjectStore.getState();
  store.beginHistoryGroup("Apply layout");
  let error: string | undefined;
  let applied = 0;
  try {
    for (const step of planned.actions) {
      const outcome = await useProjectStore.getState().executeAction(action(step.type, step.params));
      applied += 1;
      if (!outcome.success) {
        error = outcome.error?.message ?? `The editor refused ${step.type}.`;
        break;
      }
    }
  } finally {
    useProjectStore.getState().endHistoryGroup();
  }
  if (error) {
    if (applied) await theCut().undo();
    return fail(`Not done. ${error} Nothing was changed.`);
  }
  // Check: the speaker's transform is what was planned.
  const after = projectNow().timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId);
  const wanted = planned.actions.find((step) => step.type === "transform/update" && (step.params as { clipId: string }).clipId === clipId)?.params as { transform: { scale: { x: number }; position: { x: number; y: number } } } | undefined;
  if (!after || !wanted || Math.abs(after.transform.scale.x - wanted.transform.scale.x) > 1e-4 || Math.abs(after.transform.position.y - wanted.transform.position.y) > 0.5) {
    await theCut().undo();
    return fail("Not done. The speaker clip did not take the layout's framing. It was rolled back.");
  }
  rememberVersion();
  return {
    text: `Done. ${layout} on ${secs(planned.start)}–${secs(planned.end)} (speaker clip ${clipId}${planned.pictureClipId ? `, picture clip ${planned.pictureClipId}, muted` : ""}).${planned.notes.length ? ` ${planned.notes.join(" ")}` : ""} Look at a frame with read_frames.`,
  };
}

const lineList = (state: ProjectVideoPlan) => {
  const labels = lineLabels(state.plan.lines);
  return state.plan.lines.map((line, index) => `${line.id} (${labels[index] === "Hook" || labels[index] === "End" ? labels[index] : `line ${labels[index]}`})`).join(", ");
};

const questionList = (decisions: readonly PlanDecision[]) =>
  decisions.map((d) => `${d.id}: ${d.question} Options: ${d.options.map((o) => `${o.id} (${o.label}${o.recommended ? ", recommended" : ""}${o.id === d.answer ? `, in use${d.answeredBy === "person" ? ", the person's answer" : ""}` : ""})`).join(", ")}.`).join(" ");

/** The build's outcome in words: what was placed in which order, the questions, and the changes nobody asked for. */
function replyFor(outcome: RunBuildOutcome, lineId: string | null): AgentResult {
  if (!outcome.ok) return fail(`Not done. ${outcome.error}`);
  rememberVersion();
  const state = projectNow().videoPlan!;
  const { result, summary } = outcome;
  const labels = lineLabels(state.plan.lines);
  const nameOf = (id: string) => {
    const label = labels[state.plan.lines.findIndex((line) => line.id === id)] ?? id;
    return label === "Hook" ? "the hook" : label === "End" ? "the end" : `line ${label}`;
  };
  const lines = result.lines.map((line) =>
    line.status === "placed"
      ? `${line.lineId} (${nameOf(line.lineId)}): ${line.layout}, ${secs(line.start)}–${secs(line.end)}${line.note ? `. ${line.note}` : ""}`
      : `${line.lineId} (${nameOf(line.lineId)}): not placed. ${line.note ?? ""}`.trim(),
  );
  const open = state.decisions.filter((decision) => decision.answeredBy === "default" && (!lineId || decision.lineId === lineId));
  const changes = state.autoChanges.filter((change) => change.status === "open" && (!lineId || change.lineId === lineId));
  const head = lineId
    ? `Done. Re-cut ${nameOf(lineId)}; only its clips were replaced, and the rest of the cut moved by ${secs(result.range.newEnd - result.range.oldEnd)}.`
    : `Done. Built the cut from the plan in its order: ${summary.placed} of ${state.plan.lines.length} lines placed${summary.missing.length ? `; not placed (no clip matches): ${summary.missing.map((label) => (label === "Hook" ? "the hook" : label === "End" ? "the end" : `line ${label}`)).join(", ")}` : ""}. It ends at ${secs(result.range.newEnd)}.`;
  const check = lineId ? "" : `Checked against the plan: ${summary.orderOk ? "the lines are in the plan's order" : "the line order is NOT the plan's"}${summary.layoutsOff.length ? `; the layout is not the planned one on ${summary.layoutsOff.join(", ")}` : "; every built layout reads back as planned"}.`;
  return {
    text: [
      head,
      `Lines: ${lines.join("; ")}.`,
      check,
      open.length ? `Questions (the recommended answer is in use until the person answers; ask only these, then call build_cut_for_line with lineId, decisionId and answer): ${questionList(open)}` : "No questions.",
      `Changes Cobble made that nobody asked for, to report in one line: ${summary.autoChanges}${changes.length ? ` (each can be undone with build_cut_for_line and undoChangeId: ${changes.map((change) => `${change.id}`).join(", ")})` : ""}`,
      "One undo step. Look at a frame of each layout with read_frames before reporting.",
      lineId ? "" : afterTheCut(projectNow().id),
    ].filter(Boolean).join("\n"),
  };
}
