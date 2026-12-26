import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

const versionId = z.string().optional().describe("The version this is for, from list_versions or create_variations. Leave it out for the version on screen. A version that is not on screen is changed without showing it.");
const value = z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]);
const settings = z.record(z.string(), value).optional().describe("Settings by key: text, numbers, colours, speed. Lists are one string a line: [\"Jan: 200\", \"Mar: 1,000\"].");
const place = z.union([z.string(), z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })]).optional()
  .describe("Where it sits: full, top, middle, lower third, upper half, lower half, left half, right half, top left, top right, bottom left, bottom right, or a region { x, y, w, h }, each 0 to 1 of the frame. On a new clip leave it out unless the person said where: Cobble finds the faces in the footage and picks a place clear of them for as long as the clip is on screen.");
const numbersFrom = z.string().optional().describe("Where its figures came from, for the person to read: “You said: from 200 to 1,000 over 3 months”, “Measured by Cobble: the cut's length”. Needed whenever it shows a number.");
const fields = z.array(z.object({
  key: z.string().describe("The name your code reads from params."),
  label: z.string().describe("Plain words the person sees in the Edit panel."),
  type: z.enum(["text", "lines", "number", "color", "choice", "switch"]),
  value,
  options: z.array(z.string()).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
})).optional().describe("Only with your own code: every setting the person may want to change, with its starting value. color, accent, background, backgroundColor, font, speed, opacity, align and place are there already.");

/** Made clips (prompt 27): the piece that was not filmed, drawn by code and put on the timeline as a clip. */
export const makeTools: BridgeTool[] = [
  {
    name: "make_templates",
    title: "What you can make",
    description: "The ten templates for made clips (title card, name and role, big number, bar chart, line chart, list that builds, quote or message, highlight box, progress or countdown, end card) with their settings, the video's own look, what Cobble measured, the made clips already in the cut, the plan's graphic shots, and the kit for writing your own. With source, one template's code.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId, source: z.string().optional().describe("A template's id, to read its code.") }),
  },
  {
    name: "make_clip",
    title: "Make a clip",
    description:
      "Make a graphic and put it on the timeline: a title, a number, a chart, a list, a box round part of the picture, or anything else that can be drawn. Use this for every graphic the person asks for. By yourself, draw something only when the idea can't be filmed or found in their footage (shot_log) and is clearer drawn; no chart for two numbers. " +
      "Start it on the word that says it, never before; at most 4 words on top of a number; captions stop while it is up. " +
      "Prefer a template; write your own only when none fits (code, name and fields; it comes back as a preview first, and a second call with previewId adds it). It takes the video's own font and colours unless you pass others. " +
      "Figures come only from the person or from Cobble's own measurements, and the editor checks: if one is missing, ask with ask_tiny_question, never invent one or fill in points between. " +
      "It returns a frame. Look at it before you say it is done: text large, short, still long enough to read (1.5 s at least, 0.4 s a word), and never over the speaker's face unless asked. Where the face is gets measured in the footage, all the time the clip is on screen: the reply says where the clip went, when that was only a guess (no face was found), and, for a place you gave that is on a face, the nearest clear one. For a full-screen card pass place full and background solid. One undo.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      template: z.string().optional().describe("A template's id from make_templates."),
      settings,
      start: z.number().optional().describe("Timeline seconds. Start when the words are said. An end card goes after the last clip by itself."),
      duration: z.number().optional().describe("Seconds on screen. Long enough to read twice."),
      place,
      numbersFrom,
      lineId: z.string().optional().describe("A plan line whose shot is a graphic: the clip fills that line's place and length."),
      name: z.string().optional().describe("Its name on the timeline. Needed for your own code."),
      code: z.string().optional().describe("Your own: function (t, params, size, kit) returning an SVG. See make_templates for the kit."),
      fields,
      previewId: z.string().optional().describe("Add a clip you previewed, by the id the preview gave."),
      asked: z.boolean().optional().describe("True when the person asked for this very graphic: Cobble's checks then leave it alone."),
    }),
  },
  {
    name: "edit_made_clip",
    title: "Change a made clip",
    description:
      "Change a made clip by what the person asks: “make it orange” is color, or accent for a chart, a box or a big number (both for a title); “slower” is speed 0.5 and a longer duration; “say 1,200 instead” is the value or the point; “move it up” is place. Only what you pass changes. Also its start, duration, name, or code with its fields; remove takes it off. A new graphic is a new make_clip: never turn one the person asked for into something else. Refused, with nothing changed, if it would not draw. Returns a frame: look at it. One undo.",
    readOnly: false,
    destructive: true,
    inputSchema: z.object({ versionId, id: z.string(), settings, start: z.number().optional(), duration: z.number().optional(), place, numbersFrom, name: z.string().optional(), code: z.string().optional(), fields, remove: z.boolean().optional() }),
  },
  {
    name: "look_at_frame",
    title: "Look at your work",
    description: "Frames of the cut as it will be exported, with what Cobble measured on the made clips there: text too small for a phone, gone too soon to read twice, or over the speaker's face at any moment it is on screen (found in the footage; it says when that is a guess). Pass a made clip's id (times are then its own seconds; none is the moment everything has arrived), or times in timeline seconds.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId, id: z.string().optional(), times: z.array(z.number()).max(6).optional() }),
  },
];
