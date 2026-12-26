/**
 * Dressing the cut (prompt 31): the builder has put every line's words in order; this gives each one its pictures. The
 * visual plan's B-roll goes over the words it belongs to, every talking shot is framed on the face that is really there,
 * a shot that would stand still too long gets a slow push or a second framing, and a dark one has its shadows lifted.
 * Pure: the same clips, faces and plan give the same cut. A picture or a split the plan asked for stays where it is.
 */
import { READS_ITSELF } from "../captions/captions-aside";
import type { Clip, Keyframe, Transform } from "../types/timeline";
import { DEFAULT_CURVES } from "../video/color-grading-defaults";
import type { LayoutPoint, LayoutSize } from "../video-plan/plan-layouts";
import { normaliseText } from "../video-plan/plan-match-normalise";
import type { LayoutId } from "../video-plan/plan-types";
import { frameHead, frameSubject, pushRoom, sizeOf, slowPush, type ShotSize } from "./framing";
import { faceBounds, type TasteBox } from "./measure";
import { longestStill, TASTE, type TasteFor } from "./rules";
import { momentAt, type ShotLog, type ShotMoment } from "./shot-log";
import { findPhrase, type LineVisual, type PhraseWord, type PicturePart, type VisualPlan } from "./visuals";

export interface DressLine {
  readonly lineId: string;
  readonly layout: LayoutId;
  readonly start: number;
  readonly end: number;
  readonly clips: readonly Clip[];
  /** The line's words as they are said in the cut, in timeline seconds. */
  readonly words: readonly PhraseWord[];
}
/** What a stretch of a file shows of a face, measured. */
export interface SeenHead { readonly head: TasteBox | null; readonly cut?: number; readonly light?: number; readonly faceLight?: number }
export interface DressFacts {
  readonly canvas: LayoutSize;
  readonly sizes: Readonly<Record<string, LayoutSize & { readonly seconds?: number; readonly still?: boolean }>>;
  readonly shots: Readonly<Record<string, ShotLog>>;
  readonly style?: TasteFor;
  readonly seen: (mediaId: string, from: number, to: number) => SeenHead | undefined;
  readonly pictureTrackId: string;
  readonly newId: (hint: string) => string;
}
export interface AddedPicture { readonly lineId: string; readonly part: PicturePart; readonly clipId: string; readonly start: number; readonly end: number }
export interface Dressed { readonly lines: ReadonlyArray<{ readonly lineId: string; readonly clips: Clip[] }>; readonly added: readonly AddedPicture[] }

/** A picture comes in just before its word, never sooner. */
const LEAD = 0.08;
/** Less of the speaker than this between two pictures is a flash. */
const GLIMPSE = 0.8;
const round = (value: number) => Math.round(value * 1e6) / 1e6;

interface Window { start: number; end: number; part: PicturePart; wordAt: number }

/** Where a line's pictures go: on their words, long enough to be seen, and no flash of the speaker between. */
export function pictureWindows(line: Pick<DressLine, "start" | "end" | "words">, visual: LineVisual | undefined, style: TasteFor = {}, pictures = false): Window[] {
  // Between the pictures of a line that is all pictures, less than a picture's own time is a flash too.
  const glimpse = pictures ? TASTE.brollSeconds : GLIMPSE;
  const out: Window[] = [];
  const parts = (visual?.pictures ?? []).filter((part) => part.asked || !style.noBroll).flatMap((part) => {
    const said = findPhrase(line.words, part.words);
    return said ? [{ part, wordAt: line.words[said.first].start, until: line.words[said.last].end }] : [];
  }).sort((a, b) => a.wordAt - b.wordAt);
  parts.forEach(({ part, wordAt: said, until }, i) => {
    let wordAt = said;
    const before = out[out.length - 1];
    let start = Math.max(line.start, before?.end ?? 0, wordAt - LEAD);
    if (start - line.start < 0.35 || (pictures && !before)) { start = line.start; wordAt = Math.min(wordAt, start + TASTE.earliest); }
    // The first picture has its own time before the next one comes, even if that one is a little late then.
    if (pictures && before && start - before.start < TASTE.brollSeconds) { if (before.start + TASTE.brollSeconds - start > 0.6) return; start = before.start + TASTE.brollSeconds; }
    if (before && start - before.end < glimpse) before.end = start;
    // Up to the end of its words, or the time it takes to see it.
    const next = parts[i + 1] ? parts[i + 1].wordAt - LEAD : line.end;
    let end = Math.min(line.end, Math.max(until + 0.1, start + TASTE.brollSeconds));
    if (line.end - end < glimpse) end = line.end;
    if (parts[i + 1]) end = Math.min(end, Math.max(next, start + 0.4));
    // A short line covered from end to end is a shot of its own, not a flash.
    if (end - start < TASTE.brollSeconds - 0.02 && !(start === line.start && end === line.end && end - start >= 0.8)) {
      // Not enough line left: it may come a little early, but only as much as nobody notices.
      start = Math.max(line.start, before?.end ?? 0, end - TASTE.brollSeconds, wordAt - TASTE.earliest - 0.15);
      if (end - start < TASTE.brollSeconds - 0.1 && !part.asked) return;
    }
    out.push({ start, end, part, wordAt });
  });
  return out;
}

