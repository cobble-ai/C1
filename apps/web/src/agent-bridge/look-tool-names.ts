/** What is seen on every word, for the agent (prompt 31), handled by look-tools.ts. Kept apart so session.ts can load that file lazily. */
export const LOOK_TOOLS = new Set(["shot_log", "visual_plan", "frame_shot", "measure_look", "ask_for_footage", "ask_to_keep"]);
/** The one that changes the cut itself. */
export const LOOK_EDITS = new Set(["frame_shot"]);
