/** Numbers and times for Instagram posts, in plain words. Pure: no bridge, no stores (so tool handlers can use it). */

/** "3 days ago", "5 h ago". */
export function timeSince(seconds: number | null, now = Date.now()): string {
  if (!seconds) return "";
  const s = Math.max(0, Math.round(now / 1000 - seconds));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86_400 * 30) return `${Math.round(s / 86_400)} d ago`;
  if (s < 86_400 * 365) return `${Math.round(s / (86_400 * 30))} mo ago`;
  return `${Math.round(s / (86_400 * 365))} y ago`;
}

/** 1234567 → "1.2M", 40100 → "40.1K". */
export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "";
  if (n >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${+(n / 1e3).toFixed(1)}K`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}K`;
  return String(n);
}
