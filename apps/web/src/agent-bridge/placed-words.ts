import type { Project } from "@openreel/core";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";

/** Transcript words that sit inside a clip on the timeline, in timeline seconds. */
export function placedTranscriptWords(project: Project): Array<{ text: string; start: number; end: number }> {
  const entries = getSourceTranscriptStore().getState().entries;
  const placed: Array<{ text: string; start: number; end: number }> = [];
  for (const item of project.mediaLibrary.items) {
    for (const word of entries[item.id]?.transcript?.words ?? []) {
      const clip = project.timeline.tracks.flatMap((track) => track.clips).find((candidate) => {
        if (candidate.mediaId !== item.id) return false;
        return word.start >= candidate.inPoint - 0.01 && word.end <= candidate.outPoint + 0.01;
      });
      if (!clip || !word.text.trim()) continue;
      const speed = clip.speed || 1;
      placed.push({
        text: word.text,
        start: clip.startTime + (word.start - clip.inPoint) / speed,
        end: clip.startTime + (word.end - clip.inPoint) / speed,
      });
    }
  }
  return placed;
}
