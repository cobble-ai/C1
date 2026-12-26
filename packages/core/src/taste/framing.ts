/**
 * Framing (prompt 31, rule 9): where the picture is cropped so that a face sits where a viewer looks, at a size they can
 * read, without ever showing past the edge of the footage or blowing it up past its own pixels. And the slow push:
 * two keyframes that go in towards the face and ease at both ends. The preview and the export draw both the same way.
 */
import type { Keyframe, Transform } from "../types/timeline";
import { drawnRect, fillRect, type LayoutPoint, type LayoutSize } from "../video-plan/plan-layouts";
import { faceBounds, type TasteBox } from "./measure";
import { TASTE } from "./rules";

export type ShotSize = "wide" | "medium" | "close";
export const SHOT_SIZES: readonly ShotSize[] = ["wide", "medium", "close"];
/** The whole head's height in the frame, as a share of it. */
export const sizeOf = (size: ShotSize, frame: LayoutSize): number => {
  const by = frame.width > frame.height ? 1.4 : 1;
  return (size === "wide" ? 0.22 : size === "medium" ? TASTE.face.good : 0.38) * by;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export interface Framed {
  readonly transform: Transform;
  /** Where the head is now, in shares of the frame. */
  readonly head: TasteBox;
  /** Times its own pixels the footage is drawn at. */
  readonly enlarged: number;
}

/** The largest window of the frame's shape in the footage, as shares of it, and how far it may be zoomed before the picture gets soft. */
function room(source: LayoutSize, frame: LayoutSize, slack: number) {
  const aspect = frame.width / frame.height, own = source.width / source.height;
  const w = own > aspect ? aspect / own : 1, h = own > aspect ? 1 : own / aspect;
  return { w, h, most: Math.max(1, (TASTE.enlarge * h * source.height) / frame.height / slack) };
}

/**
 * Frames a talking head. `want` is the head's share of the frame's height. `push` leaves room for one: the picture may
 * go that much closer afterwards and still be sharp.
 */
export function frameHead(head: TasteBox, source: LayoutSize, frame: LayoutSize, want: number, options: { push?: number; /** All of it, only round the face: nothing closer. */ asFilmed?: boolean } = {}): Framed {
  const limit = faceBounds(frame);
  const { w, h, most } = room(source, frame, 1 + (options.push ?? 0));
  const across = head.x + head.w / 2, middle = head.y + head.h / 2;
  const line = frame.width > frame.height ? 0.42 : TASTE.face.line;
  // As close as was asked; closer when that is what it takes to lift a low face or to bring one in from the side.
  const lift = (1 - middle) / (1 - (limit.lowest - 0.03));
  const drop = middle / (limit.highest + 0.02);
  const side = Math.min(across, 1 - across) / 0.32;
  const tall = Math.min(h, (h * 1) / clamp(want / (head.h / h), 1, most), lift, drop, (side / w) * h);
  // Never so close that the head is too large, unless the footage itself is.
  const height = options.asFilmed ? h : clamp(Math.max(tall, head.h / limit.most), h / most, h);
  const zoom = h / height;
  const width = w / zoom;
  // The face on its line, with room above the hair.
  const top = clamp(Math.min(middle - line * height, head.y - TASTE.face.headroom * height), 0, 1 - height);
  const left = clamp(across - width / 2, 0, 1 - width);
  const transform = fillRect(source, { x: 0, y: 0, width: frame.width, height: frame.height }, frame, { x: left + width / 2, y: top + height / 2 }, zoom);
  return { transform, head: { x: (head.x - left) / width, y: (head.y - top) / height, w: head.w / width, h: head.h / height }, enlarged: frame.height / (height * source.height) };
}

/**
 * Fills the frame with a picture that has no talking head in it, round the thing it is about. When that thing is small
 * and it is known how small (`part` of the footage's width), closer, so a phone shows it; never past the footage's pixels.
 */
export function frameSubject(source: LayoutSize, frame: LayoutSize, focus: LayoutPoint = { x: 0.5, y: 0.5 }, part?: number, options: { push?: number } = {}): Transform {
  const { w, most } = room(source, frame, 1 + (options.push ?? 0));
  const zoom = part && part > 0.02 ? clamp((0.6 * w) / part, 1, Math.min(2, most)) : 1;
  return fillRect(source, { x: 0, y: 0, width: frame.width, height: frame.height }, frame, focus, zoom);
}

/** How much closer a clip may still go before the picture gets soft: 0.08 is a full slow push. `most`: more, when somebody asked for more. */
export function pushRoom(transform: Transform, source: LayoutSize, frame: LayoutSize, most: number = TASTE.push.most): number {
  const crop = transform.crop ?? { width: 1 };
  const drawn = drawnRect(transform, source, frame).rect.width / Math.max(1, source.width * crop.width);
  return clamp(TASTE.enlarge / drawn - 1, 0, most);
}

export interface PushOptions {
  /** How much closer it ends: 0.08 is 8%. */
  readonly by?: number;
  /** Seconds in the clip at which it starts, and how long it takes. The rest of the clip stands still. */
  readonly from?: number;
  readonly seconds: number;
  /** What it goes towards, in shares of the frame: the face, or what the shot is about. */
  readonly towards?: LayoutPoint;
  /** Start close and go back instead. */
  readonly out?: boolean;
  readonly newId?: (hint: string) => string;
}

/** The keyframes of a slow push from a clip's own transform. The point it goes towards stays where it is in the frame. */
export function slowPush(transform: Transform, frame: LayoutSize, options: PushOptions): Keyframe[] {
  const { by = TASTE.push.by, from = 0, towards = { x: 0.5, y: 0.5 } } = options;
  const seconds = Math.max(TASTE.push.seconds, options.seconds);
  const newId = options.newId ?? ((hint: string) => `push-${hint}`);
  const close = 1 + by;
  const at = { x: (towards.x - 0.5) * frame.width, y: (towards.y - 0.5) * frame.height };
  const near = {
    scale: { x: transform.scale.x * close, y: transform.scale.y * close },
    position: { x: at.x + (transform.position.x - at.x) * close, y: at.y + (transform.position.y - at.y) * close },
  };
  const [a, b] = options.out ? [near, transform] : [transform, near];
  const round = (value: number) => Math.round(value * 1e4) / 1e4;
  const pair = (property: string, one: number, two: number): Keyframe[] => (Math.abs(one - two) < 1e-6 ? [] : [
    { id: newId(`${property}-a`), time: round(from), property, value: round(one), easing: "ease-in-out" },
    { id: newId(`${property}-b`), time: round(from + seconds), property, value: round(two), easing: "ease-in-out" },
  ]);
  return [
    ...pair("scale.x", a.scale.x, b.scale.x), ...pair("scale.y", a.scale.y, b.scale.y),
    ...pair("position.x", a.position.x, b.position.x), ...pair("position.y", a.position.y, b.position.y),
  ];
}

/** Whether a clip's keyframes are a push of ours and nothing else, so it can be changed or taken away. */
export const isPush = (keyframes: readonly Pick<Keyframe, "id" | "property">[]): boolean => keyframes.length > 0 && keyframes.every((key) => /^push-|-push-/.test(key.id) && /^(scale|position)\./.test(key.property));
