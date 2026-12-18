/** The plan view's matching for the agent: read it, describe Screen and B-roll clips, put a clip on a line. */
import { lineLabels, unusedMedia, type ClipSpan } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { planAction, runPlanActions } from "../video-plan/plan-commands";
import { clipStates, computeMatches, rematchPlan } from "../video-plan/plan-matching";
import { assignPicture, chooseSpeech, spanForClip } from "../video-plan/plan-choices";
import type { AgentResult } from "./session";

export const PLAN_MATCH_TOOLS = new Set(["plan_read_matches", "plan_describe_clips", "plan_choose_clip"]);

const fail = (text: string): AgentResult => ({ text, isError: true });
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const STATUS: Record<string, string> = { matched: "Matched", choose: "Pick one", missing: "Missing" };

export async function handlePlanMatchTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  const { project, hasOpenProject } = useProjectStore.getState();
  if (!hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  const state = project.videoPlan;
  if (!state) return fail("Not done. This project has no video plan yet. The person pastes one, or drafts one from the clips on the Plan screen.");
  const clips = clipStates(project.mediaLibrary.items, state, getSourceTranscriptStore().getState().entries);
  const byId = new Map(clips.map((c) => [c.media.id, c]));
  const name = (id: string) => byId.get(id)?.media.name ?? id;
  const span = (s: ClipSpan) => `${s.mediaId} "${name(s.mediaId)}" ${s.sourceIn.toFixed(2)}-${s.sourceOut.toFixed(2)} s`;

  if (tool === "plan_read_matches") {
    // Read-only: what matching gives now (the Plan screen writes the same when it is open).
    const fresh = { ...state, matches: computeMatches() ?? state.matches };
    const labels = lineLabels(fresh.plan.lines);
    const rows = fresh.plan.lines.map((line, i) => {
      const m = fresh.matches.find((x) => x.lineId === line.id);
      const parts = [`${labels[i]} (${line.id}) "${line.text}" layout ${line.layout}${line.shotNote ? `, shot: ${line.shotNote}` : ""}: ${STATUS[m?.status ?? "missing"]}`];
      if (m?.speech) parts.push(`uses ${span(m.speech)}${m.chosenBy === "person" ? " (the person's choice)" : ""}`);
      const others = (m?.candidates ?? []).filter((c) => !m?.speech || c.mediaId !== m.speech.mediaId || c.sourceIn !== m.speech.sourceIn);
      if (others.length) parts.push(`other attempts: ${others.map(span).join("; ")}`);
      if (m?.pictureStatus) parts.push(`picture ${m.pictureStatus}${m.picture ? ` ${span(m.picture)}` : ""}${m.pictureChosenBy === "person" ? " (the person's choice)" : ""}`);
      return parts.join(". ");
    });
    const decided = clips.filter((c) => c.kind !== null);
    const unused = unusedMedia(fresh.matches, decided.map((c) => c.media.id));
    const undescribed = decided.filter((c) => (c.kind === "screen" || c.kind === "broll") && !fresh.mediaDescriptions?.[c.media.id]);
    const waiting = clips.filter((c) => c.waiting).length;
    return {
      text: [
        ...rows,
        `Unused clips: ${unused.length ? unused.map((id) => `${id} "${name(id)}" (${byId.get(id)?.kind})`).join(", ") : "none"}.`,
        `Screen and B-roll clips with no description: ${undescribed.length ? undescribed.map((c) => `${c.media.id} "${c.media.name}"`).join(", ") : "none"}.`,
        waiting ? `${waiting} clips are still transcribing; their lines may still find a clip.` : "Every clip with sound is transcribed.",
      ].join("\n"),
    };
  }

  if (tool === "plan_describe_clips") {
    const list = Array.isArray(input.descriptions) ? input.descriptions : [];
    const next: Record<string, string> = { ...(state.mediaDescriptions ?? {}) };
    const done: string[] = [];
    for (const item of list) {
      const id = str((item as Record<string, unknown>)?.mediaId);
      const text = str((item as Record<string, unknown>)?.description)?.replace(/\s+/g, " ").slice(0, 160);
      if (!id || !text) continue;
      const clip = byId.get(id);
      if (!clip) return fail(`Not done. No media ${id}. plan_read_matches lists the clips.`);
      if (clip.kind === "talking") return fail(`Not done. ${clip.media.name} is a Talking clip; only Screen and B-roll clips are described.`);
      next[id] = text;
      done.push(`${clip.media.name}: ${text}`);
    }
    if (!done.length) return fail("Not done. Give descriptions as [{ mediaId, description }].");
    const result = await runPlanActions("Describe clips", [planAction("plan/setState", { patch: { mediaDescriptions: next } })]);
    if (!result.success) return fail(`Not done. ${result.error?.message ?? ""}`.trim());
    rematchPlan();
    return { text: `Done. Described ${done.length}: ${done.join("; ")}. Lines that need a picture were matched again.` };
  }

  if (tool === "plan_choose_clip") {
    const lineId = str(input.lineId);
    const mediaId = str(input.mediaId);
    const line = state.plan.lines.find((l) => l.id === lineId);
    if (!line || !lineId) return fail("Not done. No such line. plan_read_matches lists the line ids.");
    if (!mediaId || !byId.has(mediaId)) return fail("Not done. No such media. plan_read_matches lists the clips.");
    if (input.slot === "picture") {
      const result = await assignPicture(lineId, mediaId);
      return result.success ? { text: `Done. ${name(mediaId)} is the picture for ${lineId}.` } : fail(`Not done. ${result.error?.message ?? ""}`.trim());
    }
    const from = num(input.sourceIn);
    const to = num(input.sourceOut);
    const chosen = from !== undefined && to !== undefined && to > from ? { mediaId, sourceIn: from, sourceOut: to } : spanForClip(lineId, mediaId);
    if (!chosen) return fail("Not done. That clip could not be read.");
    const result = await chooseSpeech(lineId, chosen);
    return result.success ? { text: `Done. ${lineId} uses ${span(chosen)}. Re-matching will not move it.` } : fail(`Not done. ${result.error?.message ?? ""}`.trim());
  }
  return fail(`Not done. Unknown tool ${tool}.`);
}
