/** The words for where an idea came from and how a reel did, made from the facts only (prompt 26). */
import { USUAL_MIN, compareWithUsual, knownReels, type BuddyReel } from "@openreel/agent-bridge/buddy-types";
import { compact } from "../instagram/ig-format";
import type { IdeaSource } from "./ideas";
import type { Nudge } from "./nudge";

export type Translate = (source: string, vars?: Record<string, string | number>) => string;
const plain: Translate = (source, vars) => source.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? ""));
const DAY = 86_400_000;

/** "Tuesday" within the last week, a date before that. */
export function dayName(postedAt: number | null, now: number, locale?: string): string {
  if (!postedAt) return "";
  const at = postedAt * 1000;
  return new Intl.DateTimeFormat(locale, now - at < 6 * DAY ? { weekday: "long" } : { day: "numeric", month: "short" }).format(at);
}
export const timesLabel = (times: number): string => (times >= 10 || Number.isInteger(times) ? String(Math.round(times)) : times.toFixed(1).replace(/\.0$/, ""));

/** A saved line in the middle of a sentence. Only words that are never a name lose their capital. */
const lower = (text: string) => (/^(You|Your|People|Everyone|Someone|Nobody|The|A|An|It|They|There|This|That|My|Never|Always|One|Two|Three|Some|Most|Every|Last|When|After|Before)\b/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

export function sourceText(source: IdeaSource, t: Translate = plain, now = Date.now(), locale?: string): string {
  switch (source.kind) {
    case "memory": return t("You said {line}", { line: lower(source.text) });
    case "video": return t("Your video “{name}”", { name: source.name });
    case "questions": return source.count === 1
      ? t("A viewer on @{handle}'s reel asked about {about}", { handle: source.handle, about: source.about })
      : t("{count} viewers on @{handle}'s reel asked about {about}", { count: source.count, handle: source.handle, about: source.about });
    case "web": return t("{host}: {about}", { host: source.host, about: source.about });
    case "reel": {
      const day = dayName(source.postedAt, now, locale);
      const who = day ? t("@{handle}'s reel from {day}", { handle: source.handle, day }) : t("@{handle}'s reel", { handle: source.handle });
      const did = source.times === undefined
        ? t("too few numbers yet to say how it's doing")
        : source.times >= 1.2 ? t("did {times}× their usual", { times: timesLabel(source.times) }) : source.times <= 0.8 ? t("did less than their usual") : t("did about their usual");
      const how = source.seconds === undefined || source.cuts === undefined ? ""
        : source.cuts === 0 ? t("{seconds} seconds, no cuts.", { seconds: source.seconds })
        : source.cuts === 1 ? t("{seconds} seconds, 1 cut.", { seconds: source.seconds })
        : t("{seconds} seconds, {cuts} cuts.", { seconds: source.seconds, cuts: source.cuts });
      return how ? `${who} ${source.times === undefined ? `(${did})` : did}. ${how}` : `${who} ${did}`;
    }
  }
}

/** "Why did this one do better?": the numbers, and one measured reason or none. */
export function betterText(reel: BuddyReel, all: readonly BuddyReel[], t: Translate = plain): string {
  if (!reel.opened) return t("Not opened yet. Cobble opens 5 reels a day.");
  const better = compareWithUsual(reel, all);
  if (!better) {
    if (reel.likes === null && reel.views === null) return t("Instagram hides this one's numbers.");
    return t("{likes} likes. Too few numbers to compare yet: {known} of the {need} other reels it needs.", { likes: compact(reel.likes ?? 0), known: Math.min(knownReels(reel, all), USUAL_MIN), need: USUAL_MIN });
  }
  const vars = { value: compact(reel[better.metric] ?? 0), average: compact(Math.round(better.average)), count: better.count, times: timesLabel(Math.round(better.times * 10) / 10) };
  const numbers = better.metric === "views"
    ? t("{value} views so far, {times}× the {average} average of their last {count}.", vars)
    : t("{value} likes so far, {times}× the {average} average of their last {count}.", vars);
  if (better.times < 1.2) return numbers;
  return `${numbers} ${better.reason
    ? t("People talk about it more: {value} comments per 1,000 likes, usually {usual}.", { value: better.reason.value, usual: better.reason.usual })
    : t("Nothing else in its numbers stands out, so I can't say why.")}`;
}

export function nudgeText(nudge: Nudge, t: Translate = plain): string {
  if (nudge.kind === "days") return t("Fancy something quick this week?");
  const { handle, count, times } = nudge;
  if (count === 1) return times ? t("New reel from @{handle}. It's doing {times}× their usual.", { handle, times }) : t("New reel from @{handle}. Want a look?", { handle });
  return times ? t("{count} new reels from @{handle}. One's doing {times}× their usual.", { count, handle, times }) : t("{count} new reels from @{handle}. Want a look?", { count, handle });
}
