/**
 * Home's streak (prompt 21): the days a video was exported over the last 16 weeks, one small square a day and a
 * column a week (Monday at the top), and the streak counted in weeks. A posted day is a little stronger than a made
 * one. Quiet on purpose: no orange (Home's one orange is Plan a video), not clickable. Hidden until the first export.
 */
import { useCallback, useMemo, useState } from "react";
import { useLanguage, useT } from "@openreel/i18n/react";
import { allExports, allJourneys } from "../../services/journey";
import { dayKey, usePostedMarks } from "../../services/posted";
import { GRID_WEEKS, gridTotals, streakGrid, weekStreak, type GridDay } from "../../services/streak";
import { useJourneys } from "../../video-plan/stage-facts";
import { useAway } from "../../hooks/use-away";
import "./streak.css";

type Translate = (source: string, vars?: Record<string, string | number>) => string;

export function videosLabel(count: number, t: Translate): string {
  if (count === 0) return t("No videos");
  return count === 1 ? t("1 video") : t("{count} videos", { count });
}

export function streakLabel(weeks: number, t: Translate): string {
  if (weeks === 0) return t("One video this week starts a streak");
  return weeks === 1 ? t("1 week in a row") : t("{count} weeks in a row", { count: weeks });
}

function level(day: GridDay): "posted" | "made" | "none" {
  if (day.posted) return "posted";
  return day.videos > 0 ? "made" : "none";
}

export function StreakGrid({ now = Date.now() }: { now?: number }) {
  const t = useT();
  const { locale } = useLanguage();
  const journeys = useJourneys();
  const posted = usePostedMarks();
  const exports = useMemo(() => allExports(allJourneys()), [journeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const todayKey = dayKey(now);
  const grid = useMemo(() => streakGrid(exports, posted, now), [exports, posted, todayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const weeks = useMemo(() => weekStreak(exports.map((record) => record.at), now), [exports, todayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const dayName = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" }), [locale]);
  if (!exports.length) return null;

  const totals = gridTotals(grid);
  const summary = t("Last {weeks} weeks: {videos} on {days} days, {posted} posted. {streak}.", {
    weeks: GRID_WEEKS,
    videos: videosLabel(totals.videos, t),
    days: totals.days,
    posted: totals.posted,
    streak: streakLabel(weeks, t),
  });

  return (
    <section className="cb-streak" aria-labelledby="streak-weeks">
      <p id="streak-weeks" className="cb-streak-weeks" data-testid="streak-weeks" data-weeks={weeks}>{streakLabel(weeks, t)}</p>
      <div className="cb-streak-grid" role="img" aria-label={summary} data-testid="streak-grid">
        {grid.map((week) => (
          <div key={week[0].day} className="cb-streak-week">
            {week.map((day) => {
              const state = level(day);
              const what = state === "posted" ? t("{videos}, posted", { videos: videosLabel(day.videos, t) }) : videosLabel(day.videos, t);
              return (
                <span
                  key={day.day}
                  className="cb-streak-day"
                  data-day={day.day}
                  data-level={day.future ? "future" : state}
                  data-today={day.day === todayKey || undefined}
                  title={day.future ? undefined : `${what} · ${dayName.format(day.at)}`}
                />
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

/** In the line above the videos: a dot for each of the last weeks, no words. A tap shows the days and the streak. */
export function StreakDots({ now = Date.now() }: { now?: number }) {
  const t = useT();
  const journeys = useJourneys();
  const posted = usePostedMarks();
  const [open, setOpen] = useState(false);
  const box = useAway(open, useCallback(() => setOpen(false), []));
  const exports = useMemo(() => allExports(allJourneys()), [journeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const todayKey = dayKey(now);
  const weeks = useMemo(() => streakGrid(exports, posted, now).slice(-12), [exports, posted, todayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const streak = useMemo(() => weekStreak(exports.map((record) => record.at), now), [exports, todayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!exports.length) return null;
  const label = streakLabel(streak, t);
  return (
    <div className="cb-hm" ref={box}>
      <button type="button" className="cb-streak-dots" data-testid="streak-open" data-weeks={streak} aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((on) => !on)}>
        {weeks.map((week) => <span key={week[0].day} aria-hidden data-level={week.some((day) => day.posted) ? "posted" : week.some((day) => day.videos > 0) ? "made" : "none"} />)}
        {streak > 0 && <small>{label}</small>}
      </button>
      {open && <div className="cb-streak-pop"><StreakGrid now={now} /></div>}
    </div>
  );
}
