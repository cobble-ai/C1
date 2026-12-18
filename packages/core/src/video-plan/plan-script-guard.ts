/**
 * Never overwriting the person's own words: a line with editedByPerson stays as it is unless the
 * person agreed. Pure, so the agent tools and the tests share one rule.
 */
import type { PlanLine } from "./plan-types";
import { lineLabels } from "./plan-state";

export interface OverwriteConflict {
  readonly lineId: string;
  /** "Hook", "2": how the person reads the line's place. */
  readonly label: string;
  readonly text: string;
}

const same = (a: string, b: string) => a.trim() === b.trim();

/**
 * Lines the person wrote that `next` would remove or reword. A line is kept when `next` has a line
 * with its id and the same words (a changed layout, shot note or place does not count).
 */
export function overwriteConflicts(current: readonly PlanLine[], next: readonly Pick<PlanLine, "id" | "text">[]): OverwriteConflict[] {
  const labels = lineLabels(current);
  const byId = new Map(next.map((l) => [l.id, l]));
  const out: OverwriteConflict[] = [];
  current.forEach((line, i) => {
    if (!line.editedByPerson) return;
    const kept = byId.get(line.id);
    if (!kept || !same(kept.text, line.text)) out.push({ lineId: line.id, label: labels[i], text: line.text });
  });
  return out;
}

/** The question the agent should put to the person, in their words: "Line 2 is yours. Replace it with ...?" */
export function overwriteQuestion(conflict: OverwriteConflict): string {
  const name = conflict.label === "Hook" || conflict.label === "End" ? `The ${conflict.label.toLowerCase()}` : `Line ${conflict.label}`;
  return `${name} is yours (“${conflict.text.length > 60 ? `${conflict.text.slice(0, 57).trimEnd()}…` : conflict.text}”).`;
}
