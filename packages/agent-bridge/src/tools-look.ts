import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/** Same as in tools.ts; kept here so this file does not import its value (no cycle). */
const versionId = z.string().optional().describe("The version this is for. These look at the version on screen only; leave it out, or pass the one on screen.");

/** What is seen on every word (prompt 31): the shot log, the visual plan, framing, the measured check, and two small questions. */
export const lookTools: BridgeTool[] = [
  {
    name: "shot_log",
    title: "See what is in every clip",
    description:
      "What every clip shows, moment by moment: in plain words, who talks to the camera, words that can be read in it, how close, and TROUBLE where it is dark, shaky, cut-off, too-close, sideways, only somebody setting up the camera, or has no face. Use it to choose B-roll by what it means (\"the blackboard that says 1000 Users\"), never by file name. Clips are looked at once, in the background; the first call may wait for that. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ mediaId: z.string().optional().describe("Only this clip. Default: all of them.") }),
  },
  {
    name: "visual_plan",
    title: "Decide what is seen on every line",
    description:
      "For a video with a plan: what a viewer sees on each line, on which words, from which clip and second, and how close the speaker is. Without lines it reads what is decided now. With lines it checks them in code against the clips and Cobble's taste (a clip that isn't there, a moment past its end, words that aren't in the line, a dark or shaky moment, somebody talking under other words, too little or too much B-roll), saves what holds, and says what doesn't. " +
      "build_cut_from_plan makes this by itself, so call it to change what is seen: then build_cut_for_line puts that line in the video. Pictures go over the speaker, muted, and the voice goes on.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      lines: z.array(z.object({
        lineId: z.string(),
        pictures: z.array(z.object({
          words: z.string().min(1).describe("The exact words of the line it is up for."),
          mediaId: z.string(),
          at: z.number().min(0).describe("Seconds into that clip."),
          why: z.string().max(160).optional(),
          asked: z.boolean().optional().describe("True only when the person asked for this very picture: it is then built whatever the check says."),
        })).max(3),
        framing: z.enum(["wide", "medium", "close"]).optional(),
        push: z.boolean().optional().describe("A slow push in on this line. One or two in a video."),
        held: z.boolean().optional().describe("Stay on one still shot on purpose: a joke, something heartfelt."),
      })).max(60).optional(),
    }),
  },
  {
    name: "frame_shot",
    title: "Frame a shot, or push in slowly",
    description:
      "Frame a clip on the timeline on the face that is in it, or on what the shot is about: size wide, medium or close. It uses the clip's own spare pixels and never blows it up past sharp. push \"in\" or \"out\" adds a real, eased zoom on the footage, in the preview and the export; \"none\" takes one away. from and to (timeline seconds) push only over that stretch, such as while one thing is said. " +
      "Use this for \"closer\", \"cut my head less\", \"zoom in slowly when I say it\". One undo step.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      size: z.enum(["wide", "medium", "close"]).optional().describe("Default: as it is, or medium for a clip that was never framed."),
      push: z.enum(["in", "out", "none"]).optional(),
      by: z.number().min(0.03).max(0.5).optional().describe("How much closer, 0.08 is 8%. Default 0.08, a push you feel more than see. More only when the person asks."),
      from: z.number().min(0).optional(),
      to: z.number().min(0).optional(),
    }),
  },
  {
    name: "measure_look",
    title: "Measure how the cut looks",
    description:
      "The cut measured in code against Cobble's taste, in seconds: words that aren't still long enough, two things to read at once, something shown before it is said, the longest still shot, how much is B-roll, faces that are cut off, low, small or dark, and words under a phone's own buttons. Quick, and it asks nobody. " +
      "Call it after you made or changed a cut, before you say it is ready. Fix what it finds, measure again, two rounds at most; then show the person and say in a few words what is left. What the person asked for stays, whatever it says. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId }),
  },
  {
    name: "ask_for_footage",
    title: "Ask for a clip that is missing",
    description:
      "One tiny question with Add it and Skip, when a line names something no clip shows and seeing it would really help: \"Got a screen recording of the app?\". When they add it, Cobble puts it on those words by itself. One at a time, and never twice for the same thing. Not for something a clip already shows: read shot_log first.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      what: z.string().min(3).max(60).describe("What to ask for, as it goes in \"Got …?\": \"a screen recording of the app\"."),
      lineId: z.string().describe("The plan line it is for."),
      words: z.string().optional().describe("The exact words of the line it goes on. Default: the whole line."),
    }),
  },
  {
    name: "ask_to_keep",
    title: "Ask: just this video, or always",
    description:
      "After you did what somebody asked about how their videos look or move (\"too fast\", \"less text\", \"stop zooming\", \"more B-roll\"), show one small question: Just this video, or Always. Always becomes a line in their style that every later cut follows, and that they can read and delete. Do the change first, then call this once, and don't ask the same in words. Not for a change to one clip or one graphic only.",
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      about: z.enum(["slower", "faster", "less-text", "no-text", "calmer", "no-push", "more-broll", "less-broll", "no-broll"]).describe("slower: too fast to take in. faster: too slow. less-text and no-text: on screen besides captions. calmer: fewer and smaller zooms. no-push: no zooms at all. more-broll, less-broll, no-broll."),
    }),
  },
];
