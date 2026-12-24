/**
 * Prompt 25: something asked for earlier that had to wait for the cut ("check it when it's done"). When the person
 * makes the cut themselves, the ask is done now, without asking again. When Claude makes it, the build's reply tells it.
 */
import { useProjectStore } from "../stores/project-store";
import { usePanel } from "../agent-bridge/agent-panel";
import { agentReady } from "./script-context";
import { openAsks } from "./standing-asks";

export function doDueAsks(outcome: { ok: boolean }): boolean {
  if (!outcome.ok || !agentReady() || usePanel.getState().running()) return false;
  const due = openAsks(useProjectStore.getState().project.id, "angle", true).due.filter((ask) => ask.when === "cut");
  if (!due.length) return false;
  const what = due.map((ask) => `“${ask.text}”`).join(", ");
  return usePanel.getState().send(`The cut is made. Do what I asked for earlier now: ${what}.`, { context: `Standing asks due now: ${due.map((ask) => ask.id).join(", ")}. Do each without asking whether they still want it, then mark it done with standing_asks done. A check of the cut is review_cut.` });
}
