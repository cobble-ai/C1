/** Made clips that stand in for a plan line's graphic shot (prompt 27): where they go when the cut is built. */
import { STILL_TO_FILM, type BuildCutResult, type CodeOverlay, type Project, type ProjectVideoPlan } from "@openreel/core";

/** Seconds kept for each line whose graphic is made, so the build leaves room for it even without a clip. */
export function madeLengths(state: ProjectVideoPlan, cards: readonly { lineId: string; seconds: number }[]): Record<string, number> {
  return Object.fromEntries(cards.filter((card) => state.made?.[card.lineId]).map((card) => [card.lineId, card.seconds]));
}

/** The overlays after a build, and the "Still to film" markers a made graphic fills. */
export function placeMade(project: Project, state: ProjectVideoPlan, result: Pick<BuildCutResult, "lines" | "range">, onlyLineId?: string): { overlays: CodeOverlay[]; markerIds: string[]; changed: boolean } {
  const made = state.made ?? {};
  const before = project.codeOverlays ?? [];
  const delta = onlyLineId ? result.range.newEnd - result.range.oldEnd : 0;
  const kept = before
    .filter((item) => (onlyLineId ? item.made?.lineId !== onlyLineId : !item.made?.lineId))
    .map((item) => (Math.abs(delta) > 1e-6 && item.start >= result.range.oldEnd - 1e-6 ? { ...item, start: Math.max(0, item.start + delta) } : item));
  const markerIds: string[] = [];
  const placed = result.lines.flatMap((line) => {
    const spec = made[line.lineId];
    if (!spec || line.end - line.start < 0.1) return [];
    if (line.stillToFilm) markerIds.push(...(project.timeline.markers ?? []).filter((marker) => marker.label.startsWith(STILL_TO_FILM) && Math.abs(marker.time - line.start) < 1e-3).map((marker) => marker.id));
    return [{ ...spec, start: line.start, duration: line.end - line.start }];
  });
  const overlays = [...kept, ...placed];
  return { overlays, markerIds, changed: JSON.stringify(overlays) !== JSON.stringify(before) };
}
