import { useRef, useSyncExternalStore } from "react";
import { getMemoryGovernor, type MemoryPolicy } from "@openreel/core";

/** The memory governor's current policy; re-renders when the pressure level changes. */
export function useMemoryPolicy(): MemoryPolicy {
  return useSyncExternalStore(
    (onChange) => getMemoryGovernor().subscribe(onChange),
    () => getMemoryGovernor().policy,
    () => getMemoryGovernor().policy,
  );
}

/**
 * The preview's scale while it plays: it may get smaller, never larger again until it stops. A new size starts the
 * playback again, which closes its decoders; if closing them is what makes memory fine, a scale that went back up
 * would start it again, open them again, and so on: a black picture and a time that stands still.
 */
export function steadyScale(held: number | null, scale: number, playing: boolean): number {
  return playing && held !== null ? Math.min(held, scale) : scale;
}

export function useSteadyPreviewScale(scale: number, playing: boolean): number {
  const held = useRef<number | null>(null);
  const next = steadyScale(held.current, scale, playing);
  held.current = playing ? next : null;
  return next;
}
