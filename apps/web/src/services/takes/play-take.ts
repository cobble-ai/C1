import type { Take } from "@openreel/core";
import { useSourceMonitorStore } from "../../stores/source-monitor-store";
import { openInSourceMonitor } from "../source-monitor-commands";
import type { CommandOutcome } from "../premiere-edit-commands";

/** A little air after the last word, so it is not clipped. */
const TAIL_SECONDS = 0.15;

/** Show a take in the Source monitor and play just that stretch. The timeline is not touched. */
export function playTake(take: Take): CommandOutcome {
  const outcome = openInSourceMonitor(take.mediaId, take.start);
  if (outcome.success) useSourceMonitorStore.getState().playRange(take.end + TAIL_SECONDS);
  return outcome;
}

/** Stop the Source monitor's playback (a hover preview ending). */
export function stopTake(): void {
  useSourceMonitorStore.getState().stop();
}
