/**
 * plan_check for the agent: the plan check (core compareCutToPlan, through video-plan/plan-check-store.ts) in words.
 * Read-only: it never changes the timeline or the plan.
 */
import { checkSummaryText, lineLabels, type CheckItem } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { recheckPlan } from "../video-plan/plan-check-store";
import type { AgentResult } from "./session";
import { offScreen } from "./version-timeline";

export const CHECK_TOOLS = new Set(["plan_check"]);

const fail = (text: string): AgentResult => ({ text, isError: true });
const secs = (value?: number) => (value === undefined ? "" : `${value.toFixed(2)} s`);

/** What would follow the plan for an item, as a call the agent can make once the person says so. */
function follow(item: CheckItem): string {
  switch (item.kind) {
    case "missing":
      if (item.params.left) return `it was taken out of the cut, so take it out of the plan too (plan_remove_line), or put it back (build_cut_for_line lineId ${item.lineId})`;
      return `put a clip on it (plan_choose_clip, then build_cut_for_line lineId ${item.lineId}) or take it out of the plan (plan_remove_line)`;
    case "layout":
    case "text":
    case "clip":
      return `the plan's version: build_cut_for_line lineId ${item.lineId} (re-cuts this line only)`;
    case "order":
      return "the person moves it back by hand, or keeps it";
    case "auto-change":
      return `undo it: build_cut_for_line lineId ${item.lineId} undoChangeId ${item.autoChangeId}`;
    case "decision":
      return `answer it: build_cut_for_line lineId ${item.lineId} decisionId ${item.decisionId} answer one of ${(item.options ?? []).map((o) => `${o.id} (${o.label}${o.recommended ? ", recommended" : ""})`).join(", ")}`;
    default:
      return "";
  }
}

const KIND: Record<CheckItem["kind"], string> = {
  missing: "Missing",
  layout: "Layout differs",
  clip: "Different clip",
  text: "Text not heard",
  order: "Order differs",
  "auto-change": "Changed by Cobble",
  decision: "Question from the build",
};

export async function handleCheckTool(tool: string): Promise<AgentResult> {
  if (tool === "plan_check") return planCheck();
  return fail(`Not done. Unknown tool ${tool}.`);
}

function planCheck(): AgentResult {
  const { project, hasOpenProject } = useProjectStore.getState();
  if (!hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  if (offScreen()) return fail("Not done. The check reads the version on screen. Bring that version to the front with switch_version, or leave versionId out.");
  const state = project.videoPlan;
  if (!state) return fail("Not done. This project has no video plan, so there is nothing to check against. Without a plan, cut as usual.");
  const check = recheckPlan();
  if (!check.summary) return fail("Not done. The check could not run. Try again.");
  const labels = lineLabels(state.plan.lines);
  const nameOf = (id?: string) => {
    const label = labels[state.plan.lines.findIndex((line) => line.id === id)];
    return label === "Hook" ? "the hook" : label === "End" ? "the end" : label ? `line ${label}` : "";
  };
  const open = check.items.filter((item) => item.state === "open");
  const info = check.items.filter((item) => item.state === "info");
  const kept = check.items.filter((item) => item.state === "kept" && item.kind !== "auto-change");
  const row = (item: CheckItem) =>
    `- ${KIND[item.kind]}${item.lineId ? `, ${nameOf(item.lineId)} (${item.lineId}${item.start !== undefined ? `, ${secs(item.start)}–${secs(item.end)}` : ""})` : ""}. Plan: ${item.plan} Cut: ${item.cut}${follow(item) ? ` To follow the plan: ${follow(item)}.` : ""}`;
  const marks = check.lines.map((line) => `${nameOf(line.lineId)} ${line.mark === "match" ? "✓" : line.mark === "differs" ? "!" : "–"}`).join(", ");
  return {
    text: [
      checkSummaryText(check.summary),
      `Lines: ${marks}.`,
      open.length ? `Open (${open.length}):\n${open.map(row).join("\n")}` : "Nothing open.",
      info.length ? `Info only, nothing to do (the person chose these):\n${info.map(row).join("\n")}` : "",
      kept.length ? `Kept as cut by the person: ${kept.map((item) => `${KIND[item.kind].toLowerCase()} on ${nameOf(item.lineId)}`).join(", ")}.` : "",
      check.changed.length ? `The plan changed since the cut was built on: ${check.changed.map(nameOf).join(", ")} (build_cut_for_line re-cuts one).` : "",
      "Report the first line to the person as it is. Do not act on an item unless they ask; they choose in Cut vs your plan (Check against plan in the top bar).",
    ].filter(Boolean).join("\n"),
  };
}
