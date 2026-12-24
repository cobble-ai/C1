/**
 * The one line at the top of Home (prompt 26, part 3): like a friend's text, at most one a day, and nothing when there
 * is nothing real to say. Never a streak, never guilt: after 30 days of quiet it is quiet too.
 */
import { compareWithUsual, type BuddyReel } from "@openreel/agent-bridge/buddy-types";
import { dayKey } from "../posted";

export type Nudge =
  | { kind: "reels"; handle: string; count: number; times?: number }
  | { kind: "days"; days: number };

export interface NudgeState {
  /** The day the last one was shown, and what it was. */
  day?: string;
  nudge?: Nudge;
  /** Closed by the person: nothing more that day. */
  closed?: boolean;
  /** Reels and videos already mentioned: each is said once. */
  reels: string[];
  videos: string[];
}

export const QUIET_DAYS = { from: 5, to: 30 } as const;
/** Doing better is only worth saying from here. */
export const BETTER_TIMES = 2;
const DAY = 86_400_000;

/** The nudge for now, and what to keep. The same one stays all day. */
export function nudgeFor(input: { now: number; reels: readonly BuddyReel[]; lastVideo?: { id: string; at: number }; state: NudgeState }): { nudge: Nudge | null; state: NudgeState } {
  const { now, state } = input;
  const today = dayKey(now);
  if (state.day === today) return { nudge: state.closed ? null : state.nudge ?? null, state };
  const fresh = input.reels.filter((reel) => reel.fresh && !state.reels.includes(reel.code) && now - reel.foundAt < 3 * DAY);
  if (fresh.length) {
    const byHandle = new Map<string, BuddyReel[]>();
    for (const reel of fresh) byHandle.set(reel.handle, [...(byHandle.get(reel.handle) ?? []), reel]);
    const rows = [...byHandle].map(([handle, list]) => ({ handle, list, times: Math.max(0, ...list.map((reel) => compareWithUsual(reel, input.reels)?.times ?? 0)) }));
    rows.sort((a, b) => b.times - a.times || b.list.length - a.list.length);
    const [best] = rows;
    const nudge: Nudge = { kind: "reels", handle: best.handle, count: best.list.length, ...(best.times >= BETTER_TIMES ? { times: Math.round(best.times) } : {}) };
    return { nudge, state: { ...state, day: today, nudge, closed: false, reels: [...state.reels, ...fresh.map((reel) => reel.code)].slice(-300) } };
  }
  const last = input.lastVideo;
  if (last && !state.videos.includes(last.id)) {
    const days = Math.floor((now - last.at) / DAY);
    if (days >= QUIET_DAYS.from && days <= QUIET_DAYS.to) {
      const nudge: Nudge = { kind: "days", days };
      return { nudge, state: { ...state, day: today, nudge, closed: false, videos: [...state.videos, last.id].slice(-100) } };
    }
  }
  return { nudge: null, state };
}

const KEY = "cobble-nudge";
export function readNudge(): NudgeState {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<NudgeState> | null;
    return { ...value, reels: Array.isArray(value?.reels) ? value.reels : [], videos: Array.isArray(value?.videos) ? value.videos : [] };
  } catch { return { reels: [], videos: [] }; }
}
export function writeNudge(state: NudgeState): void {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* then it may be said twice */ }
}
