import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/**
 * The plan view's matching (prompt 11, part 5): read which clip says each plan line, describe Screen and B-roll clips
 * so lines that need a picture find theirs, and put a clip on a line for the person.
 */
export const planMatchTools: BridgeTool[] = [
  {
    name: "plan_read_matches",
    title: "Read which clip says each plan line",
    description:
      "Each line of the video plan with its clip: status (Matched, Pick one, Missing), the span used (media id, name, source seconds) and who chose it, the other attempts Cobble found, and for layouts that need a screen or B-roll picture, that picture and its status. Then the Unused clips, the Screen and B-roll clips that have no description yet, and how many clips are still transcribing. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "plan_describe_clips",
    title: "Describe Screen and B-roll clips",
    description:
      "Store a one-line description of what each Screen or B-roll clip shows, so plan lines that need a picture are matched to it by their shot note and words. Look at a few frames first (inspect_media with 3 times spread over the file) and describe only what is visible: 'a phone app with a list of habits and a green button', not what it is for. Describe each clip once; plan_read_matches lists the ones without a description. One call is one undo step.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      descriptions: z
        .array(z.object({ mediaId: z.string().describe("A media id from plan_read_matches or read_media."), description: z.string().min(3).max(160).describe("One line, what is visible.") }))
        .min(1)
        .max(40),
    }),
  },
  {
    name: "plan_choose_clip",
    title: "Put a clip on a plan line",
    description:
      "Choose the clip a plan line uses, for the person: slot speech is what is said (a Talking clip; give sourceIn and sourceOut from plan_read_matches' attempts, or leave them out for the clip's best attempt at the line), slot picture is the screen or B-roll the layout needs. A choice made here is the person's: re-matching never moves it. One call is one undo step.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      lineId: z.string().describe("A line id from plan_read_matches."),
      mediaId: z.string(),
      slot: z.enum(["speech", "picture"]).optional().describe("Default speech."),
      sourceIn: z.number().min(0).optional(),
      sourceOut: z.number().min(0).optional(),
    }),
  },
];
