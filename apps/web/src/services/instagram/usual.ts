/**
 * "17× their usual likes (their last 12 average 2.4K)" (prompt 20, part 4): a reel against the creator's other
 * loaded posts. Worked out only from what was loaded, and only with at least 6 other posts that show likes. Views
 * are used instead when both have them (signed in); logged out Instagram gives none, so it's likes.
 */
import type { IgPost, IgReel } from "./ig-api";
import { compact } from "./ig-format";

export const USUAL_MIN_POSTS = 6;
/** How many of the creator's other posts the average uses, newest first. */
export const USUAL_POSTS = 12;

export interface Usual {
  metric: "views" | "likes";
  /** The reel's number divided by the average, e.g. 17.2. */
  times: number;
  average: number;
  count: number;
}

export function usualComparison(reel: Pick<IgReel, "code" | "views" | "likes">, posts: readonly Pick<IgPost, "code" | "views" | "likes" | "postedAt">[]): Usual | null {
  const others = posts.filter((post) => post.code !== reel.code).sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0));
  for (const metric of ["views", "likes"] as const) {
    const value = reel[metric];
    if (value === null || value === undefined) continue;
    const numbers = others.map((post) => post[metric]).filter((n): n is number => typeof n === "number").slice(0, USUAL_POSTS);
    if (numbers.length < USUAL_MIN_POSTS) continue;
    const average = numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
    if (average <= 0) continue;
    return { metric, times: value / average, average, count: numbers.length };
  }
  return null;
}

/** "17× their usual likes (their last 12 average 2.4K)", "half their usual views (…)", "about their usual likes (…)". */
export function usualWords(usual: Usual): string {
  const tail = `(their last ${usual.count} average ${compact(Math.round(usual.average))})`;
  const what = `their usual ${usual.metric}`;
  if (usual.times >= 1.5) return `${usual.times >= 10 ? Math.round(usual.times) : Math.round(usual.times * 10) / 10}× ${what} ${tail}`;
  if (usual.times <= 0.67) return `${usual.times < 0.15 ? "far below" : `${Math.round(usual.times * 100)}% of`} ${what} ${tail}`;
  return `about ${what} ${tail}`;
}
