/**
 * Prompt 25, part 2: a finding points at a moment of the footage, not at a number of seconds, so its marker, its jump
 * and its trim stay right after an earlier part of the cut is shortened.
 */
import type { Clip, Finding, Project, ReviewLens } from "@openreel/core";

export interface Anchor {
  readonly clipId: string;
  readonly mediaId: string;
  /** Seconds into the file. */
  readonly source: number;
}

const clipsOf = (project: Project): Clip[] =>
  project.timeline.tracks.filter((track) => !track.hidden && (track.type === "video" || track.type === "audio" || track.type === "image")).flatMap((track) => track.clips);

/** The clip under a moment: the speaker's when there is one (it carries the words), else whatever plays there. */
export function anchorAt(project: Project, at: number, side: 1 | -1 = 1): Anchor | null {
  const t = at + side * 0.01;
  const under = clipsOf(project).filter((clip) => clip.startTime <= t && clip.startTime + clip.duration >= t);
  const clip = under.find((item) => item.metadata?.planPart === "speech") ?? under[under.length - 1];
  return clip ? { clipId: clip.id, mediaId: clip.mediaId, source: clip.inPoint + (at - clip.startTime) * (clip.speed || 1) } : null;
}

/** Where that moment is now, or null when it is not in the cut any more. */
export function whereNow(project: Project, anchor: Anchor): number | null {
  const holds = (clip: Clip) => clip.mediaId === anchor.mediaId && anchor.source >= clip.inPoint - 0.06 && anchor.source <= clip.outPoint + 0.06;
  const clips = clipsOf(project);
  const clip = clips.find((item) => item.id === anchor.clipId && holds(item)) ?? clips.find(holds);
  if (!clip) return null;
  return Math.max(clip.startTime, Math.min(clip.startTime + clip.duration, clip.startTime + (anchor.source - clip.inPoint) / (clip.speed || 1)));
}

export interface FindingAnchors {
  readonly at: Anchor | null;
  readonly end?: Anchor | null;
  readonly trimStart?: Anchor | null;
  readonly trimEnd?: Anchor | null;
}

export function anchorsOf(project: Project, finding: Finding): FindingAnchors {
  return {
    at: anchorAt(project, finding.at),
    ...(finding.end === undefined ? {} : { end: anchorAt(project, finding.end, -1) }),
    ...(finding.fix?.kind === "trim" ? { trimStart: anchorAt(project, finding.fix.start), trimEnd: anchorAt(project, finding.fix.end, -1) } : {}),
  };
}

/** The finding with its times as they are now; null when its moment is gone. */
export function placed(project: Project, finding: Finding, anchors: FindingAnchors | undefined): Finding | null {
  if (!anchors?.at) return finding;
  const at = whereNow(project, anchors.at);
  if (at === null) return null;
  const end = anchors.end ? whereNow(project, anchors.end) : null;
  let fix = finding.fix;
  if (fix?.kind === "trim" && anchors.trimStart && anchors.trimEnd) {
    const [from, to] = [whereNow(project, anchors.trimStart), whereNow(project, anchors.trimEnd)];
    // Longer than it was: something was put in between, and that is not the silence to cut.
    if (from === null || to === null || to - from < 0.05 || to - from > fix.end - fix.start + 0.1) return null;
    fix = { kind: "trim", start: from, end: to };
  }
  const { end: _old, ...rest } = finding;
  return { ...rest, at, ...(end !== null && end > at ? { end } : {}), ...(fix ? { fix } : {}) };
}

/** What the review looked at: when this differs, the cut changed since. */
export function cutStamp(project: Project, lens: ReviewLens): string {
  // A change of volume is only the sound's business: what is seen and said, and when, stays the same.
  const heard = lens === "sound";
  const parts = project.timeline.tracks.map((track) => [track.hidden, track.muted, track.clips.map((clip) => [clip.mediaId, clip.startTime, clip.duration, clip.inPoint, clip.speed, clip.transform?.scale, clip.transform?.position, ...(heard ? [clip.volume, clip.audioEffects?.length, clip.automation?.volume?.length, (clip.metadata?.liveDucking as { amountDb?: number } | undefined)?.amountDb] : [])])]);
  const text = JSON.stringify([parts, (project.timeline.subtitles ?? []).map((cue) => [cue.text, cue.startTime, cue.endTime, cue.style?.position]), ...(heard ? [] : [(project.codeOverlays ?? []).map((item) => [item.start, item.duration, item.code.length, item.params])])], (_key, value: unknown) => (typeof value === "number" ? Math.round(value * 1000) / 1000 : value));
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}-${hash.toString(36)}`;
}
