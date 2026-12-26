/** The buddy's research (prompt 26): what the bridge keeps and answers. Pure types, limits and sums, shared with the editor. */
import type { IgErrorKind, IgQuestion } from "./ig-types";

/** The most the buddy asks of Instagram in one day, for every saved creator together. */
export const BUDDY_LIMITS = { profileChecks: 10, reelStudies: 5 } as const;
/** After the first check, at most this often. */
export const BUDDY_EVERY_MS = 6 * 60 * 60 * 1000;
/** A bridge restarted minutes after a check does not check the same creator again. */
export const BUDDY_FRESH_MS = 30 * 60 * 1000;
/** How many creators can be saved: one check each a day still fits the limit. */
export const MAX_CREATORS = 10;
/** On the first check of a creator, only reels this new count as new. */
export const FIRST_CHECK_DAYS = 14;
export const FIRST_CHECK_REELS = 3;
/** A creator's usual needs at least this many of their other reels with numbers. */
export const USUAL_MIN = 6;
export const USUAL_REELS = 12;

/** Signs that Instagram wants Cobble to stop: the first one ends the day. */
export const BLOCK_KINDS: readonly IgErrorKind[] = ["rate_limited", "login_needed", "tool_out_of_date"];

export interface SavedCreator {
  handle: string;
  name: string;
  savedAt: number;
  /** When the buddy last opened their profile. */
  checkedAt?: number;
  /** Why the last check of this one creator failed (private, renamed): the others go on. */
  problem?: string;
  /** The person's own account: their videos, not a creator to learn from. False: they said it isn't theirs. */
  own?: boolean;
}

/** The most reels of one creator opened in a day while another saved creator still has some to open. */
export const ONE_CREATOR_REELS = 3;

/** One reel of a saved creator. `opened`: its page was read, so its numbers are known. */
export interface BuddyReel {
  code: string;
  handle: string;
  url: string;
  postedAt: number | null;
  /** New since the last check: to be studied. */
  fresh: boolean;
  foundAt: number;
  opened?: boolean;
  /** When its numbers were read. */
  readAt?: number;
  /** The video is in the bridge's folder. */
  downloaded?: boolean;
  /** The editor has read it (words, cuts, frames) and its ideas were asked for. */
  used?: boolean;
  likes: number | null;
  comments: number | null;
  views: number | null;
  /** Only to check that no idea copies it. */
  caption: string;
  questions: IgQuestion[];
  commentsRead: number;
}

export interface BuddyDay {
  /** YYYY-MM-DD on this computer. */
  date: string;
  profileChecks: number;
  reelStudies: number;
  requests: number;
  /** Reels opened today, by creator, so one doesn't use up the day while others wait. */
  studied?: Record<string, number>;
  /** Instagram said no: nothing more until tomorrow. */
  stopped?: { at: number; kind: IgErrorKind; message: string };
}

export interface BuddyRun {
  at: number;
  why: "start" | "schedule" | "asked";
  checked: string[];
  found: string[];
  requests: number;
  /** In plain words, when it ended early. */
  note?: string;
}

export interface BuddyStatus {
  creators: SavedCreator[];
  reels: BuddyReel[];
  day: BuddyDay;
  limits: { profileChecks: number; reelStudies: number };
  running: boolean;
  /** Waiting for a chat or edit run to finish. */
  waiting: boolean;
  lastRun?: BuddyRun;
  /** When it checks by itself next, while Cobble is open. */
  nextAt?: number;
}

export interface Better {
  metric: "views" | "likes";
  times: number;
  average: number;
  count: number;
  /** The one thing in the numbers that differs most, or null when nothing does. */
  reason: { what: "comments"; value: number; usual: number } | null;
}

const mean = (list: readonly number[]) => list.reduce((sum, n) => sum + n, 0) / list.length;

/**
 * "Why did this one do better?": a reel against the same creator's last 12 others. Null with fewer than 6 that have
 * numbers: Cobble then says it can't tell yet. The reason is only ever something measured.
 */
export function compareWithUsual(reel: BuddyReel, all: readonly BuddyReel[]): Better | null {
  const others = all
    .filter((other) => other.handle === reel.handle && other.code !== reel.code && other.opened)
    .sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0))
    .slice(0, USUAL_REELS);
  for (const metric of ["views", "likes"] as const) {
    const value = reel[metric];
    const numbers = others.map((other) => other[metric]).filter((n): n is number => typeof n === "number");
    if (typeof value !== "number" || numbers.length < USUAL_MIN) continue;
    const average = mean(numbers);
    if (average <= 0) continue;
    const talk = (one: BuddyReel) => (typeof one.comments === "number" && one.likes ? (one.comments / one.likes) * 1000 : null);
    const mine = talk(reel);
    const theirs = others.map(talk).filter((n): n is number => n !== null);
    const usual = theirs.length >= USUAL_MIN ? mean(theirs) : 0;
    const reason = mine !== null && usual > 0 && mine / usual >= 1.5 ? { what: "comments" as const, value: Math.round(mine), usual: Math.round(usual) } : null;
    return { metric, times: value / average, average, count: numbers.length, reason };
  }
  return null;
}

/** How many of a creator's other reels have numbers so far. */
export const knownReels = (reel: BuddyReel, all: readonly BuddyReel[]): number =>
  all.filter((other) => other.handle === reel.handle && other.code !== reel.code && other.opened && (other.views ?? other.likes) !== null).length;

/** The shapes an idea may borrow from a reel. Never shown as a fact about that reel: picked from this list, two in eight still didn't fit it. */
export const REEL_SHAPES = [
  "a list, one thing at a time", "one thing from start to finish", "a day or a trip, told in order", "a question first, then the answer", "a claim first, then the proof", "before and after",
  "a story told to the camera", "a voice over what we see", "words on the picture", "hands at work, close up", "a tour of one place", "two people talking",
] as const;
