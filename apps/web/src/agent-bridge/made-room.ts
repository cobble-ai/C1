/** Room in the cut for a made clip (prompt 29): the stretches with no other graphic on them, and what a graphic would hide. */
import { stillFor, TASTE, type CodeOverlay, type Project } from "@openreel/core";
import { overlap, type Box } from "../services/faces/face-boxes";
import { facesOver, momentsOver, pictureBoxesAt } from "../services/faces/faces-over";
import { drawnBox, frameOf, madeClips, overlapping, takesOver, type MadeReading } from "./made-clips";
import { secs } from "./session";

export interface Stretch { readonly start: number; readonly end: number }
/** Graphics this close in time meet: one fades out while the other arrives. */
const APART = 0.1;

const cutEnd = (project: Project) => Math.max(0, ...project.timeline.tracks.filter((track) => !track.hidden).flatMap((track) => track.clips.map((clip) => clip.startTime + clip.duration)));

/** Everything between 0 and `end` that none of these cover. */
export function gapsBetween(taken: readonly Stretch[], end: number): Stretch[] {
  const out: Stretch[] = [];
  let at = 0;
  for (const next of [...taken].sort((a, b) => a.start - b.start)) {
    if (next.start - at > 0) out.push({ start: at, end: Math.min(next.start, end) });
    at = Math.max(at, next.end);
  }
  if (end - at > 0) out.push({ start: at, end });
  return out;
}

/** Where a screen recording shows, and the part of the frame it fills. */
function screensAt(project: Project, at: number): Box[] {
  const kinds = project.videoPlan?.mediaKinds ?? {};
  return pictureBoxesAt(project, at).filter((item) => kinds[item.mediaId]?.kind === "screen").map((item) => item.box);
}

/** The stretches with a screen recording on them. */
export function screenStretches(project: Project): Stretch[] {
  const end = cutEnd(project);
  const clips = project.timeline.tracks.filter((track) => !track.hidden).flatMap((track) => track.clips);
  const edges = [...new Set([0, end, ...clips.flatMap((clip) => [clip.startTime, clip.startTime + clip.duration])])].filter((time) => time <= end).sort((a, b) => a - b);
  return edges.slice(1).flatMap((to, i) => (to - edges[i] > 0.05 && screensAt(project, (to + edges[i]) / 2).length ? [{ start: edges[i], end: to }] : []));
}

/** Room for a graphic: no other made clip there, and no screen recording it would hide. */
export function freeStretches(project: Project, except?: string, screens = true): Stretch[] {
  const graphics = madeClips(project).filter((item) => item.id !== except).map((item) => ({ start: item.start - APART, end: item.start + item.duration + APART }));
  return gapsBetween([...graphics, ...(screens ? screenStretches(project) : [])], cutEnd(project)).filter((gap) => gap.end - gap.start >= 1);
}

/** The nearest time a graphic of this length fits, where it hides no screen recording if there is one. Later is better than earlier: before its words it says nothing. */
export function freeStart(project: Project, clip: Pick<CodeOverlay, "id" | "start" | "duration">): number | null {
  const away = (start: number) => (start < clip.start ? (clip.start - start) * 2 : start - clip.start);
  for (const screens of [true, false]) {
    const starts = freeStretches(project, clip.id, screens).filter((gap) => gap.end - gap.start >= clip.duration - 0.05)
      .map((gap) => Math.max(gap.start, Math.min(clip.start, gap.end - clip.duration)));
    if (starts.length) return Math.round(starts.sort((a, b) => away(a) - away(b))[0] * 100) / 100;
  }
  return null;
}

/** Seconds until a made clip's words and numbers are all there: its fade, its count, or its chart being drawn. */
export function arriveSeconds(overlay: Pick<CodeOverlay, "template" | "params">): number {
  const { template, params } = overlay;
  const own = template === "line-chart" ? 0.7 * (Number(params?.drawSeconds) || 1.6) : template === "bar-chart" ? 1.1 : template === "big-number" ? Number(params?.countSeconds) || 0 : 0;
  return Math.max(TASTE.arrive, own) / Math.max(0.1, Number(params?.speed) || 1);
}

/** The quickest a clip may arrive to leave its words standing longer. Any quicker and it pops. */
const QUICKEST = 2.5;
/** How much sooner than was said one may start, for the same reason. */
const SOONER = 0.3;
const tenth = (value: number) => Math.round(value * 10) / 10;
/**
 * A length somebody chose counts the arriving and the leaving too, so the words stand still for less than it looks
 * (prompt 31: the same three asks came back too short every time). It stays up longer while it is in
 * nothing's way, then starts a moment sooner, and then arrives quicker. What still doesn't fit is said by the check that follows.
 */
