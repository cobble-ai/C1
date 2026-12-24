/**
 * Prompt 23: "See it as a video". The placeholder timeline is computed from the plan (never stored), so a line or
 * shot change shows at once and moving a card moves the plan's line. The radio edit's audio is kept on this device
 * (IndexedDB), apart from the media library: it is a guide, and becomes the video's sound only when the person
 * chooses "Use this as voice-over".
 */
import { useMemo } from "react";
import { del, get, set } from "idb-keyval";
import { movedOrder, placeholderTimeline, radioText, type PlaceholderTimeline, type RadioLine } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { planAction, runPlanActions, useVideoPlan } from "./plan-commands";
import { useSpeakingRate, currentSpeakingRate } from "./speaking-rate-store";
import { useScriptView } from "./script-view-store";

export function usePlaceholderTimeline(): PlaceholderTimeline {
  const state = useVideoPlan();
  const rate = useSpeakingRate();
  return useMemo(() => placeholderTimeline(state?.plan, rate, state?.radio), [state?.plan, rate, state?.radio]);
}

/** The timeline as it is now, outside React (the agent's tools, the builder). */
export function currentPlaceholderTimeline(): PlaceholderTimeline {
  const state = useProjectStore.getState().project.videoPlan;
  return placeholderTimeline(state?.plan, currentSpeakingRate(), state?.radio);
}

/**
 * Open the video tab. The first time, the plan remembers there is a placeholder timeline: from then on the cut
 * builder keeps a card's length for a line with no clip yet ("Still to film").
 */
export async function openPreview(): Promise<void> {
  const state = useProjectStore.getState().project.videoPlan;
  if (!state) return;
  if (!state.preview) await runPlanActions("See it as a video", [planAction("plan/setState", { patch: { preview: { at: Date.now() } } })]);
  useScriptView.getState().set({ tab: "video", ...(useScriptView.getState().dock === "closed" ? { dock: "side" } : {}) });
}

/** Moving a card is moving its line in the plan (one undo step). */
export async function moveCard(from: number, to: number): Promise<boolean> {
  const lines = useProjectStore.getState().project.videoPlan?.plan.lines ?? [];
  const ids = lines.map((line) => line.id);
  const next = movedOrder(ids, from, to);
  if (next.join() === ids.join()) return false;
  const result = await runPlanActions("Move a card", [planAction("plan/reorder", { lineIds: next })]);
  return result.success;
}

const radioKey = (projectId: string, lineId: string) => `cobble-radio:${projectId}:${lineId}`;

/** A line's radio-edit audio, when this device has it. */
export async function radioAudio(lineId: string): Promise<Blob | undefined> {
  const projectId = useProjectStore.getState().project.id;
  try {
    return (await get<Blob>(radioKey(projectId, lineId))) ?? undefined;
  } catch {
    return undefined;
  }
}

export interface SaveRadio {
  readonly lineId: string;
  readonly audio: Blob;
  /** Seconds of speech in it. */
  readonly seconds: number;
  readonly by: "person" | "voice";
  readonly voice?: string;
  readonly heard?: string;
  readonly kept?: boolean;
}

/** Keep a line's radio edit: the audio on this device, its length in the plan (which sets the card's length). */
export async function saveRadioLine(input: SaveRadio): Promise<boolean> {
  const project = useProjectStore.getState().project;
  const state = project.videoPlan;
  const line = state?.plan.lines.find((l) => l.id === input.lineId);
  if (!state || !line) return false;
  await set(radioKey(project.id, line.id), input.audio).catch(() => undefined);
  const entry: RadioLine = {
    seconds: Math.round(input.seconds * 100) / 100,
    by: input.by,
    ...(input.voice ? { voice: input.voice } : {}),
    forText: radioText(line),
    ...(input.heard !== undefined ? { heard: input.heard } : {}),
    ...(input.kept ? { kept: true } : {}),
    at: Date.now(),
  };
  const label = input.by === "voice" ? "A voice read a line" : "Record a line";
  const result = await runPlanActions(label, [planAction("plan/setState", { patch: { radio: { ...(state.radio ?? {}), [line.id]: entry } } })]);
  return result.success;
}

/** Many lines at once (a voice read the rest): one undo step. */
export async function saveRadioLines(inputs: readonly SaveRadio[]): Promise<boolean> {
  const project = useProjectStore.getState().project;
  const state = project.videoPlan;
  if (!state || !inputs.length) return false;
  const radio: Record<string, RadioLine> = { ...(state.radio ?? {}) };
  for (const input of inputs) {
    const line = state.plan.lines.find((l) => l.id === input.lineId);
    if (!line) continue;
    await set(radioKey(project.id, line.id), input.audio).catch(() => undefined);
    radio[line.id] = { seconds: Math.round(input.seconds * 100) / 100, by: input.by, ...(input.voice ? { voice: input.voice } : {}), forText: radioText(line), at: Date.now() };
  }
  const result = await runPlanActions(inputs.length === 1 ? "A voice read a line" : "A voice read the lines", [planAction("plan/setState", { patch: { radio } })]);
  return result.success;
}

export async function forgetRadioLine(lineId: string): Promise<void> {
  const project = useProjectStore.getState().project;
  const state = project.videoPlan;
  if (!state?.radio?.[lineId]) return;
  const radio = { ...state.radio };
  delete radio[lineId];
  await del(radioKey(project.id, lineId)).catch(() => undefined);
  await runPlanActions("Redo a line", [planAction("plan/setState", { patch: { radio: Object.keys(radio).length ? radio : null } })]);
}

/** "Use this as voice-over": the one way the radio edit becomes the video's sound. */
export async function setVoiceOver(on: boolean): Promise<void> {
  await runPlanActions(on ? "Use the read-through as voice-over" : "Keep the read-through as a guide", [planAction("plan/setState", { patch: { voiceOver: on ? true : null } })]);
}

/** The lines still to read, in plan order. */
export function unreadLines(timeline: PlaceholderTimeline): string[] {
  return timeline.cards.filter((card) => card.text && card.timing !== "spoken").map((card) => card.lineId);
}

/** The same plan timed by estimates alone (the real-agent proof compares the two). */
export function currentEstimatedTimeline(): PlaceholderTimeline {
  const state = useProjectStore.getState().project.videoPlan;
  return placeholderTimeline(state?.plan, currentSpeakingRate());
}
