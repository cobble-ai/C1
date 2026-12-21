/**
 * The brief (prompt 18): what the video is before it is lines. One line each for Story (what happened, in the
 * person's words), Angle (the way in), Format and Hook, and the stage the script is at: Angle → Format & hook →
 * Script → Shots. Stored on the plan next to the lines (`VideoPlan.brief`) so later steps can read it; the parser,
 * the plan text format and the cut check never look at it.
 *
 * Each line says who chose it: the person (picked a card, typed it, or told the agent), or Claude, when the person
 * said "just write it" and Claude filled the line with its best pick. A Claude pick is labelled as one.
 */

export type BriefField = "story" | "angle" | "format" | "hook";
export type BriefStage = "angle" | "format" | "script" | "shots";
export type BriefBy = "person" | "claude";

export const BRIEF_FIELDS: readonly BriefField[] = ["story", "angle", "format", "hook"];
export const BRIEF_STAGES: readonly BriefStage[] = ["angle", "format", "script", "shots"];

export interface BriefLine {
  readonly text: string;
  readonly by: BriefBy;
}

export interface PlanBrief {
  readonly story?: BriefLine;
  readonly angle?: BriefLine;
  readonly format?: BriefLine;
  readonly hook?: BriefLine;
  /** The stage on screen now. */
  readonly stage: BriefStage;
  /** The furthest stage reached; stages before it are done and can be clicked to go back. */
  readonly reached: BriefStage;
  /** "Script: yours" (prompt 20): the person pasted their own script. Claude never rewrites its lines unasked. */
  readonly yours?: boolean;
}

/** What may change in one go: any field (null clears it), and the stage when it is set by hand. */
export interface BriefPatch {
  readonly story?: BriefLine | null;
  readonly angle?: BriefLine | null;
  readonly format?: BriefLine | null;
  readonly hook?: BriefLine | null;
  readonly stage?: BriefStage;
  readonly yours?: boolean;
}

/** A brief line can be this long; anything longer is a script, not a brief. */
export const BRIEF_LINE_MAX = 400;

const stageIndex = (stage: BriefStage) => BRIEF_STAGES.indexOf(stage);
const later = (a: BriefStage, b: BriefStage): BriefStage => (stageIndex(a) >= stageIndex(b) ? a : b);
const isStage = (value: unknown): value is BriefStage => typeof value === "string" && (BRIEF_STAGES as readonly string[]).includes(value);

function lineProblem(value: unknown, field: BriefField): string | null {
  if (value === undefined) return null;
  if (!value || typeof value !== "object") return `The brief's ${field} must be an object with text and by.`;
  const line = value as Partial<BriefLine>;
  if (typeof line.text !== "string" || !line.text.trim()) return `The brief's ${field} needs some words.`;
  if (line.text.length > BRIEF_LINE_MAX) return `The brief's ${field} is over ${BRIEF_LINE_MAX} characters.`;
  if (line.by !== "person" && line.by !== "claude") return `The brief's ${field}: by must be person or claude.`;
  return null;
}

/** The problem with a stored brief, in plain words, or null when it is fine (or absent). */
export function briefProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "The brief must be an object.";
  const brief = value as Record<string, unknown>;
  for (const field of BRIEF_FIELDS) {
    const problem = lineProblem(brief[field], field);
    if (problem) return problem;
  }
  if (brief.yours !== undefined && typeof brief.yours !== "boolean") return "The brief's yours must be true or false.";
  if (!isStage(brief.stage)) return "The brief's stage must be angle, format, script or shots.";
  if (!isStage(brief.reached)) return "The brief's reached stage must be angle, format, script or shots.";
  return null;
}

/** The problem with a patch, or null. */
export function briefPatchProblem(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "The brief change must be an object.";
  const patch = value as Record<string, unknown>;
  const unknownKey = Object.keys(patch).find((k) => k !== "stage" && k !== "yours" && !(BRIEF_FIELDS as readonly string[]).includes(k));
  if (unknownKey) return `The brief has no field ${unknownKey}.`;
  for (const field of BRIEF_FIELDS) {
    if (patch[field] === null) continue;
    const problem = lineProblem(patch[field], field);
    if (problem) return problem;
  }
  if (patch.yours !== undefined && typeof patch.yours !== "boolean") return "yours must be true or false.";
  if (patch.stage !== undefined && !isStage(patch.stage)) return "The stage must be angle, format, script or shots.";
  return null;
}

/** The stage the brief's lines call for: the first choice still missing, else the script. */
export function naturalStage(brief: Pick<PlanBrief, "angle" | "format" | "hook"> | undefined): BriefStage {
  if (!brief?.angle) return "angle";
  if (!brief.format || !brief.hook) return "format";
  return "script";
}

/**
 * The brief after a change. A stage given by hand wins (going back to Angle to look again). Otherwise the stage
 * follows the lines: the first choice still missing, or the script once angle, format and hook are chosen; with a
 * draft already written it stays at the furthest stage reached.
 */
export function nextBrief(prev: PlanBrief | undefined, patch: BriefPatch, lineCount: number): PlanBrief {
  const fields: Partial<Record<BriefField, BriefLine>> = {};
  for (const field of BRIEF_FIELDS) {
    const value = field in patch ? patch[field] : prev?.[field];
    if (value) fields[field] = { text: value.text.trim(), by: value.by };
  }
  const reachedBefore = prev?.reached ?? "angle";
  let stage: BriefStage;
  if (patch.stage) stage = patch.stage;
  else {
    const changed = BRIEF_FIELDS.some((f) => f in patch);
    const natural = naturalStage(fields);
    if (!changed && prev) stage = prev.stage;
    else if (natural === "script" && lineCount > 0) stage = later(reachedBefore, "script");
    else stage = natural;
  }
  const yours = "yours" in patch ? patch.yours : prev?.yours;
  return { ...fields, stage, reached: later(reachedBefore, stage), ...(yours ? { yours: true } : {}) };
}

/** A stage is done once it is behind the furthest stage reached, or its choice is made. */
export function stageDone(brief: PlanBrief, stage: BriefStage): boolean {
  if (stage === "angle" && brief.angle) return true;
  if (stage === "format" && brief.format && brief.hook) return true;
  return stageIndex(stage) < stageIndex(brief.reached) && stage !== brief.stage;
}

/** The stage a brief line belongs to (clicking the line jumps there). */
export function stageOfField(field: BriefField): BriefStage {
  return field === "angle" || field === "story" ? "angle" : field === "hook" || field === "format" ? "format" : "script";
}

/** True when script lines may be written: angle, format and hook are chosen (by the person or as Claude's pick). */
export function briefAllowsLines(brief: PlanBrief | undefined): boolean {
  return !brief || Boolean(brief.yours) || Boolean(brief.angle && brief.format && brief.hook);
}

/** The brief as plain lines for the agent: each line, who chose it, and the stage. */
export function describeBrief(brief: PlanBrief | undefined): string {
  if (!brief) return "No brief (the person is writing without one).";
  const label: Record<BriefField, string> = { story: "Story", angle: "Angle", format: "Format", hook: "Hook" };
  const rows = BRIEF_FIELDS.map((f) => {
    const line = brief[f];
    return `${label[f]}: ${line ? `“${line.text}”${line.by === "claude" ? " (Claude's pick)" : ""}` : "not chosen yet"}`;
  });
  if (brief.yours) rows.push("Script: the person's own, pasted. Never rewrite, reorder or shorten their lines unless they ask; offer only what is missing (format and hook if not clear, then shots).");
  return [`Brief, stage ${brief.stage}:`, ...rows].join("\n");
}
