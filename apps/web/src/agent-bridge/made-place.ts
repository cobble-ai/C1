/** Where a made clip goes when nobody said: the first place that is clear of every face, all the time it is on screen. */
import { FACE_TOUCH_GUESS, madeFindings, type CodeOverlay, type MadeField, type OverlayParam, type Project } from "@openreel/core";
import { captionsOver } from "../services/faces/caption-clear";
import { overlap, worstCover, type Box, type FaceMoment } from "../services/faces/face-boxes";
import { facesOver } from "../services/faces/faces-over";
import { drawnBox, frameOf, readMade, takesOver, type MadeReading } from "./made-clips";

export type Place = Record<string, OverlayParam>;
export const placeKeys = ["place", "x", "y", "w", "h"] as const;
/** Tried in turn when a template's own place is on a face. */
const NAMED: Place[] = [{ place: "lower half" }, { place: "region", x: 0.06, y: 0.56, w: 0.88, h: 0.265 }, { place: "lower third" }, { place: "top" }];
const SMALLER: Place[] = ["bottom left", "bottom right", "top left", "top right", "left half", "right half"].map((place) => ({ place }));
/** Next to nothing: a place this clear is clear. */
const CLEAR = 0.01;

/** The room left above, below and beside every face, as places: as large as the faces allow, so a graphic there is smaller only when it must be. */
export function roomRound(moments: readonly FaceMoment[], canvas: { width: number; height: number }, captions: Box | null): Place[] {
  const faces = moments.flatMap((moment) => moment.faces);
  if (!faces.length) return [];
  const tall = canvas.height >= canvas.width;
  const down = (value: number) => Math.floor(value * 1000) / 1000, up = (value: number) => Math.ceil(value * 1000) / 1000;
  const gap = 0.015;
  const top = Math.min(...faces.map((face) => face.y)) / canvas.height - gap, bottom = Math.max(...faces.map((face) => face.y + face.h)) / canvas.height + gap;
  const left = Math.min(...faces.map((face) => face.x)) / canvas.width - gap, right = Math.max(...faces.map((face) => face.x + face.w)) / canvas.width + gap;
  const from = tall ? 0.08 : 0.06, side = 0.06;
  const low = captions && captions.y / canvas.height > 0.5 ? Math.min(0.835, captions.y / canvas.height - gap) : 0.835;
  const region = (x: number, y: number, w: number, h: number): Place => ({ place: "region", x: up(x), y: up(y), w: down(w), h: down(h) });
  return [
    ...(low - bottom >= 0.07 ? [region(side, bottom, 1 - 2 * side, low - bottom)] : []),
    ...(top - from >= 0.07 ? [region(side, from, 1 - 2 * side, top - from)] : []),
    ...(1 - side - right >= 0.25 ? [region(right, from, 1 - side - right, low - from)] : []),
    ...(left - side >= 0.25 ? [region(side, from, left - side, low - from)] : []),
  ];
}

export interface Spot { readonly place: Place; readonly reading: MadeReading; readonly box: Box; readonly cover: number; readonly readable: boolean; readonly onCaptions: boolean }

/** The best of the places tried, in their order: clear, readable and off the captions; then clear; then the one that covers least. */
export function bestSpot(spots: readonly Spot[]): Spot | undefined {
  const readable = spots.filter((spot) => spot.readable);
  const from = readable.length ? readable : spots;
  return from.find((spot) => spot.cover <= CLEAR && !spot.onCaptions) ?? from.find((spot) => spot.cover <= CLEAR)
    ?? from.reduce<Spot | undefined>((best, spot) => (!best || spot.cover < best.cover - CLEAR ? spot : best), undefined);
}

