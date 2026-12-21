/**
 * Ready to edit (prompt 20, part 6): the one way out of planning. Three states: no plan yet (ask before leaving),
 * gaps left (ask, with Fill it first), or ready (the one orange action). Clicking goes to New video with the plan
 * attached, as "I've filmed it" does. An empty line counts as a gap: it has nothing to say yet.
 */
import { openGapCount, type PlanLine } from "@openreel/core";

export type ReadyToEdit = { state: "no-plan" } | { state: "gaps"; gaps: number } | { state: "ready" };

export function readyToEditState(lines: readonly PlanLine[]): ReadyToEdit {
  const written = lines.filter((line) => line.text.trim().length > 0);
  if (!written.length) return { state: "no-plan" };
  const gaps = openGapCount(lines) + (lines.length - written.length);
  return gaps ? { state: "gaps", gaps } : { state: "ready" };
}
