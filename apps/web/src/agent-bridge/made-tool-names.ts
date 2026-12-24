/** Made clips for the agent (prompt 27), handled by made-tools.ts. Kept apart so session.ts can load that file lazily. */
export const MADE_TOOLS = new Set(["make_templates", "make_clip", "edit_made_clip", "look_at_frame"]);
/** The ones that change the cut. */
export const MADE_EDITS = new Set(["make_clip", "edit_made_clip"]);
