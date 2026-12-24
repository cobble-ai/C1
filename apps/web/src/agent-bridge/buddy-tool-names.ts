/** The ideas buddy for the agent (prompt 26), handled by buddy-tools.ts. Kept apart so session.ts can load that file lazily. */
export const BUDDY_TOOLS = new Set(["memory_read", "remember", "forget", "saved_creators", "buddy_research", "ideas"]);
