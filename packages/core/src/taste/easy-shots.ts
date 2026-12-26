/**
 * Easy shots to film (prompt 31): at the Shots stage every line gets one suggestion for a picture that takes a minute
 * with a phone, so the footage exists by the time there is a cut to make. Pure: whoever is asked is the app's business.
 */
import { normaliseText } from "../video-plan/plan-match-normalise";
import { labelsPhrase } from "../video-plan/plan-script-checklist";
import { lineLabels } from "../video-plan/plan-state";
import type { PlanLine } from "../video-plan/plan-types";

export interface EasyShot {
  readonly lineId: string;
  /** What to film, in a few plain words. */
  readonly shot: string;
  readonly kind: "screen" | "clip";
}
export interface EasyShots { readonly key: string; readonly shots: readonly EasyShot[] }

const spoken = (lines: readonly PlanLine[]) => lines.filter((line) => line.text.trim());
/** What they were suggested for: another script, and they are thought of again. */
export const easyShotsKey = (lines: readonly PlanLine[]): string => JSON.stringify(spoken(lines).map((line) => [line.id, normaliseText(line.text).join(" "), line.shotNote ?? ""]));

export const easyShotsText = (lines: readonly PlanLine[]): string =>
  ["The script:", ...spoken(lines).map((line, i) => `l${i + 1}: ${line.text.trim()}${line.shotNote ? `\n  they already plan to film: ${line.shotNote}` : ""}`)].join("\n");

/** The answer, one shot a line at most. Anything that isn't one of the lines, or runs on, is left out. Null when it can't be read. */
export function readEasyShots(raw: string, lines: readonly PlanLine[]): EasyShot[] | null {
  let parsed: { shots?: unknown };
  try { parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as typeof parsed; } catch { return null; }
  if (!Array.isArray(parsed.shots)) return null;
  const items = parsed.shots as Array<Record<string, unknown>>;
  return spoken(lines).flatMap((line, i) => {
    const item = items.find((one) => String(one?.line ?? "").trim().toLowerCase() === `l${i + 1}`);
    const shot = typeof item?.shot === "string" ? item.shot.trim().replace(/\.+$/, "") : "";
    return shot && shot.split(/\s+/).length <= 16 && shot.length <= 110 ? [{ lineId: line.id, shot, kind: item!.kind === "screen" ? "screen" as const : "clip" as const }] : [];
  });
}

export const easyTick = (lineId: string): string => `easy:${lineId}`;
/** The suggestions as text for pasting, under the shots of the plan itself. */
export function easyShotsList(shots: readonly EasyShot[], lines: readonly PlanLine[], ticks: Readonly<Record<string, boolean>> = {}): string {
  return shots.map((one) => `[${ticks[easyTick(one.lineId)] ? "x" : " "}] ${one.shot} (${easyShotLine(one, lines)})`).join("\n");
}
/** "Hook", "Line 3": which line a suggestion is for. */
export const easyShotLine = (shot: EasyShot, lines: readonly PlanLine[]): string => labelsPhrase([lineLabels(lines)[lines.findIndex((line) => line.id === shot.lineId)] ?? ""]);