/** A clip cut in pieces at timeline seconds, none shorter than a tenth of a second. */
function cutAt(clip: Clip, times: readonly number[], newId: DressFacts["newId"]): Clip[] {
  const end = clip.startTime + clip.duration;
  const edges = [clip.startTime, ...[...times].sort((a, b) => a - b).filter((time) => time > clip.startTime + 0.1 && time < end - 0.1), end];
  if (edges.length === 2) return [clip];
  return edges.slice(1).map((to, i) => {
    const from = edges[i];
    return { ...clip, id: i ? newId(`${clip.id}-part`) : clip.id, startTime: round(from), duration: round(to - from), inPoint: round(clip.inPoint + from - clip.startTime), outPoint: round(clip.inPoint + to - clip.startTime) };
  });
}

/** The gap between words nearest the middle of a stretch: where a cut to another framing sounds natural. */
function breath(words: readonly PhraseWord[], from: number, to: number, most: number): number {
  const middle = (from + to) / 2;
  const gaps = words.slice(1).flatMap((word, i) => {
    const at = (words[i].end + word.start) / 2;
    if (at < from + 1.2 || at > to - 1.2) return [];
    const stop = /[.!?,;:]["”’)]*$/.test(words[i].text) ? 1 : 0;
    return [{ at, cost: Math.abs(at - middle) - stop * 1.2 - Math.min(0.6, word.start - words[i].end) * 2 + Math.max(0, at - from - most, to - at - most) * 3 }];
  });
  return gaps.sort((a, b) => a.cost - b.cost)[0]?.at ?? middle;
}

/**
 * A shot too dark to see, brightened: the dark end comes up so that the face (or the picture) is about as bright as it
 * should be, and what is bright already, a window behind, hardly changes. Never so far that the noise shows.
 */
export function lifted(light: number, target: number): NonNullable<Clip["colorGrading"]> {
  const power = Math.min(1, Math.max(0.45, Math.log(target) / Math.log(Math.min(0.9, Math.max(0.02, light)))));
  return { pipelineVersion: 2, curves: { ...DEFAULT_CURVES, rgb: [0, 0.04, 0.1, 0.2, 0.35, 0.6, 1].map((x) => ({ x, y: Math.round(x ** power * 1000) / 1000 })) } };
}
/** Not dark, but the whole picture is dim and the face with it: a small lift. A dark skin in good light is not dim. */
const isDim = (seen: SeenHead | undefined) => !!seen && seen.faceLight !== undefined && seen.light !== undefined && seen.faceLight < 0.32 && seen.light < 0.32;
/** The same for a picture: dark because it was chosen anyway, or dim with somebody in it. */
const brighter = (moment: ShotMoment): { colorGrading?: Clip["colorGrading"] } =>
  (moment.trouble?.includes("dark") ? { colorGrading: lifted(moment.light, 0.24) }
    // One lamp in a dark room: what it shines on comes up a little, and the dark stays dark.
    : moment.light < TASTE.dark.picture && moment.lit !== undefined ? { colorGrading: lifted(moment.lit, 0.36) }
    : moment.head && isDim({ head: moment.head, light: moment.light, faceLight: moment.faceLight }) ? { colorGrading: lifted(moment.faceLight!, 0.38) } : {});
/** The lift a seen stretch needs. */
const liftFor = (seen: SeenHead) => (!isDark(seen) && isDim(seen) ? lifted(seen.faceLight!, 0.38) : seen.faceLight !== undefined && seen.faceLight < TASTE.dark.face ? lifted(seen.faceLight, 0.3) : lifted(seen.light ?? TASTE.dark.picture, 0.24));
const isDark = (seen: SeenHead | undefined) => !!seen && ((seen.faceLight !== undefined && seen.faceLight < TASTE.dark.face) || (seen.light !== undefined && seen.light < TASTE.dark.picture));

/** Why nobody could see the speaker in a stretch; null when they can. */
export const unseen = (seen: SeenHead): "dark" | "cut-off" | "no-face" | "too-close" | null =>
  (!seen.head ? "no-face" : (seen.cut ?? 0) > 0.15 ? "cut-off" : isDark(seen) ? "dark" : seen.head.h > TASTE.face.most * 1.3 ? "too-close" : null);

/** One slow push over one or more clips that follow each other: the first eases in, the last eases out. */
function pushOver(clips: Clip[], facts: DressFacts, by: number, towards: LayoutPoint): Clip[] {
  const from = clips[0].startTime, seconds = clips[clips.length - 1].startTime + clips[clips.length - 1].duration - from;
  if (clips.length === 1) return [{ ...clips[0], keyframes: slowPush(clips[0].transform, facts.canvas, { by, seconds, towards, newId: (hint) => facts.newId(`push-${hint}`) }) }];
  const eased = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  return clips.map((clip) => {
    const [a, b] = [eased((clip.startTime - from) / seconds) * by, eased(Math.min(1, (clip.startTime + clip.duration - from) / seconds)) * by];
    const base = slowPush(clip.transform, facts.canvas, { by: a, seconds: clip.duration, towards });
    const start: Transform = a > 1e-6 ? withKeys(clip.transform, base) : clip.transform;
    const keys: Keyframe[] = slowPush(start, facts.canvas, { by: (1 + b) / (1 + a) - 1, seconds: clip.duration, towards, newId: (hint) => facts.newId(`push-${hint}`) }).map((key) => ({ ...key, easing: "linear" }));
    return { ...clip, transform: start, keyframes: keys };
  });
}
/** The transform at the end of a push. */
function withKeys(transform: Transform, keys: readonly Keyframe[]): Transform {
  const last = (property: string, still: number) => { const own = keys.filter((key) => key.property === property); return own.length ? (own[own.length - 1].value as number) : still; };
  return { ...transform, scale: { x: last("scale.x", transform.scale.x), y: last("scale.y", transform.scale.y) }, position: { x: last("position.x", transform.position.x), y: last("position.y", transform.position.y) } };
}

/** Whether what is said over a picture can be read in it, its number above all: a caption would only say it twice. */
export function readsItself(written: string | undefined, said: readonly PhraseWord[]): boolean {
  if (!written) return false;
  const there = new Set(normaliseText(written)), words = normaliseText(said.map((word) => word.text).join(" "));
  const number = words.some((word) => /^\d/.test(word) && there.has(word));
  return there.size > 0 && words.length > 0 && words.filter((word) => there.has(word)).length >= words.length * (number ? 0.5 : 0.75);
}

export const FACE_LAYOUTS: ReadonlySet<LayoutId> = new Set<LayoutId>(["face-full", "face-close", "custom"]);
const part = (clip: Clip) => clip.metadata?.planPart as string | undefined;

export function dressLines(lines: readonly DressLine[], visuals: VisualPlan, facts: DressFacts): Dressed {
  const { canvas, sizes, shots, style = {} } = facts;
  const longest = longestStill(style);
  const added: AddedPicture[] = [];
  /** The last picture of the speaker, when nothing has come between. */
  let before: { mediaId: string; height: number; end: number } | null = null;

  const saidIn = (line: DressLine, from: number, to: number) => line.words.filter((word) => (word.start + word.end) / 2 >= from && (word.start + word.end) / 2 < to);
  const placePicture = (line: DressLine, window: Window): Clip | null => {
    const size = sizes[window.part.mediaId];
    if (!size?.width || !size.height) return null;
    const log = shots[window.part.mediaId];
    const length = window.end - window.start;
    const room = size.still || !size.seconds ? Infinity : size.seconds;
    const inPoint = size.still ? 0 : Math.max(0, Math.min(window.part.at, room - length));
    const outPoint = Math.min(room, inPoint + length);
    if (outPoint - inPoint < 0.3) return null;
    const moment = momentAt(log, inPoint);
    const transform = framePicture(size, moment);
    const clip = {
      id: facts.newId(`pc-${line.lineId}-visual`), mediaId: window.part.mediaId, trackId: facts.pictureTrackId, startTime: round(window.start), duration: round(outPoint - inPoint), inPoint: round(inPoint), outPoint: round(outPoint),
      effects: [], audioEffects: [], transform, volume: 0, keyframes: [],
      metadata: { planLineId: line.lineId, planLayout: line.layout, planPart: "visual", planWordAt: round(window.wordAt - window.start), ...(readsItself(moment?.words, saidIn(line, window.start, window.end)) ? { [READS_ITSELF]: true } : {}), ...(window.part.asked ? { asked: true } : {}) },
      ...(moment ? brighter(moment) : {}),
    } as unknown as Clip;
    added.push({ lineId: line.lineId, part: window.part, clipId: clip.id, start: window.start, end: window.end });
    return alive(clip, size, moment?.moves, moment?.focus);
  };
  const framePicture = (size: LayoutSize & { still?: boolean }, moment?: ShotMoment): Transform => {
    const { focus, head, part, moves } = moment ?? {};
    // Somebody in it: closer, so a phone shows who, and never so close that what they are doing is cut off.
    if (head && head.h > 0.05) {
      const tall = size.width / size.height < canvas.width / canvas.height + 0.01;
      const width = tall ? 1 : (canvas.width / canvas.height) / (size.width / size.height);
      const most = part ? Math.max(1, width / (part * 1.1)) : 2;
      const across = head.x + head.w / 2, beside = focus ? Math.min(across + 0.12, Math.max(across - 0.12, focus.x)) : across;
      return frameHead({ ...head, x: (across + beside) / 2 - head.w / 2 }, size, canvas, Math.min(sizeOf("wide", canvas) * 0.9, head.h * most)).transform;
    }
    // One lamp in a dark room: what it shines on fills the picture, not the dark round it.
    if (moment?.litBox && moment.light < TASTE.dark.picture && !moves) {
      const slice = Math.min(1, (canvas.width / canvas.height) / (size.width / size.height));
      return frameSubject(size, canvas, { x: focus?.x ?? moment.litBox.x + moment.litBox.w / 2, y: moment.litBox.y + moment.litBox.h * 0.55 }, 1.1 * slice * moment.litBox.h, { push: style.noPush ? 0 : TASTE.push.by });
    }
    // Where the camera moves, what it is about does too: the whole picture then.
    return frameSubject(size, canvas, focus, moves ? undefined : part, { push: style.noPush ? 0 : TASTE.push.by });
  };
  /** A picture that would stand still gets a slow push: a photo always, footage when it is long. */
  const alive = (clip: Clip, size: LayoutSize & { still?: boolean }, moves?: boolean, focus?: LayoutPoint): Clip => {
    const by = Math.min(TASTE.push.by, pushRoom(clip.transform, size, canvas));
    if (style.noPush || by < 0.03 || clip.duration < TASTE.push.seconds || clip.keyframes.length || moves || (!size.still && clip.duration <= longest)) return clip;
    const crop = clip.transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
    const towards = focus ? { x: Math.min(0.8, Math.max(0.2, (focus.x - crop.x) / crop.width)), y: Math.min(0.8, Math.max(0.2, (focus.y - crop.y) / crop.height)) } : undefined;
    return { ...clip, keyframes: slowPush(clip.transform, canvas, { by, seconds: clip.duration, ...(towards ? { towards } : {}), newId: (hint) => facts.newId(`push-${hint}`) }) };
  };

  /** One picture for longer than anybody looks at it: from the middle on it is seen from closer by. */
  const closer = (clip: Clip, line: DressLine, size: LayoutSize & { still?: boolean }, moment?: ShotMoment): Clip[] => {
    const own = visuals[line.lineId];
    const crop = clip.transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
    const near = Math.min(1.7, 1 + pushRoom(clip.transform, size, canvas, 1));
    if (own?.held || clip.duration <= longest + 0.2 || clip.duration < 2.6 || near < 1.25) return [alive(clip, size, moment?.moves, moment?.focus)];
    const at = breath(line.words, clip.startTime, clip.startTime + clip.duration, longest);
    const pieces = cutAt(clip, [at], facts.newId);
    if (pieces.length < 2) return [alive(clip, size, moment?.moves, moment?.focus)];
    const head = moment?.head;
    const middle = head ? { x: head.x + head.w / 2, y: head.y + head.h * 1.6 } : moment?.focus ?? { x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 };
    const [width, height] = [crop.width / near, crop.height / near];
    const inside = (value: number, from: number, whole: number, piece: number) => Math.min(from + whole - piece, Math.max(from, value - piece / 2));
    const second: Clip = { ...pieces[1], transform: { ...clip.transform, crop: { x: round(inside(middle.x, crop.x, crop.width, width)), y: round(inside(middle.y, crop.y, crop.height, height)), width: round(width), height: round(height) } } };
    return [alive(pieces[0], size, moment?.moves, moment?.focus), alive(second, size, moment?.moves, moment?.focus)];
  };

  const dressed = lines.map((line) => {
    const visual = visuals[line.lineId];
    const speech = line.clips.filter((clip) => part(clip) === "speech").sort((a, b) => a.startTime - b.startTime);
    const others = line.clips.filter((clip) => part(clip) !== "speech");
    if (!FACE_LAYOUTS.has(line.layout) || !speech.length) {
      if (line.end > line.start) before = null;
      const split = line.layout === "face-top-screen-bottom";
      // The first picture is the line's own; the others take over on their words.
      const [, ...more] = split ? [] : pictureWindows(line, visual, style, true);
      const later = others.some((clip) => part(clip) === "picture") ? more.flatMap((window) => { const clip = placePicture(line, window); return clip ? [clip] : []; }) : [];
      return { lineId: line.lineId, clips: [...line.clips.filter((clip) => part(clip) === "speech"), ...others.flatMap((clip): Clip[] => {
        const size = sizes[clip.mediaId];
        if (part(clip) !== "picture" || !size?.width || split) return [clip];
        const moment = momentAt(shots[clip.mediaId], clip.inPoint);
        const framed: Clip = { ...clip, ...(moment?.focus || moment?.head ? { transform: framePicture(size, moment) } : {}), ...(moment ? brighter(moment) : {}), ...(readsItself(moment?.words, saidIn(line, clip.startTime, clip.startTime + clip.duration)) ? { metadata: { ...clip.metadata, [READS_ITSELF]: true } } : {}) };
        const edges = later.flatMap((one) => [one.startTime, one.startTime + one.duration]);
        return cutAt(framed, edges, facts.newId)
          .filter((piece) => !later.some((one) => piece.startTime + piece.duration / 2 > one.startTime && piece.startTime + piece.duration / 2 < one.startTime + one.duration))
          .flatMap((piece) => closer(piece, line, size, moment));
      }), ...later] };
    }

    const windows = pictureWindows(line, visual, style);
    const pictures = windows.flatMap((window) => { const clip = placePicture(line, window); return clip ? [clip] : []; });
    const shown = pictures.map((clip) => ({ start: clip.startTime, end: clip.startTime + clip.duration }));
    // The stretches where the speaker is seen.
    const stretches: Array<{ start: number; end: number }> = [];
    let at = line.start;
    for (const window of shown) { if (window.start - at > 0.05) stretches.push({ start: at, end: window.start }); at = window.end; }
    if (line.end - at > 0.05) stretches.push({ start: at, end: line.end });
    // A stretch in two takes, or with a real jump in it, is two shots; so is one that is far too long.
    const pieces = stretches.flatMap((stretch) => {
      const jumps = speech.slice(1).flatMap((clip, i) => (clip.startTime > stretch.start + 0.1 && clip.startTime < stretch.end - 0.1 && (clip.mediaId !== speech[i].mediaId || clip.inPoint - speech[i].outPoint >= 0.5) ? [clip.startTime] : []));
      const edges = [stretch.start, ...jumps, stretch.end];
      const split = (from: number, to: number): Array<{ start: number; end: number }> => {
        const most = style.noPush ? longest : longest * 1.75;
        if (visual?.held || to - from <= most + 0.2 || to - from < 2.6) return [{ start: from, end: to }];
        const middle = breath(line.words, from, to, most);
        return [...split(from, middle), ...split(middle, to)];
      };
      return edges.slice(1).flatMap((to, i) => split(edges[i], to));
    });
    const cuts = [...shown.flatMap((window) => [window.start, window.end]), ...pieces.flatMap((piece) => [piece.start, piece.end])];
    const parts = speech.flatMap((clip) => cutAt(clip, cuts, facts.newId));

    const done: Clip[] = [];
    pieces.forEach((piece, index) => {
      const mine = parts.filter((clip) => clip.startTime + clip.duration / 2 >= piece.start && clip.startTime + clip.duration / 2 < piece.end);
      if (!mine.length) return;
      const last = index === pieces.length - 1;
      const size = sizes[mine[0].mediaId];
      const seen = facts.seen(mine[0].mediaId, mine[0].inPoint, mine[mine.length - 1].mediaId === mine[0].mediaId ? mine[mine.length - 1].outPoint : mine[0].outPoint);
      const long = piece.end - piece.start > longest + 0.1;
      const push = !style.noPush && !visual?.held && piece.end - piece.start >= TASTE.push.seconds && (long || (!!visual?.push && last));
      let transform = mine[0].transform, towards: LayoutPoint = { x: 0.5, y: 0.4 };
      const beside = before && before.mediaId === mine[0].mediaId && Math.abs(before.end - piece.start) < 0.1 ? before : null;
      let framed: ReturnType<typeof frameHead> | null = null;
      if (seen?.head && size?.width) {
        const wanted: ShotSize[] = [...new Set<ShotSize>([visual?.framing ?? (line.layout === "face-close" ? "close" : "medium"), "close", "medium", "wide"])];
        const tries = wanted.map((name) => frameHead(seen.head!, size, canvas, sizeOf(name, canvas), push ? { push: TASTE.push.by } : {}));
        // Next to a shot of the same person it has to look meant: another size, or it reads as a mistake.
        const apart = (one: { head: TasteBox }) => !beside || Math.abs(one.head.h - beside.height) / Math.max(one.head.h, beside.height) >= TASTE.differ + 0.02;
        framed = tries.find(apart) ?? tries[0];
        // Filmed so low that its pixels run out before the face is where it belongs: a softer picture for nothing, and no room left for the captions.
        if (framed.enlarged > 1.02 && framed.head.y + framed.head.h / 2 > faceBounds(canvas).lowest + 0.12) framed = frameHead(seen.head!, size, canvas, 0, { asFilmed: true });
        transform = framed.transform;
        towards = { x: Math.min(0.8, Math.max(0.2, framed.head.x + framed.head.w / 2)), y: Math.min(0.6, Math.max(0.2, framed.head.y + framed.head.h / 2)) };
      }
      const grade = seen && (isDark(seen) || isDim(seen)) && !mine[0].colorGrading ? { colorGrading: liftFor(seen) } : {};
      let clips = mine.map((clip) => ({ ...clip, ...grade, transform: structuredClone(transform), metadata: { ...clip.metadata, ...(framed ? { planFramed: true, planFace: "measured" } : {}), ...(visual?.held ? { held: true } : {}) } }) as Clip);
      const by = size?.width ? Math.min(TASTE.push.by, pushRoom(transform, size, canvas)) : 0;
      if (push && by >= 0.03) clips = pushOver(clips, facts, by, towards);
      before = framed ? { mediaId: mine[mine.length - 1].mediaId, height: framed.head.h * (push ? 1 + by : 1), end: piece.end } : null;
      done.push(...clips);
    });
    // Under a picture nobody sees the framing; the sound goes on.
    const under = parts.filter((clip) => !done.some((item) => item.id === clip.id));
    if (under.some((clip) => clip.startTime + clip.duration > line.end - 0.05)) before = null;
    return { lineId: line.lineId, clips: [...[...done, ...under].sort((a, b) => a.startTime - b.startTime), ...others, ...pictures] };
  });
  return { lines: dressed, added };
}
