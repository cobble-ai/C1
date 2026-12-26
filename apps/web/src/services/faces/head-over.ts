/** One head for a stretch of a file, out of what its pictures showed: where it is, how much of it the footage cut off, and how bright it all is. */
import type { SeenHead, TasteBox } from "@openreel/core";
import { believed, type Head } from "./face-boxes";
import type { Look } from "./face-reader";

/** The whole head: what the footage's own top edge cut off is put back, so it isn't taken for a small one. */
export function wholeHead(head: Head): TasteBox {
  const h = head.above ? head.h / (1 - Math.min(0.6, head.above)) : head.h;
  return { x: head.x, y: head.y + head.h - h, w: head.w, h };
}
const middle = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

/** Undefined when nobody could look; `head: null` when somebody looked and there is no face. `talking`: weak finds count when they keep turning up. */
export function headOver(samples: ReadonlyArray<readonly [number, Look]>, talking = true): SeenHead | undefined {
  const read = samples.filter(([, look]) => look.heads);
  const light = samples.flatMap(([, look]) => (look.glance ? [look.glance.light] : []));
  if (!read.length) return undefined;
  const kept = believed(read.map(([at, look]) => [at, talking ? look.heads : look.heads!.filter((head) => !head.likely)] as const));
  const largest = kept.flatMap(([, heads]) => [...heads].sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 1));
  const brightness = light.length ? { light: Math.round((light.reduce((sum, value) => sum + value, 0) / light.length) * 1000) / 1000 } : {};
  if (!largest.length || largest.length < read.length * 0.25) return { head: null, ...brightness };
  // The middle one, by size and by place: one odd picture doesn't decide where the face is.
  const whole = largest.map(wholeHead);
  const head: TasteBox = { x: middle(whole.map((one) => one.x)), y: middle(whole.map((one) => one.y)), w: middle(whole.map((one) => one.w)), h: middle(whole.map((one) => one.h)) };
  const lights = largest.flatMap((one) => (one.light === undefined ? [] : [one.light]));
  return { head, cut: middle(largest.map((one) => one.above ?? 0)), ...brightness, ...(lights.length ? { faceLight: middle(lights) } : {}) };
}
