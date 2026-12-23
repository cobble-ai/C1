/**
 * A canvas (prompt 22): a view of a video's plan, drawn by an HTML page in a sandbox. Saved on the project beside the
 * plan, never inside it, so undoing a plan edit never takes a canvas back and a canvas has an undo of its own.
 * The plan stays the only copy of the lines: a canvas holds its title and its page, never the plan's words.
 */
export interface PlanCanvas {
  readonly id: string;
  readonly title: string;
  /** A built-in template id, or a saved template id (mine:…): drawn with that template's current page. */
  readonly template?: string;
  /** A custom canvas's own page. */
  readonly html?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Canvases read from a saved project: anything that is not a canvas is dropped. */
export function migratePlanCanvases(raw: unknown): PlanCanvas[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.filter((item): item is PlanCanvas =>
    Boolean(item) && typeof item === "object" && typeof item.id === "string" && typeof item.title === "string"
    && (typeof item.template === "string" || typeof item.html === "string"));
  return out.length ? out : undefined;
}
