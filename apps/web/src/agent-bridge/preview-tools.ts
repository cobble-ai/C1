/**
 * Prompt 23: Claude's side of "See it as a video": timeline_preview, radio_edit, compare_pacing and timeline_look.
 * Loaded lazily (it reaches the project store and the plan's audio on this device).
 */
import { clockTime, type PacingProposal } from "@openreel/core";
import { drawPacingFrame } from "../video-plan/preview-look";
import { useProjectStore } from "../stores/project-store";
import { useCompare, comparisonFor, comparableReels, openCompare, proposePacing, type ProposalInput } from "../video-plan/pacing";
import { currentPlaceholderTimeline, openPreview, saveRadioLines, unreadLines } from "../video-plan/preview";
import { listVoices, sayLine, spokenSeconds } from "../video-plan/radio-edit";
import { usePreviewUi } from "../video-plan/preview-ui";
import type { AgentResult } from "./session";

export { PREVIEW_TOOLS } from "./preview-tool-names";

const fail = (text: string): AgentResult => ({ text, isError: true });
const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const s1 = (n: number) => `${Math.round(n * 10) / 10} s`;

function timelineText(): string {
  const timeline = currentPlaceholderTimeline();
  if (!timeline.cards.length) return "The plan has no lines yet, so there is nothing to play.";
  const rows = timeline.cards.map((c) => `- ${c.label} (${c.lineId}) ${c.roll === "a" ? "A-roll" : "B-roll"}, ${c.layout}: ${clockTime(c.start)}, ${s1(c.seconds)} ${c.timing === "spoken" ? "spoken (radio edit)" : c.stale ? "estimated (the line changed after it was read; read it again)" : "estimated"}`);
  return [
    `About ${s1(timeline.seconds)} in all; ${timeline.spoken} of ${timeline.speakable} lines have real spoken timings${timeline.spoken < timeline.speakable ? ", the rest are estimates from the person's speaking rate" : ""}.`,
    ...rows,
  ].join("\n");
}

async function preview(input: Record<string, unknown>): Promise<AgentResult> {
  if (input.open !== false) await openPreview();
  return { text: `${input.open !== false ? "Done. “See it as a video” is open beside the chat.\n" : ""}${timelineText()}` };
}

async function radio(input: Record<string, unknown>): Promise<AgentResult> {
  const action = str(input.action);
  if (action === "status") return { text: timelineText() };
  if (action === "voices") {
    const voices = await listVoices();
    return { text: voices.length ? `Voices on this computer: ${voices.map((v) => `${v.id} (${v.accent})`).join(", ")}. They run on this computer, with no network.` : "No voice on this computer (hosted Cobble and Windows have none yet). The person can record it themselves: radio_edit action record." };
  }
  if (action === "record") {
    await openPreview();
    usePreviewUi.getState().setReading(true);
    return { text: "Done. Read it out is open: the person sees one line at a time and presses record for each. Only they can record; tell them in a few words." };
  }
  if (action !== "read") return fail("Not done. action is status, voices, read or record.");
  const voices = await listVoices();
  if (!voices.length) return fail("Not done. No voice on this computer. The person can record it themselves: radio_edit action record.");
  const voice = voices.find((v) => v.id === str(input.voice)) ?? voices[0];
  const timeline = currentPlaceholderTimeline();
  const wanted = Array.isArray(input.lineIds) && input.lineIds.length ? input.lineIds.filter((id): id is string => typeof id === "string") : unreadLines(timeline);
  const cards = wanted.map((id) => timeline.cards.find((c) => c.lineId === id)).filter((c) => c?.text);
  if (!cards.length) return { text: `Nothing to read: every line already has a spoken timing.\n${timelineText()}` };
  const saved = [];
  for (const card of cards) {
    try {
      const audio = await sayLine(card!.text, voice.id);
      const seconds = await spokenSeconds(audio);
      if (seconds > 0) saved.push({ lineId: card!.lineId, audio, seconds, by: "voice" as const, voice: voice.id });
    } catch (error) {
      if (saved.length) await saveRadioLines(saved);
      return fail(`Not done. ${error instanceof Error ? error.message : "The voice stopped."} ${saved.length} line${saved.length === 1 ? "" : "s"} were read first.`);
    }
  }
  await saveRadioLines(saved);
  await openPreview();
  return { text: `Done. ${voice.name} read ${saved.length} line${saved.length === 1 ? "" : "s"}; the cards now run as long as they were spoken. It is a guide, not the video's sound.\n${timelineText()}` };
}

