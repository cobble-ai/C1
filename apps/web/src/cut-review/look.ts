/**
 * The measured half of Check the cut's first-time viewer (prompt 31): the cut as the viewer sees it, read off the
 * timeline and off the drawn frames, and held against Cobble's taste (docs/taste/README.md). It asks nobody anything,
 * so Cobble runs it by itself each time it has made a cut.
 */
import {
  asideSpans, captionsAside, drawnRect, madeFindings, measureTaste, momentAt, TASTE,
  type Clip, type Finding, type LayoutSize, type MediaItem, type Project, type TasteBox, type TasteInput, type TasteReport, type TasteShot, type TasteText, type Transform,
} from "@openreel/core";
import { captureFrames } from "../agent-bridge/session";
import { frameOf, lookAtMade, madeClips, readMade, takesOver, drawnBox } from "../agent-bridge/made-clips";
import { cutWords } from "../agent-bridge/style-cut";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { captionBox } from "../services/faces/caption-clear";
import { believed, type Head } from "../services/faces/face-boxes";
import { looksAt, faceTime, type Look } from "../services/faces/face-reader";
import { shownAt, transformAt, type Shown } from "../services/faces/faces-over";
import { shotLogs } from "../services/shots/shot-log";
import { tasteForNow } from "../services/style/taste-lines";
import { contentSeconds } from "./sound";
import { differs, litOf, moved } from "./glances";

/** The part of a head's box in the frame, 0 to 1 of it, running past the edge when it does. */
export function headInFrame(head: Head, transform: Transform, source: LayoutSize, canvas: LayoutSize): { box: TasteBox; cut: number } {
  const region = transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const { rect } = drawnRect(transform, source, canvas);
  const X = (x: number) => (rect.x + ((x - region.x) / region.width) * rect.width) / canvas.width;
  const Y = (y: number) => (rect.y + ((y - region.y) / region.height) * rect.height) / canvas.height;
  // The share of the head the footage itself cut off is put back, so a cropped head isn't taken for a small one.
  const whole = head.above ? head.h / (1 - Math.min(0.6, head.above)) : head.h;
  const top = Y(head.y + head.h - whole);
  const box = { x: X(head.x), y: top, w: X(head.x + head.w) - X(head.x), h: Y(head.y + head.h) - top };
  // Nothing above the frame, or above the clip's own drawn edge, is seen.
  const edge = Math.max(0, rect.y / canvas.height);
  return { box, cut: Math.max(head.above ?? 0, box.h > 0 ? Math.min(1, Math.max(0, edge - box.y) / box.h) : 0) };
}

/** How many times its own pixels a clip is drawn at. */
export function enlargedBy(transform: Transform, source: LayoutSize, canvas: LayoutSize): number {
  const crop = transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const { rect } = drawnRect(transform, source, canvas);
  return rect.width / Math.max(1, source.width * crop.width);
}

interface Piece { start: number; end: number; top: Shown | null; under: Shown | null }

/** The stretches between one change of picture and the next: what is on top, and what is under it. */
function pieces(project: Project, canvas: LayoutSize, talking: (id: string) => boolean): Piece[] {
  const seconds = contentSeconds(project);
  const clips = project.timeline.tracks.filter((track) => !track.hidden && (track.type === "video" || track.type === "image")).flatMap((track) => track.clips);
  const edges = [...new Set([0, seconds, ...clips.flatMap((clip) => [clip.startTime, clip.startTime + clip.duration])].map((time) => Math.min(seconds, Math.max(0, Math.round(time * 1000) / 1000))))].sort((a, b) => a - b);
  const out: Piece[] = [];
  for (let i = 1; i < edges.length; i += 1) {
    const [start, end] = [edges[i - 1], edges[i]];
    if (end - start < 0.04) continue;
    const shown = shownAt(project, (start + end) / 2, canvas, talking);
    const top = shown[0] ?? null;
    const under = shown.find((item) => item !== top && item.talking) ?? null;
    const last = out[out.length - 1];
    // A trimmed pause in the same shot is one shot to a viewer; half a second or more is a jump.
    const goesOnAt = (clip: Clip) => clip.inPoint + (start - clip.startTime) * (clip.speed || 1);
    const runsOn = last?.top && top && last.top.media.id === top.media.id && same(last.top.transform, top.transform) && Math.abs(goesOnAt(top.clip) - goesOnAt(last.top.clip)) < 0.5;
    if (runsOn) out[out.length - 1] = { ...last, end };
    else out.push({ start, end, top, under });
  }
  return out;
}
const same = (a: Transform, b: Transform) => {
  const crop = (t: Transform) => t.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  return Math.abs(a.scale.x - b.scale.x) < 0.02 && Math.abs(a.position.x - b.position.x) < 8 && Math.abs(a.position.y - b.position.y) < 8 && Math.abs(crop(a).x - crop(b).x) < 0.01 && Math.abs(crop(a).y - crop(b).y) < 0.01 && Math.abs(crop(a).width - crop(b).width) < 0.01;
};

