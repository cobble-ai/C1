import type { TakeBoardResult } from "@openreel/core";
import { useProjectStore } from "../../stores/project-store";
import { getTakesStore } from "../../stores/takes-store";

/**
 * For the agent bridge: undo the agent's newest take change in the open project. It refuses (`reason: "manual"`) when
 * the newest change was made by hand, so a manual take choice or line order is never reverted here.
 */
export function undoAgentTakeChange(): Promise<TakeBoardResult> {
  return getTakesStore().getState().undoAgentChange(useProjectStore.getState().project.id);
}