export function standStill(overlay: CodeOverlay, words: number, pace: number, project: Project): CodeOverlay {
  if (!words) return overlay;
  const need = stillFor(words, pace) + TASTE.leave;
  const arrive = arriveSeconds(overlay);
  if (overlay.duration - arrive >= need) return overlay;
  const at = (gap: Stretch) => gap.start <= overlay.start + 0.05 && gap.end > overlay.start;
  // Put over a screen recording already: then only other graphics are in its way.
  const room = freeStretches(project, overlay.id).find(at) ?? freeStretches(project, overlay.id, false).find(at);
  let duration = Math.max(overlay.duration, Math.min(need + arrive, room ? Math.floor((room.end - overlay.start) * 100) / 100 : 0));
  // A moment sooner gives nothing away.
  const sooner = room ? Math.max(0, Math.min(SOONER, need + arrive - duration, overlay.start - room.start)) : 0;
  duration += sooner;
  const speed = Number(overlay.params?.speed) || 1;
  const left = duration - need;
  const quicker = left >= arrive ? speed : tenth(Math.min(Math.max(QUICKEST, speed), left > 0 ? Math.ceil((arrive * speed * 10) / left) / 10 : QUICKEST));
  return { ...overlay, start: Math.round((overlay.start - sooner) * 100) / 100, duration: Math.round(duration * 100) / 100, params: { ...overlay.params, ...(quicker > speed ? { speed: quicker } : {}) } };
}

/** Words that still don't stand long enough, said at once and with where there is room, not after somebody has looked. */
export function stillNote(overlay: CodeOverlay, words: number, pace: number, project: Project): string {
  if (!words) return "";
  const need = stillFor(words, pace);
  const around = arriveSeconds(overlay) + TASTE.leave;
  const still = Math.max(0, overlay.duration - around);
  if (still >= need - 0.1) return "";
  const told = `Its ${words === 1 ? "word stands" : "words stand"} still for ${secs(tenth(still))} and ${words === 1 ? "needs" : "need"} ${secs(need)}.`;
  if (overlay.template === "highlight-box") return `${told} Leave its label out: a box needs none.`;
  const length = Math.ceil((need + around) * 10) / 10;
  const room = freeStart(project, { id: overlay.id, start: overlay.start, duration: length });
  return `${told} ${room !== null ? `There is room for ${secs(length)} from ${secs(room)}.` : `There is no room for ${secs(length)} among the other graphics. Never cut another one short for it: use fewer words, or make it a card of its own after the last shot (start ${secs(cutEnd(project))}, place full, background solid).`}`;
}

/** The part of the frame a box round something marks. */
const marked = (overlay: CodeOverlay, project: Project): Box | null => {
  const { width, height } = frameOf(project);
  const [x, y, w, h] = ["x", "y", "w", "h"].map((key) => overlay.params?.[key]);
  return overlay.template === "highlight-box" && [x, y, w, h].every((part) => typeof part === "number") ? { x: Number(x) * width, y: Number(y) * height, w: Number(w) * width, h: Number(h) * height } : null;
};

/** A box that dims the rest would darken a face there (prompt 29): it then marks without dimming. */
export async function dimsFace(overlay: CodeOverlay, project: Project): Promise<boolean> {
  if (overlay.template !== "highlight-box" || Number(overlay.params?.dim ?? 0.45) <= 0) return false;
  const box = marked(overlay, project);
  const moments = await facesOver(project, overlay.start, overlay.start + overlay.duration);
  return moments.some((moment) => !moment.guess && moment.faces.some((face) => !box || overlap(face, box) < 0.5 * face.w * face.h));
}

/** What to do about graphics that meet, in the words of the tools. The newest ask comes first: the older one makes room. */
export async function roomNotes(overlay: CodeOverlay, project: Project, reading: MadeReading): Promise<string[]> {
  const notes: string[] = [];
  const box = marked(overlay, project);
  for (const other of await overlapping(overlay, project, box ?? undefined)) {
    const mover = box ? other : overlay;
    const free = freeStart(project, mover);
    const doing = free === null ? `there is no room for all of it in the cut, so start ${mover.id} at ${secs(cutEnd(project))}, after the last shot, with place full and background solid. Don't make either one too short to read` : `move ${mover.id} to start at ${secs(free)} with edit_made_clip, where there is room for all of it`;
    notes.push(`${box ? `${other.id} (${other.made!.name}) sits on what you put the box round` : `It sits over ${other.id} (${other.made!.name}), on screen from ${secs(other.start)} to ${secs(other.start + other.duration)}`}: ${doing}. Do it now, in this reply, and don't ask the person.`);
  }
  if (await dimsFace(overlay, project)) notes.push("It darkens their face: set dim to 0 with edit_made_clip now, in this reply.");
  const drawn = box || takesOver(overlay) || notes.length ? undefined : drawnBox(reading);
  if (drawn) {
    const hidden = momentsOver(project, overlay.start, overlay.start + overlay.duration).some((at) => screensAt(project, at).some((screen) => overlap(drawn, screen) > 0.25 * Math.min(drawn.w * drawn.h, screen.w * screen.h)));
    const free = hidden ? freeStart(project, overlay) : null;
    if (free !== null && Math.abs(free - overlay.start) > 0.2 && freeStretches(project, overlay.id).some((gap) => free >= gap.start - 0.02 && free + overlay.duration <= gap.end + 0.07)) notes.push(`It hides the screen recording under it. Unless the person asked for it there, or its words are said there, start it at ${secs(free)}, where it hides nothing.`);
  }
  return notes;
}
