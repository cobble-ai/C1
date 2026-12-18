/**
 * The shot checklist: the plan grouped by shot, for filming. "Face, close-up: Hook, End",
 * "Screen recording: lines 1 and 2", "B-roll: laptop, typing (line 3)".
 */
import type { LayoutId, PlanLine } from "./plan-types";
import { lineLabels } from "./plan-state";

export interface ShotGroup {
  /** Stable key for the tick: the layout, plus the note for a shot that needs its own take. */
  readonly key: string;
  readonly layout: LayoutId;
  /** "Face, close-up", "Screen recording", "B-roll: laptop, typing". */
  readonly title: string;
  readonly lineIds: readonly string[];
  /** "Hook, End", "lines 1 and 2". */
  readonly lines: string;
  readonly labels: readonly string[];
}

export const LAYOUT_NAMES: Record<LayoutId, string> = {
  "face-close": "Face, close-up",
  "face-full": "Face, full frame",
  "face-top-screen-bottom": "Face on top, screen below",
  "screen-only": "Screen recording",
  "broll-over-voice": "B-roll",
  custom: "Other shot",
};

const norm = (note: string | undefined) => (note ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Layouts where the shot note says what to film (so each distinct note is its own shot). */
const NOTE_MAKES_SHOT = new Set<LayoutId>(["screen-only", "broll-over-voice", "face-top-screen-bottom", "custom"]);

export function shotKey(line: Pick<PlanLine, "layout" | "shotNote">): string {
  return NOTE_MAKES_SHOT.has(line.layout) && norm(line.shotNote) ? `${line.layout}:${norm(line.shotNote)}` : line.layout;
}

/** "lines 1 and 2", "line 3", "Hook, 2 and End" style phrase from labels. */
export function labelsPhrase(labels: readonly string[]): string {
  const numbers = labels.filter((l) => /^\d+$/.test(l));
  const named = labels.filter((l) => !/^\d+$/.test(l));
  const nums = numbers.length === 0 ? "" : `${numbers.length === 1 ? "line" : "lines"} ${join(numbers)}`;
  if (named.length && !numbers.length) return join(named, ", ");
  if (named.length) return `${join(named, ", ")}, ${nums}`;
  return nums;
}

function join(items: readonly string[], sep = " "): string {
  if (sep === ", ") return items.join(", ");
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * Groups lines by shot, in the order each shot first appears. Lines with no spoken words and no
 * note still need their shot, so they are included.
 */
export function groupByShot(lines: readonly PlanLine[]): ShotGroup[] {
  const labels = lineLabels(lines);
  const groups = new Map<string, { layout: LayoutId; note: string; ids: string[]; labels: string[] }>();
  lines.forEach((line, i) => {
    const key = shotKey(line);
    const group = groups.get(key) ?? { layout: line.layout, note: line.shotNote?.trim() ?? "", ids: [], labels: [] };
    group.ids.push(line.id);
    group.labels.push(labels[i]);
    groups.set(key, group);
  });
  return [...groups.entries()].map(([key, g]) => ({
    key,
    layout: g.layout,
    title: NOTE_MAKES_SHOT.has(g.layout) && g.note && g.layout !== "custom" ? `${LAYOUT_NAMES[g.layout]}: ${g.note}` : g.layout === "custom" && g.note ? g.note : LAYOUT_NAMES[g.layout],
    lineIds: g.ids,
    lines: labelsPhrase(g.labels),
    labels: g.labels,
  }));
}

/** The checklist as text for pasting: one line per shot, with a box for ticked or not. */
export function checklistText(groups: readonly ShotGroup[], ticks: Readonly<Record<string, boolean>> = {}): string {
  return groups.map((g) => `[${ticks[g.key] ? "x" : " "}] ${g.title} (${g.lines})`).join("\n");
}
