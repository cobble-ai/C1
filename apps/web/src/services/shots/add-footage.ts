/**
 * "Got a screen recording of the app?", answered (prompt 31): the file comes into the video, is looked at like every
 * other clip, and goes on the words it was asked for. The person asked for it by adding it, so no check takes it out.
 */
import { momentAt, visualsKey, type LineVisual, type ShotLog } from "@openreel/core";
import { useProjectStore } from "../../stores/project-store";
import type { SmallAsk } from "../../stores/small-ask-store";
import { planAction, runPlanActions } from "../../video-plan/plan-commands";
import { measureShots, shotLogs } from "./shot-log";
import { visualFacts } from "./visual-plan";

/** The second to start from: the first moment that can be seen and where something happens. */
export function startOf(log: ShotLog | undefined): number {
  const good = log?.moments.filter((moment) => !moment.trouble?.length) ?? [];
  const pick = good.find((moment) => moment.moves) ?? good[0];
  return pick?.start ?? momentAt(log, 0)?.start ?? 0;
}

export type AddOutcome = { readonly ok: true; readonly at: number } | { readonly ok: false; readonly error: string };

export async function addFootage(ask: Extract<SmallAsk, { kind: "footage" }>, file: File): Promise<AddOutcome> {
  const store = () => useProjectStore.getState();
  if (store().project.id !== ask.projectId) return { ok: false, error: "Open that video first." };
  const had = new Set(store().project.mediaLibrary.items.map((item) => item.id));
  const result = await store().importMedia(file);
  const media = store().project.mediaLibrary.items.find((item) => !had.has(item.id));
  if (!result.success || !media) return { ok: false, error: result.error?.message ?? "I can't read that file." };
  if (media.type === "audio") return { ok: false, error: "That one has no picture. Try a video or a photo." };
  await measureShots(store().project);
  const { project } = store();
  const state = project.videoPlan, line = state?.plan.lines.find((item) => item.id === ask.lineId);
  const facts = visualFacts(project);
  if (!state || !line || !facts) return { ok: false, error: "That line is not in the video any more. Your file is in the library." };
  const now = state.visuals?.lines ?? {};
  const words = ask.words && line.text.toLowerCase().includes(ask.words.toLowerCase()) ? ask.words : line.text;
  const others = (now[line.id]?.pictures ?? []).filter((part) => part.words !== words && words !== line.text);
  const visual: LineVisual = { ...now[line.id], pictures: [{ words, mediaId: media.id, at: startOf(shotLogs(project)[media.id]), asked: true }, ...others].slice(0, 3), by: "person" };
  const missing = (state.visuals?.missing ?? []).filter((item) => item.lineId !== line.id || item.what !== ask.what);
  // It takes the place of whatever the matcher had for a line that shows a picture on all its words.
  const saved = await runPlanActions("Add a clip to a line", [planAction("plan/setState", { patch: { visuals: { key: visualsKey(facts), lines: { ...now, [line.id]: visual }, missing } } })]);
  if (!saved.success) return { ok: false, error: saved.error?.message ?? "That did not work. Try again." };
  if (!state.built) return { ok: true, at: 0 };
  const { runCutBuild } = await import("../../video-plan/plan-build-apply");
  const built = await runCutBuild({ lineId: line.id, description: "Add a clip to a line" });
  if (!built.ok) return { ok: false, error: built.error };
  const clip = store().project.timeline.tracks.flatMap((track) => track.clips).find((item) => item.mediaId === media.id);
  return { ok: true, at: clip?.startTime ?? 0 };
}
