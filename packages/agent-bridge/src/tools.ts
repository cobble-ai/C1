import * as z from "zod/v4";
import { CAPTION_STYLE_NAMES } from "./protocol";
import { colorAudioTools } from "./tools-color-audio";
import { pictureTools } from "./tools-picture";
import { planTools } from "./tools-plan";
import { planMatchTools } from "./tools-plan-match";
import { cutTools } from "./tools-cut";
import { checkTools } from "./tools-check";
import { reviewTools } from "./tools-review";
import { buddyTools } from "./tools-buddy";
import { makeTools } from "./tools-make";
import { lookTools } from "./tools-look";

const timeRange = z.object({
  start: z.number().describe("Start, in timeline seconds."),
  end: z.number().describe("End, in timeline seconds. Must be after start."),
});

const wordTime = z.object({
  start: z.number().describe("Word start from read_transcript, in timeline seconds."),
  end: z.number().describe("Word end from read_transcript, in timeline seconds."),
  text: z.string().optional().describe("The word, so a person can see what was cut."),
});

export interface BridgeTool {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
  inputSchema: z.ZodType;
}

/** Which cut a call is for. With it, the version on screen does not change. */
const versionId = z.string().optional().describe("The version this is for, from list_versions or create_variations. Leave it out for the version on screen. A version that is not on screen is changed without showing it.");

const checkNote =
  "The reply starts with Done, Not done, or Can't tell, after the editor compares the project. Treat only Done as success.";

import { editTools } from "./tools-edit";

