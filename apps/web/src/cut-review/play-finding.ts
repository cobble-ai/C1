/** Clicking a finding: two seconds before its moment to two seconds after, then the playhead rests on the moment. */
import type { Finding } from "@openreel/core";
import { getPlaybackBridge } from "../bridges/playback-bridge";
import { useTimelineStore } from "../stores/timeline-store";
import { useProjectStore } from "../stores/project-store";
import { contentSeconds } from "./sound";
import { useReview } from "./review-store";

export const EITHER_SIDE = 2;
let stopLast: (() => void) | null = null;

export function playFinding(finding: Finding): void {
  stopLast?.();
  useReview.setState({ selected: finding.id });
  const bridge = getPlaybackBridge();
  const start = Math.max(0, finding.at - EITHER_SIDE);
  const end = Math.min(contentSeconds(useProjectStore.getState().project), finding.at + EITHER_SIDE);
  bridge.pause();
  useTimelineStore.getState().seekTo(start);
  const seeked = bridge.seek(start);
  if (useTimelineStore.getState().playbackLockedReason) return;
  let started = false;
  const finish = () => {
    off();
    if (stopLast === finish) stopLast = null;
  };
  const off = useTimelineStore.subscribe((state) => {
    if (state.playbackState !== "playing") {
      if (started) finish();
      return;
    }
    started = true;
    // The person moved the playhead somewhere else: it is theirs now.
    if (state.playheadPosition < start - 0.5 || state.playheadPosition > end + 0.5) return finish();
    if (state.playheadPosition >= end - 0.03) {
      finish();
      bridge.pause();
      void bridge.seek(finding.at);
      useTimelineStore.getState().seekTo(finding.at);
    }
  });
  stopLast = finish;
  void seeked.then(() => { if (stopLast === finish) bridge.play(); });
}
