/**
 * The second picture a layout needs: a screen recording or B-roll for `face-top-screen-bottom`, `screen-only` and
 * `broll-over-voice`.
 *
 *   1. A clip the person put on the line always wins (pictureChosenBy "person").
 *   2. With descriptions (an agent looked at each Screen and B-roll clip once), the line's shot note and text are
 *      matched to them.
 *   3. Without, the shot note's words are matched to file names. Otherwise, when exactly one unused clip of the
 *      right kind exists, it is used as "suggested".
 *   4. When unsure: "needs-pick" with an empty slot. Empty is better than wrong.
 *
 * A long clip can serve several lines: each takes the next unused stretch of it.
 */
import { DEFAULT_PICTURE_SECONDS, PICTURE_MIN_SHARED_WORDS } from "./plan-match-constants";
import { PICTURE_LAYOUTS, type ClipKind, type ClipSpan, type LayoutId, type PictureStatus } from "./plan-types";

export interface PictureClip {
  readonly mediaId: string;
  readonly name: string;
  readonly kind: ClipKind;
  readonly duration: number;
  readonly description?: string;
  /** Where something happens in it (seconds). B-roll starts there, not on the empty room before it. */
  readonly startsAt?: number;
}

export interface PictureRequest {
  readonly lineId: string;
  readonly layout: LayoutId;
  readonly text: string;
  readonly shotNote?: string;
  /** How long the picture has to run (the line's speech), seconds. */
  readonly seconds?: number;
}

export interface PictureResult {
  readonly picture?: ClipSpan;
  readonly status: PictureStatus;
  readonly chosenBy: "cobble" | "person";
}

/** The kinds a layout's picture can be, best first. */
export function pictureKindsFor(layout: LayoutId): readonly ClipKind[] {
  if (layout === "screen-only") return ["screen"];
  if (layout === "broll-over-voice") return ["broll"];
  if (layout === "face-top-screen-bottom") return ["screen", "broll"];
  return [];
}

export const needsPicture = (layout: LayoutId) => PICTURE_LAYOUTS.has(layout);

const STOP = new Set(
  (
    "the a an and or of on in to my i it is this that with for at from by me you your we our so here there what " +
    "how just then now right show showing shot shots over under top bottom face voice close up full frame half " +
    "while when as be are was get got its into out about some one 1 two 2 his her their them they he she do does " +
    "not no yes very really"
  ).split(" "),
);
/** Words every such file name has, which say nothing about what it shows. */
const NAME_NOISE = new Set(
  "screen recording record broll b roll clip video footage img vid mov mp4 m4v webm mkv take final copy at am pm export edit".split(" "),
);

function stem(word: string): string {
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** Content words of free text, stemmed. */
export function contentWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    out.add(stem(raw));
  }
  return out;
}

/** Content words of a file name: extension and noise dropped, camelCase and separators split. */
export function nameWords(name: string): Set<string> {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/([a-z])([A-Z])/g, "$1 $2");
  const out = new Set<string>();
  for (const w of contentWords(base)) if (!NAME_NOISE.has(w)) out.add(w);
  return out;
}

const shared = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
};

/** Where a clip's first use as a picture starts: where something happens in it, when that is known and it fits. */
export function pictureStart(clip: Pick<PictureClip, "startsAt" | "duration">, seconds: number): number {
  const start = clip.startsAt ?? 0;
  if (!(start > 0) || !(clip.duration > 0)) return 0;
  return Math.max(0, Math.min(start, clip.duration - seconds));
}

/** The one clip that shares the most words with the query, if it is strictly ahead. */
function uniqueBest(clips: readonly PictureClip[], query: Set<string>, wordsOf: (c: PictureClip) => Set<string>): PictureClip | undefined {
  if (query.size === 0) return undefined;
  const scored = clips.map((c) => ({ c, n: shared(query, wordsOf(c)) })).sort((a, b) => b.n - a.n);
  if (!scored.length || scored[0].n < PICTURE_MIN_SHARED_WORDS) return undefined;
  if (scored.length > 1 && scored[1].n === scored[0].n) return undefined;
  return scored[0].c;
}

/**
 * Pictures for every request, in plan order. `fixed` holds pictures that must not move (the person's, or lines not
 * being re-matched); their stretches of a clip count as used.
 */
export function matchPictures(
  requests: readonly PictureRequest[],
  clips: readonly PictureClip[],
  fixed: ReadonlyMap<string, { picture?: ClipSpan; status: PictureStatus; chosenBy: "cobble" | "person" }> = new Map(),
): Map<string, PictureResult> {
  const out = new Map<string, PictureResult>();
  /** Next free second in each clip. */
  const cursor = new Map<string, number>();
  for (const f of fixed.values()) {
    if (f.picture) cursor.set(f.picture.mediaId, Math.max(cursor.get(f.picture.mediaId) ?? 0, f.picture.sourceOut));
  }
  for (const request of requests) {
    const kept = fixed.get(request.lineId);
    if (kept) {
      out.set(request.lineId, kept);
      continue;
    }
    const kinds = pictureKindsFor(request.layout);
    if (!kinds.length) continue;
    const seconds = request.seconds && request.seconds > 0 ? request.seconds : DEFAULT_PICTURE_SECONDS;
    const fits = (c: PictureClip) => {
      const at = cursor.get(c.mediaId);
      return at === undefined || at + seconds <= c.duration + 0.05;
    };
    const pool = clips.filter((c) => kinds.includes(c.kind) && fits(c));
    const take = (clip: PictureClip, status: PictureStatus): PictureResult => {
      const from = cursor.get(clip.mediaId) ?? pictureStart(clip, seconds);
      const to = Math.min(clip.duration > 0 ? clip.duration : from + seconds, from + seconds);
      cursor.set(clip.mediaId, to);
      return { picture: { mediaId: clip.mediaId, sourceIn: from, sourceOut: to }, status, chosenBy: "cobble" };
    };
    const described = pool.filter((c) => c.description?.trim());
    const query = contentWords(`${request.shotNote ?? ""} ${request.text}`);
    let result: PictureResult | undefined;
    if (described.length) {
      const best = uniqueBest(described, query, (c) => contentWords(c.description ?? ""));
      if (best) result = take(best, "matched");
    }
    if (!result && request.shotNote?.trim()) {
      const best = uniqueBest(pool, contentWords(request.shotNote), (c) => nameWords(c.name));
      if (best) result = take(best, "matched");
    }
    if (!result) {
      for (const kind of kinds) {
        const unused = clips.filter((c) => c.kind === kind && !cursor.has(c.mediaId));
        if (unused.length === 1) {
          result = take(unused[0], "suggested");
          break;
        }
        if (unused.length > 1) break;
      }
    }
    out.set(request.lineId, result ?? { status: "needs-pick", chosenBy: "cobble" });
  }
  return out;
}