const sourceTime = (clip: Clip, at: number) => faceTime(clip.inPoint + (at - clip.startTime) * (clip.speed || 1));

/** Whether the clip's own keyframes really move the picture over a stretch of it. */
export function pushed(clip: Clip, start: number, end: number): boolean {
  if (!clip.keyframes?.length) return false;
  const [a, b] = [transformAt(clip, start - clip.startTime), transformAt(clip, Math.max(start, end - 0.05) - clip.startTime)];
  const middle = transformAt(clip, (start + end) / 2 - clip.startTime);
  const away = (one: Transform, two: Transform) => Math.abs(one.scale.x / two.scale.x - 1) + (Math.abs(one.position.x - two.position.x) + Math.abs(one.position.y - two.position.y)) / 2000;
  return Math.max(away(a, b), away(a, middle), away(middle, b)) > 0.03;
}

/** The words on the picture that aren't captions, as the viewer gets them. */
async function textsOf(project: Project, canvas: LayoutSize): Promise<TasteText[]> {
  const out: TasteText[] = [];
  const shown = new Set(project.timeline.tracks.filter((track) => !track.hidden).map((track) => track.id));
  for (const clip of (project.textClips ?? []).filter((item) => shown.has(item.trackId) && item.text.trim() && item.duration <= 8)) {
    out.push({ id: clip.id, kind: "title", text: clip.text, start: clip.startTime, end: clip.startTime + clip.duration, arrive: clip.animation && clip.animation.preset !== "none" ? clip.animation.inDuration : 0, leave: clip.animation && (clip.animation.out?.preset ?? clip.animation.preset) !== "none" ? clip.animation.outDuration : 0, ...(clip.metadata?.asked ? { asked: true } : {}) });
  }
  for (const overlay of madeClips(project)) {
    const read = await readMade(overlay, project);
    const text = read.texts.map((item) => item.text).join(" ").trim();
    if (read.error || !text) continue;
    const chart = overlay.template === "bar-chart" || overlay.template === "line-chart";
    const speed = Math.max(0.1, Number(overlay.params?.speed) || 1);
    const box = takesOver(overlay) ? undefined : drawnBox(read);
    const values = chart ? (Array.isArray(overlay.params?.points) ? overlay.params.points.length : 0) : undefined;
    out.push({
      id: overlay.id, kind: chart ? "chart" : overlay.template === "title-card" || overlay.template === "end-card" ? "title" : "graphic", text, start: overlay.start, end: overlay.start + overlay.duration,
      arrive: (chart ? 1.1 : overlay.template === "big-number" ? Math.max(TASTE.arrive, Number(overlay.params?.countSeconds) || 0) : TASTE.arrive) / speed, leave: TASTE.leave, ...(values === undefined ? {} : { values }), ...(overlay.made?.asked ? { asked: true } : {}),
      ...(box ? { box: { x: box.x / canvas.width, y: box.y / canvas.height, w: box.w / canvas.width, h: box.h / canvas.height } } : {}),
    });
  }
  return out;
}

