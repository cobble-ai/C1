import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/** Which cut a call is for. Same as in tools.ts; kept here so this file does not import its value (no cycle). */
const versionId = z.string().optional().describe("The version this is for. The check reads the version on screen only; leave it out, or pass the one on screen.");

/** The plan check (prompt 11, part 8): the cut compared with the plan, read-only. */
export const checkTools: BridgeTool[] = [
  {
    name: "plan_check",
    title: "Check the cut against the plan",
    description:
      "Compare the cut on the timeline with the project's video plan, after any hand edit, and say where they differ: lines with no clip (missing), a layout that is not the plan's (read from the tracks and the clips' framing), a clip other than the matched one (only info when the person chose it), a line whose words are no longer all heard (trimmed too far), and lines out of the plan's order. It also lists every change Cobble made that nobody asked for and every build question still on its recommended answer. " +
      "Starts with one summary line to report to the person as it is (\"4 of 6 lines match. 2 need a look, and Cobble made 1 change you didn't ask for.\", or \"Matches your plan.\"), then each open item with its line id and the call that would follow the plan. Never act on an item without asking: hand edits win, and the person chooses Keep the cut or Use the plan in Cut vs your plan. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId }),
  },
];
