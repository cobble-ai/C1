import type { Take } from "@openreel/core";
import { useSourceMonitorStore } from "../../stores/source-monitor-store";
import { openInSourceMonitor } from "../source-monitor-commands";
import type { CommandOutcome } from "../premiere-edit-commands";

/** A little air after the last word, so it is not clipped. */
const TAIL_SECONDS = 0.15;

/** What the viewer showed before a hover preview opened the Source monitor, to go back to when it ends. */
let shownBefore: ReturnType<typeof useSourceMonitorStore.getState>["tab"] | null = null;

/** Show a take in the Source monitor and play just that stretch. The timeline is not touched. */
export function playTake(take: Take): CommandOutcome {
  const before = useSourceMonitorStore.getState().tab;
  const outcome = openInSourceMonitor(take.mediaId, take.start);
  if (outcome.success) {
    if (before !== "source" && shownBefore === null) shownBefore = before;
    useSourceMonitorStore.getState().playRange(take.end + TAIL_SECONDS);
  }
  return outcome;
}

/** Stop the Source monitor's playback (a hover preview ending), and show what the viewer showed before it. */
export function stopTake(): void {
  const monitor = useSourceMonitorStore.getState();
  monitor.stop();
  if (shownBefore !== null && monitor.tab === "source") monitor.setTab(shownBefore);
  shownBefore = null;
}
