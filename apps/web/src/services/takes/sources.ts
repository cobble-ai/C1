import type { MediaItem, TakeSource } from "@openreel/core";
import type { SourceTranscriptEntry } from "../../stores/source-transcript-store";

/** The transcribed video and audio of a project, in media library order. */
export function takeSourcesOf(
  items: readonly MediaItem[],
  entries: Readonly<Record<string, SourceTranscriptEntry>>,
): TakeSource[] {
  return items.flatMap((media) => {
    const entry = entries[media.id];
    if (media.type === "image" || entry?.status !== "ready" || !entry.mediaHash || !entry.transcript) return [];
    return [
      {
        mediaId: media.id,
        mediaHash: entry.mediaHash,
        mediaName: media.name,
        duration: media.metadata.duration,
        words: entry.transcript.words,
      },
    ];
  });
}
