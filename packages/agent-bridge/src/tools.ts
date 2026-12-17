import * as z from "zod/v4";
import { CAPTION_STYLE_NAMES } from "./protocol";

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
      "Words with start and end in timeline seconds, from the timeline captions, and from a source transcript when one is already loaded. Use these times with edit_keep and edit_cut. This does not start a transcription.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      versionId,
      mediaId: z.string().optional().describe("Limit the source-transcript section to one media id from read_media."),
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
      "Pictures of the preview at the given timeline times, in seconds. One time is one frame. Several times are a strip in that order. Look at the images; the text only says which time each picture is.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      versionId,
      times: z.array(z.number()).min(1).max(8).describe("Timeline times in seconds, in the order to show them."),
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
    description: `Place media that is already in the library onto a track at a timeline time. This cannot import a file from disk. ${checkNote}`,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      mediaId: z.string().describe("Media id from read_media."),
      trackId: z.string().describe("Track id from read_timeline."),
      startTime: z.number(),
      duration: z.number().optional().describe("Timeline length in seconds. Omit to use the media's own length."),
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
    description: `Set the caption style, the size, the position (top, center or bottom), the maximum words per caption, or any of them together. read_timeline says the size now. Styles: ${CAPTION_STYLE_NAMES.join(", ")}. pop-words highlights one word at a time. If the timeline has no captions yet, this builds them from transcript words that fall inside the clips, then applies the limit. It does not transcribe. ${checkNote}`,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      style: z.enum(CAPTION_STYLE_NAMES).optional(),
      size: z.number().min(12).max(200).optional().describe("Text size. Nothing else about the captions changes."),
      wordsPerCaption: z.number().int().min(1).max(12).optional(),
      position: z.enum(["top", "center", "bottom"]).optional().describe("Where the captions sit in the picture. Nothing else about them changes."),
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
    description: "What to test next, from past trial sets and the style's preferences, in one or two sentences.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "export_project",
    title: "Open export",
    description:
      "Open the editor's export dialog so the person can choose a format and save. This does not write a file by itself. The reply says whether the dialog opened.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "list_overlay_examples",
    title: "List motion templates",
    description: "The six motion templates and their params: title-card, lower-third, counting-number, key-phrase, building-list, call-out. All are white with a soft shadow. Each draws over the whole frame, below the captions.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({}),
  },
  {
    name: "place_overlay_template",
    title: "Place a motion template",
    description: `Place a template at a timeline start for a duration, with its params (for counting-number: to, label, duration). It shows in the preview and in exports, and the person can move or delete it on the timeline. Look at a frame first so it does not cover the speaker's face; use the y param to move it. One undo. ${checkNote}`,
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
    description: "Place your own code: a function (t, params, size) that returns an SVG the size of the frame, where t is seconds from the overlay's start. It runs in a sandbox with no network, no storage, a fixed clock and seeded randomness, and a time limit per frame. Start from a template's code (read_overlay_code). If custom code is switched off, the reply says so; place a template instead.",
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
];