export const bridgeTools: BridgeTool[] = [
  {
    name: "read_project",
    title: "Read the open project",
    description:
      "Overview of the project open in Cobble: name, frame width and height, frame rate, duration, and how many tracks, clips, captions, and media items it has. Does not return media bytes.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId, }),
  },
  {
    name: "read_timeline",
    title: "Read the timeline",
    description:
      "Every track and clip (id, media, start, duration, source in and out, volume, speed), plus text and shape overlays, captions, and markers. Times are timeline seconds. Use the ids from here in later edits.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId, }),
  },
  {
    name: "read_media",
    title: "Read the media library",
    description:
      "Media already imported into this project: id, name, type (video, audio, or image), duration, and frame size. File bytes and thumbnails are not included. edit_add_clip can only place an id from this list.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "read_transcript",
    title: "Read the transcript",
    description:
      "Words with start and end times, from the timeline captions and from each clip's own transcript (source seconds, plus timeline seconds where a clip on the timeline covers them). It starts with where transcription stands for every clip with sound: done (with its word count), transcribing (with how far), waiting, no speech, or failed (with why). Every clip with sound in the project is transcribed on its own, timeline clips first. If clips you need are not done, pass wait (seconds, up to 600) to wait for them, or tell the person they are not ready. Use the times with edit_keep and edit_cut.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      versionId,
      mediaId: z.string().optional().describe("Only this media id from read_media: its status and its words."),
      wait: z.number().min(0).max(600).optional().describe("Wait up to this many seconds for transcription to finish (for mediaId only, if given) before answering. Default 0: answer now."),
      statusOnly: z.boolean().optional().describe("Only the per-clip status, without the words."),
    }),
  },
  {
    name: "read_takes",
    title: "Read takes",
    description:
      "Speech takes grouped into lines: each attempt's words, source times, signals (cut off, restart, fillers, long pauses), and which attempt is chosen. A choice marked locked was made by hand and undo will not change it. Recorded screen, camera, and voice-over clips are listed after the lines. An empty reply means nothing has been transcribed yet.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "read_frames",
    title: "Look at frames",
    description:
      "Pictures of the preview at the given timeline times, in seconds. One time is one frame. Several times are a strip in that order. With region, only that part of the picture is returned, zoomed to the usual size (so a face, a caption or a graphic can be checked closely); without it the whole frame is returned. Look at the images; the text only says which time each picture is.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      versionId,
      times: z.array(z.number()).min(1).max(8).describe("Timeline times in seconds, in the order to show them."),
      region: z.object({
        x: z.number().min(0).max(1).describe("Left edge, as a share of the frame width (0 is the left edge)."),
        y: z.number().min(0).max(1).describe("Top edge, as a share of the frame height (0 is the top)."),
        width: z.number().gt(0).max(1).describe("Width, as a share of the frame width."),
        height: z.number().gt(0).max(1).describe("Height, as a share of the frame height."),
      }).optional().describe("A part of the picture, as shares of the frame (0 to 1), to return zoomed. x + width and y + height must be at most 1. Leave out for the whole frame."),
    }),
  },
  {
    name: "edit_keep",
    title: "Keep only these parts",
    description:
      `Remove everything on the timeline outside the given words or time ranges, and close the gaps. Pass words or ranges from read_transcript (timeline seconds). One call is one undo. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      ranges: z.array(timeRange).optional().describe("Timeline ranges to keep."),
      words: z.array(wordTime).optional().describe("Words to keep. Their start and end are the range."),
      wordIndex: z.object({
        first: z.number().int().describe("First word index from read_transcript, inclusive."),
        last: z.number().int().describe("Last word index from read_transcript, inclusive."),
      }).optional().describe("A contiguous run of caption words to keep."),
    }),
  },
  {
    name: "edit_cut",
    title: "Cut these parts",
    description:
      `Cut the given words or time ranges out of the timeline and close the gap, the way a transcript delete does. Pass timeline seconds from read_transcript. One call is one undo. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      ranges: z.array(timeRange).optional(),
      words: z.array(wordTime).optional(),
      wordIndex: z.object({
        first: z.number().int(),
        last: z.number().int(),
      }).optional().describe("Caption word indexes to cut, inclusive."),
    }),
  },
  {
    name: "edit_trim",
    title: "Trim a clip",
    description:
      `Change a clip's source in point, out point, or both. Times are seconds in the source media, from read_timeline. One call is one undo. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("Clip id from read_timeline."),
      inPoint: z.number().optional().describe("New source in point, in seconds."),
      outPoint: z.number().optional().describe("New source out point, in seconds."),
    }),
  },
  {
    name: "edit_split",
    title: "Split a clip",
    description: `Split one clip at a timeline time so it becomes two clips. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      time: z.number().describe("Timeline time in seconds, strictly inside the clip."),
    }),
  },
  {
    name: "edit_reorder",
    title: "Move a clip",
    description: `Move a clip to a new timeline start, and optionally onto another track. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      startTime: z.number().describe("New timeline start, in seconds."),
      trackId: z.string().optional().describe("Track id to move onto. Omit to stay on the same track."),
    }),
  },
  {
    name: "edit_delete",
    title: "Delete clips",
    description: `Delete clips by id. ripple true closes the gap; false leaves it. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      clipIds: z.array(z.string()).min(1),
      ripple: z.boolean().optional().describe("Close the gap left behind. Default false."),
    }),
  },
  {
    name: "edit_add_clip",
    title: "Add a library clip",
    description: `Place media that is already in the library onto a track at a timeline time. On an audio track (an audio track id, Dialogue or Music), any file with a sound track goes on as audio only, video files included (a screen recording with music, a camera clip); a file with no sound track is refused with that reason. This cannot import a file from disk. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      mediaId: z.string().describe("Media id from read_media."),
      trackId: z.string().describe("Track id from read_timeline, or B-roll, Main, Dialogue or Music: that track, made if the project does not have it yet (a new project has only Main)."),
      startTime: z.number(),
      duration: z.number().optional().describe("Timeline length in seconds. Omit to use the media's own length."),
      sourceIn: z.number().min(0).optional().describe("Seconds into the source file where the clip starts, for a part of a file (as in the brief: \"from 0:05 to 0:15\"). Default 0."),
      sourceOut: z.number().optional().describe("Seconds into the source file where the clip ends. Must be after sourceIn. With sourceIn, the clip's length is sourceOut − sourceIn; do not also pass duration."),
    }),
  },
  {
    name: "import_media",
    title: "Bring files from this computer into the library",
    description: `Import video, audio or image files from this computer into the open project's library, by their full paths (for example /Users/name/Movies/Shoot/C276.MP4). Only picture and sound files are read; nothing on disk is changed, moved or copied elsewhere. Each file is added once: a file already in the library by the same name and size is reported, not added again. The reply lists each path with its new media id, or why it was not imported (not found, not a media file, too large). Transcription starts on its own for files with sound; read_transcript says when it is done. Then place clips with edit_add_clip. Files are imported into the project in front, not a variation.`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      paths: z.array(z.string()).min(1).max(50).describe("Absolute paths to the files."),
    }),
  },
  {
    name: "rename_media",
    title: "Rename a library file, or mark it reference only",
    description: `Give a library file a new name, and/or mark it reference only. A reference-only file moves into the library's "Reference" folder (bin) and edit_add_clip refuses to put it on the timeline; it stays readable with read_media, read_transcript and read_frames. Pass referenceOnly false to bring it back. The file on disk is never renamed or changed. One undo step. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      mediaId: z.string().describe("Media id from read_media."),
      name: z.string().min(1).max(200).optional().describe("The new name shown in the library."),
      referenceOnly: z.boolean().optional().describe("true: keep for reference, never on the timeline. false: usable again."),
    }),
  },
  {
    name: "create_project",
    title: "Make a new, empty project and open it",
    description: "Make a new empty project with a name, picture size and frame rate, and open it in the editor. The project that was open is kept in Your projects; nothing is deleted. Use it only when the person asks for a new project; to change the open project's size or rate, use set_project. Default 1080 × 1920 at 30 fps. The reply gives the new project's id and settings.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      name: z.string().min(1).max(200).optional(),
      width: z.number().int().min(16).max(4096).optional(),
      height: z.number().int().min(16).max(4096).optional(),
      fps: z.number().min(1).max(120).optional(),
    }),
  },
  {
    name: "set_project",
    title: "Set the project's name, frame size or frame rate",
    description: `Change the open project's name, picture size (width × height in pixels, even numbers, at most 4096 on the long side) and frame rate. For a vertical reel use 1080 × 1920; landscape 1920 × 1080; square 1080 × 1080. Clips keep their place in time; the picture is reframed to fit. One undo step; the reply says what the settings were and are now. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      name: z.string().min(1).max(200).optional(),
      width: z.number().int().min(16).max(4096).optional(),
      height: z.number().int().min(16).max(4096).optional(),
      fps: z.number().min(1).max(120).optional().describe("Frames per second, e.g. 24, 25, 30, 60."),
    }),
  },
  {
    name: "edit_detach_audio",
    title: "Detach a clip's audio",
    description: `Put a video clip's own sound on an audio track as a separate clip, at the same place with the same in and out points and speed, and mute the picture's sound. Afterwards the sound and the picture are separate clips: the picture can be deleted, moved or sped up and the sound stays. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("A video clip on the timeline, from read_timeline."),
      trackId: z.string().optional().describe("An audio track id, or Dialogue or Music. Default: Dialogue, or a free audio track if Dialogue has sound there."),
    }),
  },
  {
    name: "edit_add_overlay",
    title: "Add text or a shape",
    description: `Add a text line or a rectangle (or another simple shape) on a track at a timeline time. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      kind: z.enum(["text", "shape"]),
      trackId: z.string(),
      startTime: z.number(),
      duration: z.number().optional().describe("Seconds. Default 5."),
      text: z.string().optional().describe("The words, when kind is text."),
      shapeType: z.enum(["rectangle", "circle", "ellipse", "triangle", "arrow", "line", "star"]).optional(),
    }),
  },
  {
    name: "edit_captions",
    title: "Caption style and length",
    description: `Set the caption style, the size, the position (top, center or bottom, or y for an exact height), the maximum words per caption, the font, bold, colour, shadow, whether captions hide under text, or any of them together. read_timeline says the size now. Styles: ${CAPTION_STYLE_NAMES.join(", ")}. pop-words highlights one word at a time. font: a family name (the system default sans if not installed; the reply says). color: hex such as #FFFFFF. shadow {blur px, opacity 0 to 1}: a soft dark shadow, or false for none. y: 0 to 1 down the picture, where the middle of the caption sits (0.85 is low). hideUnderText true: captions are not shown while any text clip is on screen and come back after it (words under the text are hidden, the rest stay; run it again after moving text); false shows them all again. If the timeline has no captions yet, this builds them from transcript words that fall inside the clips, then applies the limit. It does not transcribe. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      style: z.enum(CAPTION_STYLE_NAMES).optional(),
      size: z.number().min(12).max(200).optional().describe("Text size. Nothing else about the captions changes."),
      wordsPerCaption: z.number().int().min(1).max(12).optional(),
      position: z.enum(["top", "center", "bottom"]).optional().describe("Where the captions sit in the picture. Nothing else about them changes."),
      font: z.string().optional().describe("Font family for the captions."),
      bold: z.boolean().optional(),
      color: z.string().optional().describe("Caption colour, hex such as #FFFFFF."),
      shadow: z.union([z.literal(false), z.object({ blur: z.number().min(0).max(200), opacity: z.number().min(0).max(1) })]).optional().describe("{blur px, opacity 0 to 1} for a soft dark shadow, or false for none."),
      y: z.number().min(0).max(1).optional().describe("Where the middle of the caption sits, 0 (top) to 1 (bottom) of the picture height."),
      hideUnderText: z.boolean().optional().describe("true: no caption shows while a text clip is on screen. false: show them all."),
    }),
  },
  {
    name: "edit_text",
    title: "Change overlay text",
    description: `Replace the words of a text overlay. The id comes from read_timeline. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      text: z.string().describe("The new words."),
    }),
  },
  {
    name: "edit_volume",
    title: "Set clip volume",
    description: `Set a clip's volume. 0 is silent and 1 is full. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      volume: z.number().min(0).max(1),
    }),
  },
  {
    name: "edit_speed",
    title: "Set clip speed",
    description: `Set a clip's playback speed. 1 is normal, 2 is twice as fast, 0.5 is half speed. Allowed range is 0.1 to 16. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      speed: z.number().min(0.1).max(16),
    }),
  },
  {
    name: "edit_fades",
    title: "Set clip fades",
    description: `Fade a clip's sound in at its start and out at its end, in seconds. 0 removes a fade. The inspector's fade controls call this. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      fadeIn: z.number().min(0).max(30).optional().describe("Seconds to fade in at the start."),
      fadeOut: z.number().min(0).max(30).optional().describe("Seconds to fade out at the end."),
    }),
  },
  {
    name: "edit_pace",
    title: "Change the pace of the whole cut",
    description: `Play the whole cut faster or slower, keeping every clip, caption, title and overlay in step with what is said. 1.1 is ten percent faster. Nothing is cut. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      factor: z.number().min(0.5).max(2).describe("How many times as fast. 1.1 to 1.2 sounds natural; more sounds rushed."),
    }),
  },
  {
    name: "edit_canvas",
    title: "Set the canvas size",
    description: `Set the frame (canvas) size of the project. The canvas already follows the first clip added, so use this only when the person asks for another shape: pass a ratio (original is the first clip's own size, 9:16, 16:9, 1:1, 4:5, 4:3), or a width and a height. It is one undo step. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      ratio: z.enum(["original", "9:16", "16:9", "1:1", "4:5", "4:3"]).optional().describe("A named ratio. The short side stays as it is; the long side is capped at 4K."),
      width: z.number().int().min(16).max(7680).optional().describe("Custom width in pixels. Pass with height."),
      height: z.number().int().min(16).max(7680).optional().describe("Custom height in pixels. Pass with width."),
    }),
  },
  {
    name: "undo",
    title: "Undo",
    description: `Undo one step. If the newest take change was made by the agent, that choice is undone and the timeline is left alone. A take choice made by hand is never undone. Otherwise the last timeline edit is undone, whether a person or the agent made it. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({ versionId, }),
  },
  {
    name: "redo",
    title: "Redo",
    description: `Redo the last undone step. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({ versionId, }),
  },
  {
    name: "play_range",
    title: "Play a range",
    description:
      "Play the timeline from start to end, in seconds, and loop that range. The reply says whether playback actually started.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      start: z.number().describe("Start, in timeline seconds."),
      end: z.number().describe("End, in timeline seconds."),
    }),
  },
  {
    name: "create_trial_set",
    title: "Create a trial set",
    description:
      "Make a test matrix, such as 3 hooks × 2 lengths, into one named set of variations: one version for every combination, each changing only the asked variables. Variables: hook, opening, length, pace, captions, firstFrame, overlay. At most 8 versions. Returns each version's id and its one-line spec; then give each to its own helper, as with create_variations. Nothing on screen changes.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      name: z.string().max(60).optional().describe("Short name for the set, such as Hook test week 3. It names the files."),
      variables: z.array(z.object({
        variable: z.enum(["hook", "opening", "length", "pace", "captions", "firstFrame", "overlay"]),
        options: z.array(z.object({
          label: z.string().min(1).max(30).describe("Short words for the card and file name, such as Question or 30 s."),
          detail: z.string().max(120).optional().describe("What exactly to do, such as the opening line itself."),
        })).min(2).max(8),
      })).min(1).max(3),
      from: z.string().optional().describe("Version to copy. Default: the main one."),
    }),
  },
  {
    name: "export_trial_set",
    title: "Export a trial set",
    description: "Export every version of a trial set as an MP4 with a clear file name, plus trial-set.csv listing each file and what differs. Saves them as downloads; posts nothing.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ setId: z.string().optional().describe("Trial set id or name. Default: this project's latest.") }),
  },
  {
    name: "record_trial_results",
    title: "Record a trial version's results",
    description:
      "Save one version's results after the person posted it by hand: views, average watch time in seconds, shares, saves. Pass the numbers, or the text the person pasted from Instagram's insights screen as pasted. Never fetch them yourself. The reply gives the set's results so far and what won.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      setId: z.string().optional(),
      versionId: z.string().optional().describe("The version these results are for."),
      index: z.number().int().min(1).optional().describe("Or its number in the set, from 1."),
      views: z.number().min(0).optional(),
      avgWatchSeconds: z.number().min(0).optional(),
      shares: z.number().min(0).optional(),
      saves: z.number().min(0).optional(),
      pasted: z.string().max(4000).optional().describe("Text pasted from the insights screen."),
    }),
  },
  {
    name: "read_trial_results",
    title: "Read a trial set's results",
    description: "Each version's results, which option of each variable won in plain words, and a warning when the numbers are too small or too close to mean anything.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ setId: z.string().optional() }),
  },
  {
    name: "save_trial_winners",
    title: "Save trial winners to the style",
    description: "Keep a trial set's clear winners in the person's style as a preference, such as Hook: Question beat Bold claim, 3 of 3 tests. Results that are too small or too close are not saved. Only when the person asks.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ setId: z.string().optional() }),
  },
  {
    name: "suggest_next_test",
    title: "Suggest the next test",
    description: "What to test next, from the inspiration board, past trial sets and the style's preferences, in one or two sentences.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "list_inspiration",
    title: "List the inspiration board",
    description: "Every reference on the person's inspiration board: for a video they added, its card (hook pattern, first 3 seconds, pace, captions, footage that is not the speaker, on-screen text, length); for a link, the address and note. Cobble never opens links.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "read_inspiration",
    title: "Read one reference",
    description: "One reference's card in full, how to open a video like it, and what could not be read.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ id: z.string().describe("Its id from list_inspiration.") }),
  },
  {
    name: "study_reel",
    title: "Study a reel the person picked",
    description:
      "A reel the person studied from Instagram (its id from list_inspiration). With only id: its frames (every 0.5 s for the first 3 s, then one per shot), its transcript with times, and its real numbers (views, likes, comments, followers; null when Instagram did not give them). " +
      "Then call again with id and breakdown to save it on the card: hook, format, pace, captions, roll (what is shown besides the speaker), length (and where the payoff lands), payoff, numbers (only the real ones), whyItWorked (a guess, said as a guess). Take the structure, not the words. Never say a reel did well unless its numbers show it. You can never open Instagram yourself: only reels the person picked.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      id: z.string().describe("Its id from list_inspiration."),
      breakdown: z
        .object({
          hook: z.string().max(240),
          format: z.string().max(240),
          pace: z.string().max(240),
          captions: z.string().max(240),
          roll: z.string().max(240),
          length: z.string().max(240),
          payoff: z.string().max(240),
          numbers: z.string().max(240),
          whyItWorked: z.string().max(400),
        })
        .optional()
        .describe("Save the breakdown. Each field one short line in plain words."),
      beats: z
        .array(z.object({ at: z.number().min(0).describe("The second it starts, from the frames."), what: z.string().min(2).max(40).describe("What is seen, three words at most, never the creator's words.") }))
        .length(3)
        .optional()
        .describe("With breakdown: how the reel goes in exactly three beats (“Their problem”, “You build it”, “Their face”). Home shows them beside an idea that came from it."),
    }),
  },
  {
    name: "read_reference",
    title: "See a file the person added while planning",
    description:
      "A file the person attached on the Plan screen (its id, such as ref-1, is in their message). An image comes back as the image; a video as its length, a few frames and a transcript, made on their computer. " +
      "These are references, not footage: a bug to explain, a video they like, a screenshot. Never treat them as clips, never offer to edit them, and never put them in the plan's shots. Footage comes in only after the person presses Ready to edit.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      id: z.string().describe("The file's id from the person's message, such as ref-1."),
    }),
  },
  {
    name: "edit_inspiration",
    title: "Fix a reference card",
    description: "Change fields on a reference's card when the person says it is wrong: hook (question, bold-claim, story, list, none), hookLine, firstSeconds, speechStart, cutsInFirst3, textInFirst3, cutsPerMinute, wordsPerMinute, captions, broll (0 to 1), onScreenText, lengthSeconds. Fields changed by hand are kept.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ id: z.string(), fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])) }),
  },
  {
    name: "add_inspiration_link",
    title: "Keep a link as a reference",
    description: "Keep a link the person gave, with a note, on the inspiration board. It is kept as text only and never opened or downloaded.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ url: z.string().max(2000), note: z.string().max(500).optional() }),
  },
  {
    name: "apply_inspiration",
    title: "Open a version like a reference",
    description: "Take a reference's hook structure (the kind of hook, when the first word comes, text on screen, cuts in the first seconds) to a version. Without versionId it makes a new variation and says how to finish it with edit_opening, in the person's own words, never the reference's.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ id: z.string(), versionId: z.string().optional(), from: z.string().optional().describe("Version to copy for a new variation. Default: the main one.") }),
  },
  {
    name: "import_timeline",
    title: "Import a timeline file",
    description:
      "Bring in a timeline from another editor: FCPXML (Final Cut Pro, DaVinci Resolve), Premiere XML, OpenTimelineIO or a CMX 3600 EDL. Read the file yourself and pass its name and text. Clips, in and out points, track order, gaps, speed, volume, titles, captions and markers come over; footage is found in the project by name, then by length. The reply lists what was found, what is missing and what could not be brought over. Without apply, or while files are missing, nothing changes and the import window opens for the person.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      filename: z.string().max(260),
      text: z.string().max(8 * 1024 * 1024),
      apply: z.boolean().optional().describe("Import now. Only when nothing is missing, and the person asked for it."),
      mode: z.enum(["replace", "append"]).optional().describe("replace (default) swaps the timeline; append adds the imported tracks. One undo either way."),
    }),
  },
  {
    name: "export_timeline",
    title: "Export the timeline for another editor",
    description: "Save the timeline as FCPXML (Final Cut Pro, DaVinci Resolve), Premiere XML (xmeml, with captions in an .srt beside it), OpenTimelineIO or an EDL, with captions and markers where the format allows. Saved as downloads. The reply lists what the format could not carry.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ format: z.enum(["fcpxml", "xmeml", "otio", "edl"]), versionId }),
  },
  {
    name: "export_project",
    title: "Open export",
    description:
      "With no parameters: open the editor's export dialog so the person can choose a format and save; this does not write a file by itself. With any of width, height, fps, videoBitrateMbps, audioBitrateKbps, loudnessLufs, peakDb or dryRun: export the cut on screen as an MP4 (H.264 video, AAC sound) with those settings, offered as a download, and say what was written. Anything you leave out comes from the project (its size and frame rate) or the editor's defaults (a variable video bitrate of 8 Mbps, AAC at the editor's default). width and height go together, 16 to 8192; the picture is scaled to them, not cropped. loudnessLufs (-40 to -5) normalises the final mix to that integrated loudness, and peakDb (-20 to 0, needs loudnessLufs) keeps true peaks under that ceiling (default -1); the reply gives the loudness measured before and after. dryRun: true changes nothing and exports nothing: it returns the settings that would be used and what each one would do, so check it first. A long cut takes a while to export.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      width: z.number().int().min(16).max(8192).optional().describe("Frame width in pixels. Pass with height. Default: the project's."),
      height: z.number().int().min(16).max(8192).optional().describe("Frame height in pixels. Pass with width. Default: the project's."),
      fps: z.number().min(1).max(120).optional().describe("Frames per second. Default: the project's."),
      videoBitrateMbps: z.number().gt(0).max(500).optional().describe("Average video bitrate in megabits per second, such as 20. Default 8."),
      audioBitrateKbps: z.number().min(32).max(640).optional().describe("AAC audio bitrate in kilobits per second, such as 320."),
      loudnessLufs: z.number().min(-40).max(-5).optional().describe("Normalise the final mix to this integrated loudness (LUFS), such as -14."),
      peakDb: z.number().min(-20).max(0).optional().describe("Keep true peaks under this ceiling in dBTP while normalising, such as -1. Needs loudnessLufs."),
      dryRun: z.boolean().optional().describe("true: return the settings that would be used and export nothing."),
    }),
  },
  {
    name: "list_overlay_examples",
    title: "List motion templates",
    description: "Older motion templates; for a new graphic use make_templates and make_clip instead. The six and their params: title-card, lower-third, counting-number, key-phrase, building-list, call-out. All are white with a soft shadow. Each draws over the whole frame, below the captions.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "place_overlay_template",
    title: "Place a motion template",
    description: `Older; for a new graphic use make_clip. Place a template at a timeline start for a duration, with its params (for counting-number: to, label, duration). It shows in the preview and in exports, and the person can move or delete it on the timeline. Look at a frame first so it does not cover the speaker's face; use the y param to move it. One undo. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      template: z.string(),
      start: z.number(),
      duration: z.number(),
      params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
    }),
  },
  {
    name: "create_code_overlay",
    title: "Write a motion overlay",
    description: "Older; for a new graphic use make_clip, whose settings the person can edit. Place your own code: a function (t, params, size) that returns an SVG the size of the frame, where t is seconds from the overlay's start. It runs in a sandbox with no network, no storage, a fixed clock and seeded randomness, and a time limit per frame. Start from a template's code (read_overlay_code). If custom code is switched off, the reply says so; place a template instead.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      code: z.string().optional(),
      example: z.string().optional().describe("Older name for template."),
      start: z.number(),
      duration: z.number(),
      params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
    }),
  },
  {
    name: "edit_code_overlay",
    title: "Change a motion overlay",
    description: "Change an overlay's start, duration, params (merged into the current ones), or code. Refused, with nothing changed, if the result fails in the sandbox. One undo.",
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      id: z.string(),
      start: z.number().optional(),
      duration: z.number().optional(),
      params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(),
      code: z.string().optional(),
    }),
  },
  {
    name: "remove_code_overlay",
    title: "Remove a motion overlay",
    description: "Remove one motion overlay by id. One undo.",
    readOnly: false,
    destructive: true,
    inputSchema: z.object({ versionId, id: z.string() }),
  },
  {
    name: "list_code_overlays",
    title: "List motion overlays",
    description: "Every motion overlay in the version in front: id, template or custom code, start, duration, params, and FAILED with the error for one that does not render.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId, }),
  },
  {
    name: "read_overlay_error",
    title: "Read an overlay's error",
    description: "Why a motion overlay does not render, or that it has no error. A failed overlay draws nothing and does not stop playback or export.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId, id: z.string() }),
  },
  {
    name: "read_overlay_code",
    title: "Read overlay code",
    description: "The code of a template (pass template) or of a placed overlay (pass id), to copy and change.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId, template: z.string().optional(), id: z.string().optional() }),
  },
  {
    name: "render_overlay_frames",
    title: "Look at overlay frames",
    description: "Pictures of one overlay alone, on grey, at the given seconds from its own start. The same time always draws the same. Look at three frames before you report.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      versionId,
      id: z.string(),
      times: z.array(z.number()).min(1).max(6),
    }),
  },
  {
    name: "read_export_frames",
    title: "Look at the exported file",
    description: "Pictures decoded from the exported MP4 itself at the given seconds of the file, in the same form as read_frames. Use it after export_versions to see what the person will get. Pass file to pick one of several; the last export is the default.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      times: z.array(z.number()).min(1).max(8),
      file: z.string().optional(),
    }),
  },
  {
    name: "list_versions",
    title: "List versions",
    description: "List the cuts of this project, which one is on screen (in front), which is main, and each opening line.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "create_version",
    title: "Create a version",
    description: "Copy the version in front into a new named cut and switch to it. The previous versions stay as they were. Use one version per option, and change only one thing in each.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ name: z.string().describe("Short name, such as Question hook.") }),
  },
  {
    name: "create_variations",
    title: "Create several variations",
    description: "Copy the main version into several variations in one call, one per spec, without changing what is on screen. Returns their ids. Use it when the person asks for variations or options. Then give each one to its own helper, at the same time if you can: every call a helper makes must pass that variation's versionId.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      variations: z.array(z.object({
        spec: z.string().min(1).max(160).describe("One line: the one thing this variation changes, such as Opens with a question."),
        name: z.string().max(40).optional().describe("Short name, such as Question hook. It names the exported file."),
      })).min(1).max(8),
      from: z.string().optional().describe("Version to copy. Default: the main one."),
    }),
  },
  {
    name: "switch_version",
    title: "Switch version",
    description: "Bring one version to the front. Later edits apply only to it. Pass the id from list_versions.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ versionId: z.string() }),
  },
  {
    name: "diff_versions",
    title: "Diff a version",
    description: "Say how one version differs from the main one: opening line, takes, captions, B-roll, and length.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId: z.string().optional() }),
  },
  {
    name: "export_versions",
    title: "Export versions",
    description: "Render each named version to an MP4 through the editor's video engine, with its captions and motion overlays, and save each as a download, plus a text file of what differs. Takes about as long as the video. Does not post anywhere. Then look at the files with read_export_frames.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ versionIds: z.array(z.string()).optional() }),
  },
  {
    name: "edit_opening",
    title: "Change the opening line",
    description: "Set the opening line and show it as a title over the first seconds. The clips do not move, so a hook made this way changes only the opening.",
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      opening: z.string().describe("The words. Lines are broken to fit by themselves."),
      y: z.number().min(0.1).max(0.9).optional().describe("How far down the picture, 0.1 to 0.9. Default 0.18, above a face."),
      versionId,
    }),
  },
  {
    name: "propose_plan",
    title: "Propose a plan",
    description:
      "Show the person a plan before anything changes: a one-line summary and numbered steps in plain words (no tool names, ids or times in seconds unless they help). Use it in Plan mode instead of editing; the person applies it from the editor as one undo step. It does not change the project.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      summary: z.string().min(1).max(160).describe("One line: what the plan does, such as Tighten the opening and add captions."),
      steps: z.array(z.string().min(1).max(240)).min(1).max(20).describe("The steps, in order, each one short sentence a person can read."),
    }),
  },
  {
    name: "read_style",
    title: "Read the person's style",
    description: "The style the person keeps for their cuts, in plain words, with where each value came from (measured, estimated, assumed, or set by them) and the values to copy: words in a caption, the caption look, the longest pause, cuts a minute, how a video opens, how much of it is footage that is not the speaker, and graphics a minute. Reads the style first cuts use. Call it before a first cut. It does not change the project.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "read_profile",
    title: "Read the person's profile",
    description: "What the person told Cobble about themselves when they set it up: what to call them, what they make (talking to camera, build in public, tutorials, vlogs, something else) and how often they post. Each part may be missing. Call it before scripting, to pitch the script to them; never read it back to them. It does not change the project.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "apply_style",
    title: "Apply the person's style",
    description: `Put a saved style on the cut: no pause longer than the style's is left in (each long pause is tightened to it, and captions follow the words), then the captions are regrouped to the style's words per caption and given its look (weight, colour, edge, size, position). Leave name out for the style first cuts use. How the video opens, the cuts a minute and the footage that is not the speaker are not done here; follow them when you cut. It remembers the result as the first cut. One undo. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      name: z.string().optional().describe("A saved style's name from read_style. Default: the style first cuts use."),
    }),
  },
  {
    name: "update_style",
    title: "Set or refine the style",
    description: "Change a saved style, or make a new one by passing a name that is not saved. Pass any values to set. With refine: true, take what the person changed by hand since the last first cut into the style, and say what changed (it needs a first cut remembered: apply_style or mark_first_cut did that). Values passed here count as set by the person. The reply starts with Done or Not done.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      name: z.string().optional().describe("Which style. Default: the style first cuts use. A name that is not saved makes a new style."),
      newName: z.string().optional().describe("Rename the style."),
      active: z.boolean().optional().describe("true: first cuts use this style."),
      refine: z.boolean().optional().describe("Update the style from the person's own edits since the last first cut."),
      wordsPerCaption: z.number().int().min(1).max(12).optional(),
      captionWeight: z.enum(["bold", "regular"]).optional(),
      captionColor: z.string().optional().describe("Six-digit hex, such as #ffffff."),
      captionEdge: z.enum(["shadow", "outline", "box"]).optional(),
      captionSize: z.number().min(1).max(20).optional().describe("Text height as a percent of the picture height."),
      captionPosition: z.enum(["top", "center", "bottom"]).optional(),
      pauseSeconds: z.number().min(0.15).max(3).optional().describe("The longest pause to leave, in seconds."),
      cutsPerMinute: z.number().min(0).max(120).optional(),
      hook: z.enum(["question", "bold-claim", "number", "straight-in"]).optional(),
      brollShare: z.number().min(0).max(1).nullable().optional().describe("0 to 1, the share of the time that is not the speaker. null: not worked out."),
      overlaysPerMinute: z.number().min(0).max(60).nullable().optional().describe("Graphics on screen a minute. null: not detected."),
    }),
  },
  {
    name: "mark_first_cut",
    title: "Mark the first cut as finished",
    description: "Say the first cut is finished. Cobble remembers how the cut looks, so that later, when the person has edited it by hand, Refine my style can tell what they changed. apply_style does this by itself; call this when you cut without it, as the last step before you report.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({ versionId }),
  },
  {
    name: "what_can_you_do",
    title: "What you can do",
    description: "List the editing tools on this bridge and the editor features they do not cover. Call this when you are unsure. It does not read or change the project.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  ...editTools,
  ...colorAudioTools,
  ...pictureTools,
  ...planTools,
  ...planMatchTools,
  ...cutTools,
  ...checkTools,
  ...reviewTools,
  ...buddyTools,
  ...makeTools,
  ...lookTools,
];
