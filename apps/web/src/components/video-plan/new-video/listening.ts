/**
 * What New video says while Cobble listens (prompt 29): how many clips are heard, and how long is left, from the rate
 * measured here. A stranger watched ten minutes of "Listening… 2 of 9" and thought it had stopped.
 */
import { useEffect, useRef, useState } from "react";
import type { MediaItem } from "@openreel/core";
import type { SourceTranscriptEntry } from "../../../stores/source-transcript-store";
import { hasSound } from "../../../services/auto-transcribe";

type Entries = Readonly<Record<string, SourceTranscriptEntry | undefined>>;
type Clip = Pick<MediaItem, "id" | "type" | "metadata" | "isPlaceholder">;

const GIVEN_UP = new Set(["error", "offline"]);

/** The listener takes a clip half a minute at a time, so a 5-second clip costs as much as a 30-second one. */
const cost = (seconds: number) => Math.max(1, Math.ceil(seconds / 30)) * 30;

/** Work done so far, and in all, in seconds of listening. A clip that failed is not waited for, so it counts as done. */
export function soundHeard(items: readonly Clip[], entries: Entries): { heard: number; total: number } {
  let heard = 0;
  let total = 0;
  for (const item of items) {
    if (!hasSound(item as MediaItem)) continue;
    const seconds = cost(item.metadata.duration ?? 0);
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
    const found = /^(?:Getting the speech model ready|Loading [^:]+): (\d+) of (\d+) MB/.exec(entry.message ?? "");
    if (found) return { done: Number(found[1]), total: Number(found[2]) };
  }
  return null;
}

const TICK_MS = 2_000;

/** Long enough, and enough of the sound, that the pace so far says something about the rest. */
const ENOUGH_MS = 20_000;
const ENOUGH_SHARE = 0.15;
const EARLY_SHARE = 0.4;
const EARLY_MARGIN = 1.5;

/**
 * Minutes left, rounded up (0: under half a minute), or null while there is too little to go by. The pace is the whole
 * wait's: sound is heard a stretch at a time, so the last few seconds say 200 minutes one moment and 2 the next (a
 * stranger saw both).
 */
export function minutesLeft({ since, heard, total, ms }: { /** Seconds already heard when the wait began. */ since: number; heard: number; total: number; ms: number }): number | null {
  const done = heard - since;
  const all = total - since;
  if (all <= 0 || ms < ENOUGH_MS || done < all * ENOUGH_SHARE) return null;
  // The first clips are heard while the rest are still being read, so an early pace runs hopeful: a stranger's wait went
  // from 2 minutes to 3. Better to come in under than to go up.
  const early = done < all * EARLY_SHARE ? EARLY_MARGIN : 1;
  const seconds = (((total - heard) * ms) / done / 1000) * early;
  return seconds < 30 ? 0 : Math.ceil(seconds / 60);
}

export function useListeningLeft(items: readonly Clip[], entries: Entries, listening: boolean): number | null {
  const began = useRef<{ at: number; heard: number } | null>(null);
  const now = useRef({ items, entries });
  now.current = { items, entries };
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!listening) return;
    const look = () => {
      const { items, entries } = now.current;
      // The one-time download is its own wait, with its own line.
      if (modelDownload(entries)) { began.current = null; return; }
      const { heard, total } = soundHeard(items, entries);
      began.current ??= { at: Date.now(), heard };
      setLeft(minutesLeft({ since: began.current.heard, heard, total, ms: Date.now() - began.current.at }));
    };
    look();
    const timer = window.setInterval(look, TICK_MS);
    return () => { window.clearInterval(timer); began.current = null; setLeft(null); };
  }, [listening]);
  return left;
}
