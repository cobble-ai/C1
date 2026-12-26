import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/** Which cut a call is for. Same as in tools.ts; kept here so this file does not import its value (no cycle). */
const versionId = z.string().optional().describe("The version this is for. These tools work on the version on screen only; leave it out, or pass the one on screen.");

const layout = z.enum(["face-close", "face-full", "face-top-screen-bottom", "screen-only", "broll-over-voice"]);

const oneStep = "One call is one undo step.";

/** Making the cut from the video plan (prompt 11, part 6). */
export const cutTools: BridgeTool[] = [
  {
    name: "build_cut_from_plan",
    title: "Make the cut from the plan",
    description:
      "Build the whole cut from the project's plan, in the plan's order, with code (not by you): for each line the matched clip is trimmed to its words with a small pad, pauses longer than the style's longest pause (0.5 s without a style) are cut, the line's layout is applied (face close-up, face, face on top with the screen or B-roll below, screen only, B-roll over the voice), every clip is tagged with its line, and captions are made in the style. A line with no matching clip is left out and named. " +
      "It replaces what was on Main and B-roll; music and other tracks stay. Never reorder the lines afterwards. " +
      "The reply lists the questions the build could not settle (each with its options, the recommended one used for now): ask the person only these, and answer with build_cut_for_line. It ends with the changes Cobble made that nobody asked for: report them to the person in one line. " +
      oneStep,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ versionId }),
  },
  {
    name: "build_cut_for_line",
    title: "Re-cut one line of the plan",
    description:
      "Build one line of the plan again, replacing only that line's clips; the rest of the cut moves to make room and keeps every hand edit. Use it to answer a question from build_cut_from_plan (decisionId and answer, an option id from that reply), to undo one change Cobble made (undoChangeId), after the person changed the line's layout or text, or to put in a line that was missing once a clip matches it. " +
      oneStep,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      lineId: z.string().describe("The plan line id, from the build_cut_from_plan reply (it lists every line with its id)."),
      decisionId: z.string().optional().describe("A question from the build to answer, with answer."),
      answer: z.string().optional().describe("The option id chosen for decisionId."),
      undoChangeId: z.string().optional().describe("An auto-change id from the build reply to undo on this line."),
    }),
  },
  {
    name: "apply_layout",
    title: "Put a layout on a line or a clip",
    description:
      "Frame a stretch of the cut in one of the plan's layouts. face-close: the speaker cropped closer (framed as if the face is in the upper third, not measured: look at a frame, and use edit_transform if it is not). face-full: the speaker as filmed. face-top-screen-bottom: the speaker fills the top half and the screen or B-roll the bottom half on the track above (on a 16:9 canvas: speaker left, picture right); both last as long as the speaker clip; the picture is muted. For two clips on screen at once, use face-top-screen-bottom: direction puts them top-bottom or side-by-side, pictureFirst puts the picture on top (or left). To change a split that is there, pass clipId with direction, swap, or view (which part of that clip shows in its half, and how close), and no layout. screen-only / broll-over-voice: the picture covers the frame on the track above and the speaker's voice plays under it. " +
      "With lineId (a plan line): the plan's layout for that line is changed and the line is re-cut. Without a plan: pass clipId (the speaker clip; split it first with edit_split to do part of it) and, for the picture layouts, pictureClipId (a clip already above it) or pictureMediaId (and pictureSourceIn) to place one. Look at a frame after. " +
      oneStep,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      layout: layout.optional(),
      direction: z.enum(["top-bottom", "side-by-side"]).optional().describe("How the two halves sit. Default: top-bottom on a tall video, side-by-side on a wide one."),
      pictureFirst: z.boolean().optional().describe("The picture in the top (or left) half. Default false: the speaker is."),
      swap: z.boolean().optional().describe("Swap the two halves of a split that is there."),
      view: z.object({ x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional(), zoom: z.number().min(1).max(6).optional() }).optional().describe("Move and zoom the clip inside its half: the point of its footage in the middle (0 to 1), and how close (1 shows the most)."),
      lineId: z.string().optional().describe("A plan line. Use this or clipId."),
      clipId: z.string().optional().describe("The speaker clip, from read_timeline."),
      pictureClipId: z.string().optional().describe("A screen or B-roll clip on a track above the speaker."),
      pictureMediaId: z.string().optional().describe("Or: a screen recording or B-roll file from read_media, placed on the B-roll track for the speaker clip's length."),
      pictureSourceIn: z.number().min(0).optional().describe("Seconds into pictureMediaId to start from. Default 0."),
    }),
  },
];
