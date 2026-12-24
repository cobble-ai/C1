/**
 * Prompt 23: the inspiration timeline. A studied reel shown above the plan's cards on the same time scale, the
 * numbers that compare them, and "Match its pacing": proposals the person accepts one by one. Each accepted proposal
 * is one undo step; a declined one changes nothing. Proposals take the reel's structure, never its words.
 */
import { create } from "zustand";
import { comparePacing, copiesWords, pacingProposals, quotedEstimate, type PacingComparison, type PacingProposal, type PacingState, type ReelPacingInput } from "@openreel/core";
import { useInspirationStore, type InspirationItem } from "../stores/inspiration-store";
import { useProjectStore } from "../stores/project-store";
import { reelShots } from "./canvas/canvas-data";
import { planAction, runPlanActions } from "./plan-commands";
import { currentEstimatedTimeline, currentPlaceholderTimeline, openPreview } from "./preview";

/** A reel worth comparing: studied (or read) with a length. */
export function comparableReels(items: readonly InspirationItem[] = useInspirationStore.getState().items): InspirationItem[] {
  return items.filter((item) => item.status === "ready" && reelSeconds(item) > 0).slice().reverse();
}

function reelSeconds(item: InspirationItem): number {
  return item.card?.lengthSeconds || Number.parseFloat(item.breakdown?.length ?? "") || 0;
}

export function reelPacingInput(item: InspirationItem): ReelPacingInput {
  const seconds = reelSeconds(item);
  return {
    id: item.id,
    name: item.source?.handle ? `@${item.source.handle} · ${item.name}` : item.name,
    seconds,
    cutTimes: item.source?.cutTimes ?? [],
    pieces: reelShots(item.transcript, seconds),
    ...(item.breakdown?.payoff ? { payoff: item.breakdown.payoff } : {}),
    ...(item.card?.hookLine ? { hookLine: item.card.hookLine } : {}),
  };
}

interface CompareState {
  /** The reel shown above the plan in the video tab; none when not comparing. */
  reelId: string | null;
  set: (reelId: string | null) => void;
}

export const useCompare = create<CompareState>()((set) => ({ reelId: null, set: (reelId) => set({ reelId }) }));

/** "Compare with my plan": the video tab with the reel above the plan. The newest studied reel when none is named. */
export function openCompare(reelId?: string): string | null {
  const reels = comparableReels();
  const reel = reelId ? reels.find((r) => r.id === reelId || r.name === reelId) : reels[0];
  useCompare.getState().set(reel?.id ?? null);
  void openPreview();
  return reel?.id ?? null;
}

export function comparisonFor(reelId: string): { comparison: PacingComparison; reel: ReelPacingInput; item: InspirationItem } | null {
  const item = useInspirationStore.getState().items.find((i) => i.id === reelId);
  if (!item) return null;
  const reel = reelPacingInput(item);
  return { comparison: comparePacing(reel, currentPlaceholderTimeline()), reel, item };
}

export type ProposalInput = Omit<PacingProposal, "status" | "id"> & { id?: string };

/**
 * Put proposals up for the person (from Claude through compare_pacing, or Cobble's own from the numbers). New words
 * that repeat the reel are refused with the words that matched.
 */
export async function proposePacing(reelId: string, given?: readonly ProposalInput[]): Promise<{ ok: true; proposals: PacingProposal[] } | { ok: false; error: string }> {
  const found = comparisonFor(reelId);
  if (!found) return { ok: false, error: "That reel is not on the inspiration board." };
  const state = useProjectStore.getState().project.videoPlan;
  if (!state) return { ok: false, error: "There is no plan to compare yet." };
  const lineIds = new Set(state.plan.lines.map((l) => l.id));
  const list = given ?? pacingProposals(found.comparison, currentPlaceholderTimeline());
  const out: PacingProposal[] = [];
  for (const [i, p] of list.entries()) {
    const change = p.change;
    if (change.kind === "reorder" && (change.lineIds.length !== lineIds.size || !change.lineIds.every((id) => lineIds.has(id)))) return { ok: false, error: `Proposal ${i + 1}: a reorder must name every line once.` };
    if (change.kind !== "reorder" && !lineIds.has(change.lineId)) return { ok: false, error: `Proposal ${i + 1}: there is no line ${change.lineId}.` };
    if (change.kind === "text") {
      const copied = copiesWords(change.text, found.item.transcript ?? "");
      if (copied) return { ok: false, error: `Proposal ${i + 1} repeats the reel's words ("${copied}"). Take its structure, never its words: write it in the person's own words.` };
    }
    const old = quotedEstimate(`${p.title ?? ""} ${p.why ?? ""}`, found.comparison, currentPlaceholderTimeline(), currentEstimatedTimeline());
    if (old) return { ok: false, error: `Proposal ${i + 1} says "${old.said}", which was the estimate from before the script was read out. As spoken, ${old.line} is ${old.now}. Use the spoken numbers in this reply, not ones from earlier replies.` };
    if (!p.title?.trim() || !p.why?.trim()) return { ok: false, error: `Proposal ${i + 1} needs a title and the numbers it is based on (why).` };
    out.push({ id: p.id || `p${i + 1}-${Date.now().toString(36)}`, title: p.title.trim(), why: p.why.trim(), change, status: "open" });
  }
  const pacing: PacingState = { reelId, reelName: found.reel.name, proposals: out, at: Date.now() };
  const result = await runPlanActions("Match its pacing", [planAction("plan/setState", { patch: { pacing } })]);
  return result.success ? { ok: true, proposals: out } : { ok: false, error: result.error?.message ?? "The proposals could not be saved." };
}

const withStatus = (pacing: PacingState, id: string, status: PacingProposal["status"]): PacingState => ({
  ...pacing,
  proposals: pacing.proposals.map((p) => (p.id === id ? { ...p, status } : p)),
});

/** Accept one proposal: its change and its tick, as one undo step. */
export async function acceptProposal(id: string): Promise<{ ok: boolean; error?: string }> {
  const state = useProjectStore.getState().project.videoPlan;
  const proposal = state?.pacing?.proposals.find((p) => p.id === id);
  if (!state?.pacing || !proposal || proposal.status !== "open") return { ok: false, error: "That proposal is not open." };
  const change = proposal.change;
  const step =
    change.kind === "reorder" ? planAction("plan/reorder", { lineIds: change.lineIds })
    : change.kind === "layout" ? planAction("plan/setLayout", { lineId: change.lineId, layout: change.layout, ...(change.shotNote ? { shotNote: change.shotNote } : {}) })
    : planAction("plan/updateLine", { lineId: change.lineId, patch: { text: change.text } });
  const result = await runPlanActions(`Accept: ${proposal.title}`, [step, planAction("plan/setState", { patch: { pacing: withStatus(state.pacing, id, "accepted") } })]);
  return result.success ? { ok: true } : { ok: false, error: result.error?.message ?? "That change could not be made." };
}

export async function declineProposal(id: string): Promise<void> {
  const state = useProjectStore.getState().project.videoPlan;
  if (!state?.pacing) return;
  await runPlanActions("Decline a proposal", [planAction("plan/setState", { patch: { pacing: withStatus(state.pacing, id, "declined") } })]);
}
