import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

// The same words as in tools.ts (which imports this list, so it cannot import them back).
const versionId = z.string().optional().describe("The version this is for, from list_versions or create_variations. Leave it out for the version on screen. A version that is not on screen is changed without showing it.");
const checkNote = "The reply starts with Done, Not done, or Can't tell, after the editor compares the project. Treat only Done as success.";

/** Timeline editing beyond cut and keep (prompt 10, part 3c: the gaps against Palmier's list). */
export const editTools: BridgeTool[] = [
  {
    name: "remove_silence",
    title: "Remove silences",
    description: `Shorten every pause between spoken words on the timeline to at most maxPause seconds, and cut dead air before the first word and after the last (keeping edge seconds). Pauses are found from the words (captions, or the transcripts of the clips), so the clips must be transcribed (read_transcript says). Everything on all tracks moves together, as a transcript delete does. One undo step; the reply says how many pauses were shortened and how many seconds were cut. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      maxPause: z.number().min(0.05).max(5).optional().describe("The longest pause left between words, in seconds. Default 0.4. 0.2–0.3 is tight; 0.5–0.7 is relaxed."),
      edges: z.number().min(0).max(2).optional().describe("Seconds kept before the first word and after the last. Default 0.15. Pass 2 to leave the ends alone."),
    }),
  },
  {
    name: "insert_clips",
    title: "Insert a clip and push the rest later",
    description: `Insert a library clip at a timeline time and move everything from that time onwards later by its length, on every track, so nothing is covered (a ripple insert). A clip that spans the time is split there first. Use edit_add_clip instead to place a clip without moving anything (B-roll over speech, music). One undo step; the reply gives the new clip's id and where it sits. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      mediaId: z.string().describe("Media id from read_media."),
      at: z.number().min(0).describe("Timeline seconds where the clip starts."),
      trackId: z.string().optional().describe("Track id from read_timeline, or Main (default)."),
      sourceIn: z.number().min(0).optional().describe("Seconds into the file where the clip starts. Default 0."),
      sourceOut: z.number().optional().describe("Seconds into the file where it ends. Default: the end of the file."),
    }),
  },
  {
    name: "swap_clip_media",
    title: "Swap a clip's footage",
    description: `Replace what a timeline clip shows with another library file, keeping the clip's place, length, track, volume and speed: for example a better B-roll shot, or another take of the same line. sourceIn picks where in the new file it starts (default 0). Refused when the new file is shorter than the clip needs. One undo step. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("The clip on the timeline, from read_timeline."),
      mediaId: z.string().describe("The new file, from read_media."),
      sourceIn: z.number().min(0).optional().describe("Seconds into the new file. Default 0."),
    }),
  },
  {
    name: "manage_tracks",
    title: "Add, rename, mute, lock, hide, move or remove a track",
    description: `Change the timeline's tracks. action is one of: add (type video, audio or text, with name), rename (name), mute / unmute, lock / unlock, hide / show, move (position: 0 is the top), remove (the track and every clip on it). One undo step; the reply lists the tracks after the change. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      action: z.enum(["add", "rename", "mute", "unmute", "lock", "unlock", "hide", "show", "move", "remove"]),
      trackId: z.string().optional().describe("The track, from read_timeline. Not needed for add."),
      name: z.string().min(1).max(80).optional(),
      type: z.enum(["video", "audio", "text"]).optional().describe("For add. Default video."),
      position: z.number().int().min(0).optional().describe("For add and move: 0 is the top track."),
    }),
  },
  {
    name: "search_media",
    title: "Find where something is said, or a file by name",
    description: "Search every transcribed file in the library (not only what is on the timeline) for words or a phrase, and file names for the same text. Matching ignores case and punctuation. The reply lists each match with its media id, the source seconds where it is said, and the sentence around it, ready for edit_add_clip with sourceIn and sourceOut. Clips still being transcribed are named, so you know the search is not complete.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      query: z.string().min(1).max(200),
      limit: z.number().int().min(1).max(100).optional().describe("Most matches to list. Default 20."),
    }),
  },
  {
    name: "edit_transition",
    title: "Add or remove a transition between two clips",
    description: `Put a transition where one clip meets the next on the same track (crossfade, dipToBlack, dipToWhite, wipe, slide, zoom, push, blur and others), or remove it. Give clipAId (the first clip); the clip that follows it on that track is used unless clipBId is given. Keep transitions rare in a talking-head cut: a hard cut is usually right. One undo step. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipAId: z.string().describe("The clip before the join, from read_timeline."),
      clipBId: z.string().optional().describe("The clip after the join. Default: the next clip on the same track."),
      type: z.string().optional().describe("Default crossfade."),
      duration: z.number().min(0.04).max(5).optional().describe("Seconds. Default 0.5."),
      remove: z.boolean().optional().describe("true: remove the transition at that join instead."),
    }),
  },
  {
    name: "edit_markers",
    title: "Add, list or remove timeline markers",
    description: `Markers are notes on the timeline at a time, for the person: "check this", "music drop", a chapter. action add (time, label, optional color and duration), remove (markerId), or list. One undo step for add and remove. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      action: z.enum(["add", "remove", "list"]),
      time: z.number().min(0).optional().describe("Timeline seconds, for add."),
      label: z.string().max(200).optional(),
      color: z.string().optional().describe("A CSS colour such as #e3a33b. Default amber."),
      duration: z.number().min(0).optional().describe("Seconds, for a range marker."),
      markerId: z.string().optional().describe("For remove, from list."),
    }),
  },
  {
    name: "edit_ducking",
    title: "Duck music under speech",
    description: `Make a music or other audio clip dip by amountDb while someone speaks on the timeline, and come back up in the pauses (live: it follows later edits). Pass off: true to stop it. One undo step; the reply gives the settings. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("The music clip, from read_timeline."),
      amountDb: z.number().min(1).max(40).optional().describe("How far it dips, in dB. Default 12; 6 is light, 18 is strong."),
      off: z.boolean().optional(),
    }),
  },
];
