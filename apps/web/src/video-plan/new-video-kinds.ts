/**
 * The kind of each clip on the New video screen (Talking, B-roll or Screen), worked out by the core rule
 * (`classifyClip`) and changed by a click. A kind the person set is theirs and is never replaced by the rule; the
 * rule's answer is worked out again whenever a transcript arrives, because speech coverage is only known then.
 */
import { useEffect, useMemo, useState } from "react";
import { classifyClip, type ClipKind, type MediaItem, type MediaKindTag, type ProjectVideoPlan } from "@openreel/core";
import { hasSound } from "../services/auto-transcribe";
import { useSourceTranscripts, type SourceTranscriptEntry } from "../stores/source-transcript-store";
import { clipLook, type ClipLook } from "./new-video-looks";

/** The words of a clip, or undefined while they are not known yet. A clip whose transcription ended with no speech has none. */
export function wordsOf(entry: SourceTranscriptEntry | undefined): { start: number; end: number }[] | undefined {
  if (!entry) return undefined;
  if (entry.status === "ready") return entry.transcript?.words ?? [];
  if (entry.status === "error" || entry.status === "offline") return [];
  return undefined;
}

/** The kind for one clip, or null while it cannot be decided. */
export function kindFor(item: MediaItem, entry: SourceTranscriptEntry | undefined, look: ClipLook | undefined): MediaKindTag | null {
  if (!look) return null;
  const sound = hasSound(item);
  return classifyClip({
    name: item.name,
    duration: item.metadata.duration ?? 0,
    hasSound: sound,
    words: sound ? wordsOf(entry) : [],
    recordedAsScreen: item.metadata.recordedTake === "screen",
    hasCameraInfo: look.hasCameraInfo,
    frameLooksLikeUi: look.frameLooksLikeUi,
  });
}

export interface ClipKinds {
  /** Per media id: the tag, or null while it is being checked. */
  readonly kinds: Readonly<Record<string, MediaKindTag | null>>;
  /** The person's click: this clip is now this kind, for good. */
  readonly retag: (mediaId: string, kind: ClipKind) => void;
}

export function useClipKinds(items: readonly MediaItem[], stored: ProjectVideoPlan["mediaKinds"] | undefined): ClipKinds {
  const entries = useSourceTranscripts((s) => s.entries);
  const [looks, setLooks] = useState<Record<string, ClipLook>>({});
  const [chosen, setChosen] = useState<Record<string, MediaKindTag>>({});

  useEffect(() => {
    let live = true;
    for (const item of items) {
      if (looks[item.id]) continue;
      void clipLook(item).then((look) => {
        if (live) setLooks((known) => (known[item.id] ? known : { ...known, [item.id]: look }));
      });
    }
    return () => {
      live = false;
    };
  }, [items, looks]);

  const kinds = useMemo(() => {
    const out: Record<string, MediaKindTag | null> = {};
    for (const item of items) {
      const person = chosen[item.id] ?? (stored?.[item.id]?.chosenBy === "person" ? stored[item.id] : undefined);
      out[item.id] = person ?? kindFor(item, entries[item.id], looks[item.id]);
    }
    return out;
  }, [items, entries, looks, chosen, stored]);

  const retag = (mediaId: string, kind: ClipKind) =>
    setChosen((known) => ({ ...known, [mediaId]: { kind, chosenBy: "person", reason: "You chose this." } }));

  return { kinds, retag };
}
