/**
 * Reads a brand token for code that cannot use var(), such as canvas drawing.
 * Falls back to a CSS colour keyword so no hex lives outside the token files.
 */
export function cssVar(name: string, fallback = "black"): string {
  if (typeof document === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}
