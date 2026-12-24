/**
 * When a message was sent, the way a chat says it: "just now", "5 min ago", "9 hours ago", "2 days ago", then the date.
 * The full date and time goes in the title.
 */
import { translateNow } from "@openreel/i18n/translate";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function relativeTime(at: number, now = Date.now()): string {
  const ago = Math.max(0, now - at);
  if (ago < MINUTE) return translateNow("just now");
  if (ago < HOUR) return translateNow("{count} min ago", { count: Math.floor(ago / MINUTE) });
  if (ago < DAY) {
    const hours = Math.floor(ago / HOUR);
    return hours === 1 ? translateNow("1 hour ago") : translateNow("{count} hours ago", { count: hours });
  }
  if (ago < 7 * DAY) {
    const days = Math.floor(ago / DAY);
    return days === 1 ? translateNow("1 day ago") : translateNow("{count} days ago", { count: days });
  }
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "short", ...(new Date(at).getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });
}

/** The full date and time, for the title. */
export function fullTime(at: number): string {
  return new Date(at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
