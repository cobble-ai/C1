/**
 * Home's streak (prompt 21): a calendar of the days a video was exported (and marked posted), one small square a day,
 * a column a week, and the streak in weeks: consecutive calendar weeks with at least one export, ending this week or
 * last week (so a streak is not lost on Monday morning before this week's video). Weeks start on Monday. All local
 * time; everything is derived from the journey's exports and the posted marks, nothing new is stored.
 */
import { dayKey, type PostedMark } from "./posted";

export const GRID_WEEKS = 16;

/** Local midnight of the day `at` falls on. */
function startOfDay(at: number): Date {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Local midnight of the Monday of the week `at` falls in. */
export function weekStart(at: number): Date {
  const day = startOfDay(at);
  const back = (day.getDay() + 6) % 7; // Monday 0 … Sunday 6
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - back);
}

/** Adds whole calendar days (safe across daylight-saving changes). */
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * The streak in weeks: how many consecutive weeks, ending this week (or last week, when this week has no export yet),
 * have at least one export. 0 when neither this week nor last week has one.
 */
export function weekStreak(exportTimes: readonly number[], now = Date.now()): number {
  const weeks = new Set(exportTimes.filter((at) => at <= now).map((at) => dayKey(weekStart(at))));
  let week = weekStart(now);
  if (!weeks.has(dayKey(week))) week = addDays(week, -7);
  let count = 0;
  while (weeks.has(dayKey(week))) {
    count += 1;
    week = addDays(week, -7);
  }
  return count;
}

export interface GridDay {
  /** YYYY-MM-DD, local. */
  day: string;
  /** Local midnight of the day, as a time. */
  at: number;
  /** Different videos exported that day. */
  videos: number;
  posted: boolean;
  /** After today: drawn empty and not counted. */
  future: boolean;
}

/** Export times by project, for the grid: a video exported twice in one day counts once that day. */
export interface DatedExport {
  projectId: string;
  at: number;
}

/**
 * The grid: `weeks` columns of seven days (Monday first), the last column being this week. A day is made when any
 * video was exported that day, posted when a video was marked posted that day.
 */
export function streakGrid(exports: readonly DatedExport[], posted: readonly PostedMark[], now = Date.now(), weeks = GRID_WEEKS): GridDay[][] {
  const made = new Map<string, Set<string>>();
  for (const record of exports) {
    const key = dayKey(record.at);
    if (!made.has(key)) made.set(key, new Set());
    made.get(key)!.add(record.projectId);
  }
  const postedDays = new Set(posted.map((mark) => mark.day));
  const today = startOfDay(now).getTime();
  const first = addDays(weekStart(now), -7 * (weeks - 1));
  return Array.from({ length: weeks }, (_, column) =>
    Array.from({ length: 7 }, (_, row) => {
      const date = addDays(first, column * 7 + row);
      const key = dayKey(date);
      const future = date.getTime() > today;
      return { day: key, at: date.getTime(), videos: future ? 0 : made.get(key)?.size ?? 0, posted: !future && postedDays.has(key), future };
    }),
  );
}

/** The grid's totals, for its summary label. */
export function gridTotals(grid: readonly GridDay[][]): { videos: number; days: number; posted: number } {
  const days = grid.flat();
  return {
    videos: days.reduce((sum, day) => sum + day.videos, 0),
    days: days.filter((day) => day.videos > 0).length,
    posted: days.filter((day) => day.posted).length,
  };
}