const EVERY = 0.5;

/** Hard cuts and movement inside one long clip: a finished video brought in as a file has all its shots in one clip. */
async function insideClip(media: MediaItem, from: number, to: number): Promise<{ cuts: number[]; moves: boolean }> {
  if (media.type !== "video" || to - from < 1) return { cuts: [], moves: false };
  const step = to - from > 120 ? 0.4 : 0.2;
  const times = Array.from({ length: Math.floor((to - from) / step) }, (_, i) => faceTime(from + 0.05 + i * step));
  const looks = await looksAt(media, times, { faces: false });
  const glances = [...new Set(times)].flatMap((time) => { const glance = looks.get(time)?.glance; return glance ? [{ time, glance }] : []; });
  const cuts: number[] = [];
  for (let i = 1; i < glances.length; i += 1) if (differs(glances[i - 1].glance, glances[i].glance)) cuts.push((glances[i - 1].time + glances[i].time) / 2);
  const first = glances[0], last = glances[glances.length - 1];
  return { cuts, moves: !cuts.length && !!first && !!last && moved(first.glance, last.glance) };
}

/** Everything the measured check needs, from the project that is open. */
export async function tasteInput(project: Project): Promise<TasteInput> {
  const canvas = frameOf(project);
  const seconds = contentSeconds(project);
  const files = getSourceTranscriptStore().getState().entries;
  const chosen = project.videoPlan?.mediaKinds ?? {};
  const wordsOf = (id: string) => files[id]?.transcript?.words ?? [];
  const talking = (id: string) => (chosen[id]?.kind ? chosen[id].kind === "talking" : wordsOf(id).length >= 2);
  const covers = madeClips(project).filter((overlay) => overlay.params?.background === "solid" && (overlay.params?.place ?? "full") === "full");

  // The shots, a long one looked into for cuts of its own.
  const shots: Array<Piece & { moves: boolean; inside?: boolean }> = [];
  for (const piece of pieces(project, canvas, talking)) {
    const top = piece.top;
    const push = !!top && pushed(top.clip, piece.start, piece.end);
    if (!top || piece.end - piece.start <= TASTE.stillShot * 0.6) { shots.push({ ...piece, moves: push }); continue; }
    const inside = await insideClip(top.media, sourceTime(top.clip, piece.start), sourceTime(top.clip, piece.end));
    const at = [piece.start, ...inside.cuts.map((time) => piece.start + (time - sourceTime(top.clip, piece.start)) / (top.clip.speed || 1)).filter((time) => time > piece.start + 0.15 && time < piece.end - 0.15), piece.end];
    for (let i = 1; i < at.length; i += 1) shots.push({ ...piece, start: at[i - 1], end: at[i], moves: push || inside.moves, ...(at.length > 2 ? { inside: true } : {}) });
  }

  // Faces and light, from the footage under each shot, and light again from the drawn frame: a grade counts.
  const wanted = new Map<string, { media: MediaItem; times: Set<number> }>();
  const timesOf = (shot: Piece) => {
    const length = shot.end - shot.start;
    const count = Math.max(1, Math.min(6, Math.round(length / EVERY)));
    return Array.from({ length: count }, (_, i) => shot.start + (length * (i + 0.5)) / count);
  };
  for (const shot of shots) if (shot.top) {
    if (!wanted.has(shot.top.media.id)) wanted.set(shot.top.media.id, { media: shot.top.media, times: new Set() });
    for (const at of timesOf(shot)) wanted.get(shot.top.media.id)!.times.add(sourceTime(shot.top.clip, at));
  }
  const looks = new Map<string, Map<number, Look>>();
  for (const [id, { media, times }] of wanted) looks.set(id, await looksAt(media, [...times]));
  // Somebody who looked at the clip knows better than a face finder that took a shoulder for a head.
  const logs = shotLogs(project);
  const nobody = (clip: Clip, at: number) => { const moment = momentAt(logs[clip.mediaId], sourceTime(clip, at)), trouble = moment?.trouble ?? []; return trouble.includes("cut-off") && (trouble.includes("no-face") || moment?.speaker === false); };
  const drawn = await captureFrames(shots.map((shot) => (shot.start + shot.end) / 2), undefined, 270, true).catch(() => ({ frames: [] as Array<{ time: number; canvas: HTMLCanvasElement }> }));

  const made: TasteShot[] = shots.map((shot) => {
    const { top, under, start, end } = shot;
    if (!top || covers.some((overlay) => overlay.start <= start + 0.1 && overlay.start + overlay.duration >= end - 0.1)) return { start, end, speaker: false, own: false, drawn: true };
    const middle = (start + end) / 2;
    const samples = timesOf(shot).map((at) => { const time = sourceTime(top.clip, at); return { at, time, look: looks.get(top.media.id)?.get(time) }; });
    const spoken = wordsOf(top.media.id).some((word) => word.end > sourceTime(top.clip, start) + 0.05 && word.start < sourceTime(top.clip, end) - 0.05);
    const sure = believed(samples.map(({ time, look }) => [time, look?.heads ?? null] as const));
    const kept = talking(top.media.id) || spoken ? sure : samples.map(({ time, look }) => [time, (look?.heads ?? []).filter((head) => !head.likely)] as const).filter(([, heads]) => heads.length);
    const largest = kept.flatMap(([time, heads]) => [...heads].sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 1).map((head) => ({ time, head })));
    // The middle one by size: one odd frame doesn't decide where the face is.
    const pick = [...largest].sort((a, b) => a.head.h - b.head.h)[Math.floor((largest.length - 1) / 2)];
    const at = pick ? samples.find((sample) => sample.time === pick.time)?.at ?? middle : middle;
    const gone = nobody(top.clip, middle);
    const place = pick && !gone ? headInFrame(pick.head, transformAt(top.clip, at - top.clip.startTime), top.source, canvas) : null;
    const cut = place ? Math.max(place.cut, ...largest.map(({ time, head }) => headInFrame(head, transformAt(top.clip, (samples.find((sample) => sample.time === time)?.at ?? middle) - top.clip.startTime), top.source, canvas).cut).sort((a, b) => a - b).slice(0, Math.ceil(largest.length / 2))) : 0;
    const frame = drawn.frames.find((item) => Math.abs(item.time - middle) < 0.01)?.canvas;
    // Without the drawn frame, the footage says it; one that was brightened can't be told from the footage.
    const glance = top.clip.colorGrading ? undefined : samples.find((sample) => sample.look?.glance)?.look?.glance;
    const light = frame ? brightness(frame) : glance?.light;
    const lit = frame ? brightest(frame) : glance ? litOf(glance) : undefined;
    const faceLight = frame && place ? brightness(frame, core(place.box)) : pick?.head.light;
    const voice = !under && (top.clip.volume > 0.001 || !clipsHeard(project, middle, top.clip.id)) && (spoken || talking(top.media.id));
    const cue = top.clip.metadata?.planWordAt;
    // What it covers is a shot nobody could see anyway.
    const better = !!under && !!momentAt(logs[under.clip.mediaId], sourceTime(under.clip, middle))?.trouble?.some((one) => one !== "shaky");
    return {
      start, end, speaker: (talking(top.media.id) || spoken) && !!pick && spoken, own: voice, face: place?.box ?? null, headCut: cut, moves: shot.moves,
      ...(light === undefined ? {} : { light }), ...(lit === undefined ? {} : { lit }), ...(faceLight === undefined ? {} : { faceLight }), enlarged: enlargedBy(transformAt(top.clip, middle - top.clip.startTime), top.source, canvas),
      source: top.media.id, ...(shot.inside ? { inside: true } : {}), ...(voice && (gone || (!pick && chosen[top.media.id]?.kind === "talking")) ? { noFace: true } : {}), ...(top.clip.metadata?.held ? { held: true } : {}), ...(better ? { better: true } : {}), ...(typeof cue === "number" ? { wordAt: top.clip.startTime + cue } : {}),
    };
  });

  const texts = await textsOf(project, canvas);
  const cues = captionsShown(project);
  return {
    seconds, frame: canvas, texts, shots: made,
    words: [...cutWords(project)].sort((a, b) => a.start - b.start),
    captions: cues.map((cue) => { const box = captionBox(cue, canvas); return { start: cue.startTime, end: cue.endTime, text: cue.text, ...(box ? { box: { x: box.x / canvas.width, y: box.y / canvas.height, w: box.w / canvas.width, h: box.h / canvas.height } } : {}) }; }),
    hasBroll: project.mediaLibrary.items.some((item) => (item.type === "video" || item.type === "image") && !(item.metadata as { referenceOnly?: boolean }).referenceOnly && (chosen[item.id]?.kind ?? (wordsOf(item.id).length >= 2 ? "talking" : "broll")) !== "talking"),
    style: tasteForNow(project),
  };
}