function proposalsFrom(raw: unknown): ProposalInput[] | string {
  if (!Array.isArray(raw)) return "proposals must be a list.";
  const out: ProposalInput[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") return "Each proposal needs a title, why and change.";
    const { title, why, change } = p as { title?: unknown; why?: unknown; change?: Record<string, unknown> };
    if (typeof title !== "string" || typeof why !== "string" || !change || typeof change !== "object") return "Each proposal needs a title, why and change.";
    let made: PacingProposal["change"];
    if (change.kind === "reorder" && Array.isArray(change.lineIds)) made = { kind: "reorder", lineIds: change.lineIds.filter((id): id is string => typeof id === "string") };
    else if (change.kind === "layout" && typeof change.lineId === "string" && typeof change.layout === "string") made = { kind: "layout", lineId: change.lineId, layout: change.layout as never, ...(typeof change.shotNote === "string" ? { shotNote: change.shotNote } : {}) };
    else if (change.kind === "text" && typeof change.lineId === "string" && typeof change.text === "string") made = { kind: "text", lineId: change.lineId, text: change.text };
    else return `A ${String(change.kind)} change needs ${change.kind === "reorder" ? "lineIds" : change.kind === "layout" ? "lineId and layout" : "lineId and text"}.`;
    out.push({ title, why, change: made });
  }
  return out;
}

async function compare(input: Record<string, unknown>): Promise<AgentResult> {
  if (!comparableReels().length) return fail("Not done. No studied reel with a length yet. The person can study one from the Inspiration tab.");
  const reelId = openCompare(str(input.reelId));
  if (!reelId) return fail("Not done. There is no studied reel by that id or name. list_inspiration lists them.");
  const found = comparisonFor(reelId);
  if (!found) return fail("Not done. That reel could not be read.");
  const { comparison, reel } = found;
  // Every line's length as it is now: an earlier reply may still say what was only estimated then.
  const timeline = currentPlaceholderTimeline();
  const lengths = `Your lines now (${timeline.spoken === timeline.speakable ? "all spoken, from the radio edit" : timeline.spoken ? "spoken where it says so, else estimated" : "estimated"}; these replace any lengths in earlier replies): ${timeline.cards.map((c) => `${c.label} ${s1(c.seconds)}${timeline.spoken < timeline.speakable ? (c.timing === "spoken" ? " spoken" : " estimated") : ""}`).join(", ")}.`;
  const numbers = `${reel.name}: ${comparison.summary}\n${lengths}`;
  if (input.proposals === undefined) return { text: `Done. ${reel.name} is above the plan in “See it as a video”.\n${numbers}\nTo offer Match its pacing, call again with proposals (each with the numbers it is based on; structure only, never the reel's words).` };
  const list = proposalsFrom(input.proposals);
  if (typeof list === "string") return fail(`Not done. ${list}`);
  const made = await proposePacing(reelId, list);
  if (!made.ok) return fail(`Not done. ${made.error}\n${numbers}`);
  return { text: `Done. ${made.proposals.length} proposal${made.proposals.length === 1 ? " is" : "s are"} up for the person to accept or decline, one by one; nothing changed yet.\n${numbers}` };
}

async function look(): Promise<AgentResult> {
  const timeline = currentPlaceholderTimeline();
  if (!timeline.cards.length) return fail("Not done. The plan has no lines yet.");
  const reelId = useCompare.getState().reelId;
  const found = reelId ? comparisonFor(reelId) : null;
  try {
    const png = await drawPacingFrame(timeline, found?.comparison ?? null, useProjectStore.getState().project.settings);
    return { text: `“See it as a video”: ${timeline.cards.length} cards, about ${s1(timeline.seconds)}${found ? `, with ${found.reel.name} above it. ${found.comparison.summary}` : "."}`, images: [{ mimeType: "image/png", data: png }] };
  } catch (error) {
    return fail(`Not done. ${error instanceof Error ? error.message : "The preview could not be drawn."}`);
  }
}

export async function handlePreviewTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a video in Cobble first.");
  if (!useProjectStore.getState().project.videoPlan) return fail("Not done. There is no plan yet: write the script first.");
  if (tool === "timeline_preview") return preview(input);
  if (tool === "radio_edit") return radio(input);
  if (tool === "compare_pacing") return compare(input);
  if (tool === "timeline_look") return look();
  return fail(`Not done. Unknown tool ${tool}.`);
}