/** Among the clear and readable places, the one whose middle is nearest to where it was asked for. */
export function nearestClear(spots: readonly Spot[], asked: Box): Spot | undefined {
  const away = ({ box }: Spot) => Math.hypot(box.x + box.w / 2 - asked.x - asked.w / 2, box.y + box.h / 2 - asked.y - asked.h / 2);
  const clear = spots.filter((spot) => spot.readable && spot.cover <= CLEAR);
  return (clear.some((spot) => !spot.onCaptions) ? clear.filter((spot) => !spot.onCaptions) : clear).sort((a, b) => away(a) - away(b))[0];
}

async function trySpot(overlay: CodeOverlay, project: Project, moments: readonly FaceMoment[], captions: Box | null, place: Place): Promise<Spot | null> {
  const params = { ...overlay.params, ...place };
  const reading = await readMade({ ...overlay, params }, project);
  const box = drawnBox(reading);
  if (reading.error || !box) return null;
  const small = madeFindings([{ id: "", name: "", start: 0, seconds: 99, texts: reading.texts, frame: frameOf(project), face: null }]).some((finding) => finding.kind === "made-small");
  return { place, reading, box, cover: worstCover(moments, box)?.cover ?? 0, readable: !small, onCaptions: captions ? overlap(captions, box) > 0.1 * Math.min(captions.w * captions.h, box.w * box.h) : false };
}

/** The clip's own place for a moment when none is given: the template's. */
const ownPlace = (overlay: CodeOverlay): Place => Object.fromEntries(placeKeys.flatMap((key) => (overlay.params?.[key] === undefined ? [] : [[key, overlay.params[key]]])));

export interface Chosen { readonly spot: Spot; readonly guess: boolean; readonly clear: boolean }

/** A place for a clip nobody placed. Null when faces have no say: it is the whole picture, or nobody is on screen. */
export async function choosePlace(overlay: CodeOverlay, project: Project): Promise<Chosen | null> {
  if (takesOver(overlay)) return null;
  const end = overlay.start + overlay.duration;
  const moments = await facesOver(project, overlay.start, end);
  if (!moments.some((moment) => moment.faces.length)) return null;
  const captions = captionsOver(project, overlay.start, end);
  const guess = moments.some((moment) => moment.guess);
  const spots: Spot[] = [];
  for (const place of [ownPlace(overlay), ...NAMED, ...roomRound(moments, frameOf(project), captions), ...SMALLER]) {
    const spot = await trySpot(overlay, project, moments, captions, place);
    if (spot) spots.push(spot);
    if (spot?.readable && spot.cover <= CLEAR && !spot.onCaptions) break;
  }
  const spot = bestSpot(spots);
  return spot ? { spot, guess, clear: spot.cover <= (guess ? FACE_TOUCH_GUESS : CLEAR) } : null;
}

/** For a place that is on a face: the nearest one that is clear, if there is one. */
export async function clearNear(overlay: CodeOverlay, project: Project, asked: Box): Promise<Spot | undefined> {
  const end = overlay.start + overlay.duration;
  const moments = await facesOver(project, overlay.start, end);
  const captions = captionsOver(project, overlay.start, end);
  const spots: Spot[] = [];
  for (const place of [...NAMED, ...roomRound(moments, frameOf(project), captions), ...SMALLER]) {
    const spot = await trySpot(overlay, project, moments, captions, place);
    if (spot) spots.push(spot);
  }
  return nearestClear(spots, asked);
}

/** A place in the words make_clip and edit_made_clip take. */
export const placeWords = (place: Place): string => (place.place === "region" ? `{ x: ${place.x}, y: ${place.y}, w: ${place.w}, h: ${place.h} }` : `“${String(place.place)}”`);

/** The fields a place needs in the Edit panel. */
export const REGION_FIELDS: MadeField[] = (["x", "y", "w", "h"] as const).map((key, i) => ({ key, label: ["Left", "Top", "Width", "Height"][i], type: "number", min: 0, max: 1, step: 0.01 }));
export const withRegion = (fields: readonly MadeField[], params: Record<string, OverlayParam>): readonly MadeField[] => (params.place === "region" && !fields.some((field) => field.key === "x") ? [...fields, ...REGION_FIELDS] : fields);