/** The face without its hair: what has to be bright enough to see. */
const core = (head: TasteBox): TasteBox => ({ x: head.x + head.w * 0.2, y: head.y + head.h * 0.3, w: head.w * 0.6, h: head.h * 0.5 });
const clipsHeard = (project: Project, at: number, but: string) => project.timeline.tracks.some((track) => !track.muted && track.clips.some((clip) => clip.id !== but && clip.volume > 0.001 && clip.startTime <= at && clip.startTime + clip.duration > at));

/** How bright the brightest fifth of a drawn frame is. */
function brightest(canvas: HTMLCanvasElement): number | undefined {
  if (canvas.width < 2 || canvas.height < 2) return undefined;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  const count = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 16) count[Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2])] += 1;
  let left = Math.ceil(data.length / 16 / 5), sum = 0;
  const all = left;
  for (let value = 255; value >= 0 && left > 0; value -= 1) { const take = Math.min(left, count[value]); sum += take * value; left -= take; }
  return Math.round((sum / all / 255) * 1000) / 1000;
}

function brightness(canvas: HTMLCanvasElement, part: TasteBox = { x: 0, y: 0, w: 1, h: 1 }): number | undefined {
  const x = Math.max(0, Math.floor(part.x * canvas.width)), y = Math.max(0, Math.floor(part.y * canvas.height));
  const w = Math.min(canvas.width, Math.ceil((part.x + part.w) * canvas.width)) - x, h = Math.min(canvas.height, Math.ceil((part.y + part.h) * canvas.height)) - y;
  if (w < 2 || h < 2) return undefined;
  const { data } = canvas.getContext("2d")!.getImageData(x, y, w, h);
  // The middle value: a window beside a dark face doesn't make it a bright one.
  const values = Array.from({ length: data.length / 4 }, (_, i) => 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]);
  const value = part.w < 1 ? values.sort((p, q) => p - q)[Math.floor(values.length / 2)] : values.reduce((sum, one) => sum + one, 0) / values.length;
  return Math.round((value / 255) * 1000) / 1000;
}

/** The measured half in full: the taste rules, and made clips that are broken, too small or over the face (prompt 27). */
export interface Measured extends TasteReport { readonly input: TasteInput; readonly made: readonly Finding[] }
export async function measureLook(project: Project): Promise<Measured> {
  const input = await tasteInput(project);
  const taste = measureTaste(input);
  // Gone too soon is said once, with its seconds.
  const made = madeFindings(await lookAtMade(project)).filter((item) => item.kind !== "made-short" || !taste.findings.some((other) => other.kind === "taste-short" && Math.abs(other.at - item.at) < 0.2));
  return { ...taste, input, made };
}

/** The captions as they are drawn: without the ones that stepped aside for a title. */
export function captionsShown(project: Project) {
  const shown = new Set(project.timeline.tracks.filter((track) => !track.hidden).map((track) => track.id));
  return captionsAside((project.timeline.subtitles ?? []).filter((cue) => !cue.hidden), asideSpans(project.codeOverlays, (project.textClips ?? []).filter((clip) => shown.has(clip.trackId)), project.timeline));
}
