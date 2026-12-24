/**
 * Prompt 25, part 1a in the app: the real cut's shape, read from the timeline (never from the plan's intentions), and
 * its comparison with a studied reel.
 */
import {
  compareCut,
  lineLabels,
  PLAN_LINE_META_KEY,
  readLayoutFromTracks,
  type ClipKind,
  type CutComparison,
  type CutInput,
  type LayoutSize,
  type Project,
  type ReelShapeInput,
} from "@openreel/core";
import type { InspirationItem } from "../stores/inspiration-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { cutWords } from "../agent-bridge/style-cut";
import { comparableReels, reelPacingInput } from "../video-plan/pacing";
import { contentSeconds } from "./sound";

function kindsOf(project: Project): Record<string, ClipKind> {
  const chosen = project.videoPlan?.mediaKinds ?? {};
  const entries = getSourceTranscriptStore().getState().entries;
  return Object.fromEntries(project.mediaLibrary.items.map((item) => [item.id, chosen[item.id]?.kind ?? ((entries[item.id]?.transcript?.words?.length ?? 0) >= 2 ? "talking" : "broll")]));
}

/** What a viewer sees at a moment: which picture, in which layout, and where in its file. */
function pictureAt(project: Project, kinds: Record<string, ClipKind>, sizes: Record<string, LayoutSize>, at: number) {
  const canvas = { width: project.settings.width, height: project.settings.height };
  const read = readLayoutFromTracks({ tracks: project.timeline.tracks, start: at, end: at, canvas, sizes, kinds });
  const covered = read.layout === "screen-only" || read.layout === "broll-over-voice";
  const clips = project.timeline.tracks.flatMap((track) => track.clips);
  const shown = (covered ? [read.pictureClipId] : [read.speakerClipId, read.pictureClipId]).flatMap((id) => clips.filter((clip) => clip.id === id));
  return { layout: read.layout, covered, media: shown.map((clip) => clip.mediaId).join("+"), source: shown[0] ? shown[0].inPoint + (at - shown[0].startTime) * (shown[0].speed || 1) : 0 };
}

export function readCut(project: Project): CutInput {
  const seconds = contentSeconds(project);
  const kinds = kindsOf(project);
  const sizes = Object.fromEntries(project.mediaLibrary.items.map((item) => [item.id, { width: item.metadata.width ?? 0, height: item.metadata.height ?? 0 }]));
  const pictures = project.timeline.tracks.filter((track) => !track.hidden && (track.type === "video" || track.type === "image")).flatMap((track) => track.clips);
  const edges = [...new Set(pictures.flatMap((clip) => [clip.startTime, clip.startTime + clip.duration]).map((t) => Math.round(t * 1000) / 1000))].filter((t) => t > 0.1 && t < seconds - 0.1).sort((a, b) => a - b);
  const cuts: number[] = [];
  for (const edge of edges) {
    const before = pictureAt(project, kinds, sizes, edge - 0.02);
    const after = pictureAt(project, kinds, sizes, edge + 0.02);
    // A trimmed pause in one shot is a jump of a moment, not a new shot: half a second or more is.
    const changed = before.layout !== after.layout || before.media !== after.media || Math.abs(after.source - before.source - 0.04) >= 0.5;
    if (changed && edge - (cuts[cuts.length - 1] ?? -1) > 0.1) cuts.push(edge);
  }
  const marks = [0, ...edges, seconds];
  const broll = marks.slice(1).flatMap((end, i) => (end - marks[i] > 0.05 && pictureAt(project, kinds, sizes, (marks[i] + end) / 2).covered ? [{ start: marks[i], end }] : []));
  const words = [...cutWords(project)].sort((a, b) => a.start - b.start);

  // The hook and the payoff: the plan's own lines where they ended up in the cut; without a plan, its first and last sentence.
  const lines = project.videoPlan?.plan.lines ?? [];
  const labels = lineLabels(lines);
  const span = (id?: string) => {
    const clips = project.timeline.tracks.flatMap((track) => track.clips).filter((clip) => id && clip.metadata?.[PLAN_LINE_META_KEY] === id && clip.metadata?.planPart !== "picture");
    return clips.length ? { start: Math.min(...clips.map((c) => c.startTime)), end: Math.max(...clips.map((c) => c.startTime + c.duration)) } : null;
  };
  const hook = span(lines[labels.indexOf("Hook")]?.id);
  const last = span(lines[lines.length - 1]?.id);
  const stops = words.flatMap((word, i) => (/[.!?]$/.test(word.text.trim()) || (words[i + 1] && words[i + 1].start - word.end > 0.7) ? [i] : []));
  const lastStart = words.length ? words[(stops.filter((i) => i < words.length - 1).pop() ?? -1) + 1] : undefined;
  const spokenIn = hook ? words.filter((w) => w.start < hook.end - 0.05) : [];
  return {
    seconds,
    cuts,
    words,
    hookEnd: hook ? spokenIn[spokenIn.length - 1]?.end ?? hook.end : words.length ? words[stops[0] ?? words.length - 1].end : null,
    payoffAt: last?.start ?? lastStart?.start ?? null,
    broll: pictures.length ? broll : null,
    captions: (project.timeline.subtitles ?? []).filter((cue) => cue.text.trim()).map((cue) => ({
      start: cue.startTime,
      words: cue.words?.filter((w) => w.text.trim()).length || cue.text.trim().split(/\s+/).length,
      place: cue.style?.position === "top" ? "top" : cue.style?.position === "center" ? "middle" : "bottom",
    })),
  };
}

export function reelInput(item: InspirationItem): ReelShapeInput {
  return { pacing: reelPacingInput(item), wordsPerMinute: item.card?.wordsPerMinute ?? null, speechStart: item.card?.speechStart ?? null, broll: item.card?.broll ?? null, captions: item.card?.captions ?? "" };
}

/** The studied reel to compare with: the one picked, else the newest. */
export function reelFor(id: string | null | undefined): InspirationItem | null {
  const reels = comparableReels();
  return reels.find((reel) => reel.id === id) ?? reels[0] ?? null;
}

export function compareWithReel(project: Project, item: InspirationItem): { comparison: CutComparison; cut: CutInput } {
  const cut = readCut(project);
  return { comparison: compareCut(reelInput(item), cut), cut };
}
