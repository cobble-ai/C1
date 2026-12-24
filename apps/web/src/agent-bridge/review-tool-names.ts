/** Check the cut for the agent (prompt 25), handled by review-tools.ts. Kept apart so session.ts can load that file lazily. */
export const REVIEW_TOOLS = new Set(["review_cut", "watch_cut", "measure_sound", "fix_finding"]);
