import type { Project } from "@openreel/core";
import { baselineKey, useStyleStore, type NamedStyle } from "../stores/style-store";
import { changesBetween, measureCut, refinedValues, type CutMeasure, type StyleChange, type TimedWord } from "../services/style/style-profile";
import { placedTranscriptWords } from "./placed-words";
import { theCut } from "./version-timeline";

/** The words of the cut in timeline time: the caption words when there are captions, otherwise the transcript words inside the clips. */
export function cutWords(project: Project): TimedWord[] {
  const fromCaptions = (project.timeline.subtitles ?? []).flatMap((cue) =>
    cue.words?.length ? cue.words.map((word) => ({ text: word.text, start: word.startTime, end: word.endTime })) : [],
  );
  return fromCaptions.length ? fromCaptions : placedTranscriptWords(project);
}

function wordCount(text: string, timed: number): number {
  return timed || (text.trim() ? text.trim().split(/\s+/).length : 0);
}

/** What the cut in front says about its maker's style, or null when nothing is open. */
export function measureTheCut(): CutMeasure | null {
  const store = theCut();
  if (!store.hasOpenProject) return null;
  const project = store.project;
  const full = store.getFullProject();
  const textClips = project.textClips?.length ? project.textClips : full.textClips ?? [];
  const tracks = project.timeline.tracks;
  const videoStarts = tracks.filter((track) => track.type === "video").flatMap((track) => track.clips.map((clip) => clip.startTime));
  const ends = tracks.flatMap((track) => track.clips.map((clip) => clip.startTime + clip.duration));
  const seconds = Math.max(project.timeline.duration ?? 0, ...ends);
  const opening = [...textClips].filter((clip) => clip.startTime < 1).sort((a, b) => a.startTime - b.startTime)[0];
  return measureCut({
    clipStarts: videoStarts,
    seconds,
    words: cutWords(project),
    captions: (project.timeline.subtitles ?? []).map((cue) => ({
      text: cue.text,
      wordCount: wordCount(cue.text, (cue.words ?? []).filter((word) => word.text.trim()).length),
      style: cue.style,
    })),
    openingTitle: opening?.text,
    frameHeight: project.settings.height,
  });
}

/** The cut a call works on, which is the one in front unless the call named another version. */
function keyOfFront(): string {
  const cut = theCut();
  return baselineKey(cut.project.id, cut.versionId);
}

/** Remember how the cut in front looks now, so a later refine can tell what the person changed by hand. */
export function markFirstCut(styleId: string | null): CutMeasure | null {
  const measure = measureTheCut();
  if (!measure) return null;
  useStyleStore.getState().setBaseline(keyOfFront(), { at: Date.now(), styleId, measure });
  return measure;
}

export type Refinement = { error: string } | { changes: StyleChange[]; style: NamedStyle };

/** Take what the person changed by hand since the last first cut into a style, and say what changed. */
export function refineStyle(style: NamedStyle): Refinement {
  const baseline = useStyleStore.getState().baselines[keyOfFront()];
  if (!baseline) return { error: "There is no first cut to compare with yet. Make a first cut, or say that it is done, and then edit it by hand." };
  const now = measureTheCut();
  if (!now) return { error: "Open a project first." };
  const changes = changesBetween(baseline.measure, now);
  if (!changes.length) return { changes, style };
  const store = useStyleStore.getState();
  const result = store.setValues(style.id, refinedValues(style.values, changes), Object.fromEntries(changes.map((change) => [change.key, "from-cut" as const])));
  if ("error" in result) return result;
  // What was just taken in is the new starting point.
  store.setBaseline(keyOfFront(), { ...baseline, at: Date.now(), measure: now });
  return { changes, style: result.style };
}
