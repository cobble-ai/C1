/**
 * What New video says while Cobble listens (prompt 29): how many clips are heard, and how long is left, from the rate
 * measured here. A stranger watched ten minutes of "Listening… 2 of 9" and thought it had stopped.
 */
import { useEffect, useRef, useState } from "react";
import type { MediaItem } from "@openreel/core";
import type { SourceTranscriptEntry } from "../../../stores/source-transcript-store";
import { hasSound } from "../../../services/auto-transcribe";
import { RateMeter } from "../../../services/source-transcripts/progress-words";

type Entries = Readonly<Record<string, SourceTranscriptEntry | undefined>>;
type Clip = Pick<MediaItem, "id" | "type" | "metadata" | "isPlaceholder">;

const GIVEN_UP = new Set(["error", "offline"]);

/** Seconds of sound heard so far, and in all. A clip that failed is not waited for, so it counts as done. */
export function soundHeard(items: readonly Clip[], entries: Entries): { heard: number; total: number } {
  let heard = 0;
  let total = 0;
  for (const item of items) {
    if (!hasSound(item as MediaItem)) continue;
    const seconds = item.metadata.duration ?? 0;
    const entry = entries[item.id];
    total += seconds;
    if (entry?.status === "ready" || GIVEN_UP.has(entry?.status ?? "")) heard += seconds;
    else if (entry?.status === "transcribing") heard += seconds * Math.min(1, Math.max(0, entry.progress ?? 0));
  }
  return { heard, total };
}

/** The one-time download, when that is what a clip is waiting for: megabytes so far, and in all. */
export function modelDownload(entries: Entries): { done: number; total: number } | null {
  for (const entry of Object.values(entries)) {
    if (entry?.status !== "transcribing") continue;
    const found = /speech model[^:]*: (\d+) of (\d+) MB/.exec(entry.message ?? "");
    if (found) return { done: Number(found[1]), total: Number(found[2]) };
  }
  return null;
}

const TICK_MS = 2_000;

/** Minutes left, rounded up (0: under half a minute), or null until enough has been heard to go by. */
export function useListeningLeft(items: readonly Clip[], entries: Entries, listening: boolean): number | null {
  const meter = useRef(new RateMeter(90_000, 10_000));
  const now = useRef({ items, entries });
  now.current = { items, entries };
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!listening) return;
    const look = () => {
      const { items, entries } = now.current;
      if (modelDownload(entries)) return;
      const { heard, total } = soundHeard(items, entries);
      meter.current.add(heard, Date.now());
      const seconds = meter.current.remaining(total);
      setLeft(seconds === null ? null : seconds < 30 ? 0 : Math.ceil(seconds / 60));
    };
    look();
    const timer = window.setInterval(look, TICK_MS);
    return () => { window.clearInterval(timer); meter.current.reset(); setLeft(null); };
  }, [listening]);
  return left;
}
