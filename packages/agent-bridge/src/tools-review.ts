import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/** Same as in tools.ts; kept here so this file does not import its value (no cycle). */
const versionId = z.string().optional().describe("The version this is for. The review looks at the version on screen only; leave it out, or pass the one on screen.");

/** Check the cut (prompt 25): the cut against the plan, a studied reel, a first-time viewer, and its measured sound. */
export const reviewTools: BridgeTool[] = [
  {
    name: "review_cut",
    title: "Check the cut",
    description:
      "Check the finished cut before it is exported, through one lens or all four: plan (the cut against the video plan), sound (loudness, crackles, jumps between clips, music under the voice, silences, noise, all measured in code), inspiration (the cut's hook, cuts, pace, B-roll and payoff against a studied reel: structure only, never its words) and viewer (the picture measured in code, then a fresh agent run that knows nothing about the plan watches it once: what it shows, what it took from it, and Cobble's taste as a checklist). " +
      "Returns findings, each with an id, its time in the video, one plain sentence, the measured number where there is one, and what Fix does. The person sees the same findings in Check the cut and as markers on the timeline, with Fix and Ignore. " +
      "Report the counts and the one or two that matter most, with their times and numbers as given; never add your own. Never predict views or retention. The viewer lens is done blind: don't explain the video to it. Change nothing until the person accepts a finding, then use fix_finding, one at a time. Takes up to a few minutes for all four.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      versionId,
      lens: z.enum(["all", "plan", "sound", "inspiration", "viewer"]).optional().describe("Default all."),
      closeness: z.enum(["loose", "close", "beat"]).optional().describe("How close the cut should be to the studied reel: which differences count as findings (loose, close, or beat for beat). The numbers never change. Default: what the person chose, else close."),
      reelId: z.string().optional().describe("The studied reel to compare with (id from list_inspiration). Default: the one the person chose, else the newest studied one."),
    }),
  },
  {
    name: "watch_cut",
    title: "See what a first-time viewer gets",
    description:
      "What the first watch is given, and nothing more: frames from the cut with their times (denser in the first 3 seconds), the words said with their times, the captions as shown and the sound's numbers. To look at the cut yourself. You know the plan, so what you think of it is not a first watch: for that, use review_cut with lens viewer. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId }),
  },
  {
    name: "measure_sound",
    title: "Measure the cut's sound",
    description:
      "The cut's sound measured in code on the export's own mix: overall loudness (LUFS), true peak (dBTP), crackling stretches, each clip's loudness, voice over music, silences over 0.7 s, and the noise under the voice, with the targets. Say these numbers as they are; never estimate one. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({ versionId }),
  },
  {
    name: "fix_finding",
    title: "Fix one finding",
    description:
      "Apply the fix of one finding from review_cut, by its id: even out the volume, stop the clipping, lower the music under the voice, trim a silence, cut a part said twice, or follow the plan on a line. One undo step; the number is measured again and the reply gives it before and after. " +
      "Only what the person accepted, and one at a time. Some findings need judgement: the reply then says what to look at, and you make that one change with the edit tools. After fixes, review_cut again says how many are fixed and how many are left.",
    readOnly: false,
    destructive: true,
    inputSchema: z.object({ versionId, id: z.string().min(1).describe("The finding's id, as review_cut gave it.") }),
  },
];
