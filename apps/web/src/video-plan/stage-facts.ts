/** What projectStage needs, read from a saved project (Home) or from the open one (the path bar, the end screen). */
import { useMemo, useSyncExternalStore } from "react";
import { PLAN_LINE_META_KEY, type Project } from "@openreel/core";
import { usePlanCheck } from "./plan-check-store";
import type { SavedProject } from "../services/projects";
import { allJourneys, journeyOf, subscribeJourney, type Journey } from "../services/journey";
import { useProjectStore } from "../stores/project-store";
import type { StageFacts } from "./project-stage";

export function savedFacts(project: SavedProject, journey: Journey = journeyOf(project.id)): StageFacts {
  // Saves made before the cut counts were recorded: a timeline with a length has clips on it.
  const timelineClips = project.timelineClips ?? ((project.duration ?? 0) > 0 ? 1 : 0);
  return {
    lines: project.planLines ?? 0,
    clips: project.clipCount ?? 0,
    matched: project.matched ?? 0,
    tagged: project.tagged ?? 0,
    timelineClips,
    openChecks: 0,
    exported: Boolean(journey.exports?.length),
    scriptDone: Boolean(journey.scriptDoneAt),
    start: journey.start,
  };
}

export function projectFacts(project: Project, journey: Journey = journeyOf(project.id), openChecks = 0): StageFacts {
  const clips = project.timeline.tracks.flatMap((track) => track.clips);
  return {
    lines: project.videoPlan?.plan.lines.length ?? 0,
    clips: project.mediaLibrary.items.filter((item) => !item.isPlaceholder).length,
    matched: (project.videoPlan?.matches ?? []).filter((match) => match.status !== "missing").length,
    tagged: clips.filter((clip) => typeof clip.metadata?.[PLAN_LINE_META_KEY] === "string").length,
    timelineClips: clips.length,
    openChecks,
    exported: Boolean(journey.exports?.length),
    scriptDone: Boolean(journey.scriptDoneAt),
    start: journey.start,
  };
}

/** Changes whenever a journey is written (stable between writes, as useSyncExternalStore needs). */
let snapshot = "";
const journeysSnapshot = () => {
  const next = JSON.stringify(allJourneys());
  if (next !== snapshot) snapshot = next;
  return snapshot;
};

export function useJourneys(): string {
  return useSyncExternalStore(subscribeJourney, journeysSnapshot, journeysSnapshot);
}

/** The open project's facts, with the plan check's open items (the editor keeps that check running). */
export function useOpenProjectFacts(): StageFacts {
  const project = useProjectStore((s) => s.project);
  const open = usePlanCheck((s) => (s.projectId === project.id ? s.summary?.open ?? 0 : 0));
  const journeys = useJourneys();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => projectFacts(project, journeyOf(project.id), open), [project, open, journeys]);
}
