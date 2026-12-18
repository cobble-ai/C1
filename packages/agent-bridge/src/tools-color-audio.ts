import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/** Colour, looking, sound and export: the tools that reach as far as the inspector's Color and Audio tabs. */

const versionId = z.string().optional().describe("The version this is for, from list_versions or create_variations. Leave it out for the version on screen. A version that is not on screen is changed without showing it.");

const checkNote =
  "The reply starts with Done, Not done, or Can't tell, after the editor reads the clips back. Treat only Done as success. One call is one undo step.";

const region = z.object({
  x: z.number().min(0).max(1).describe("Left edge, as a share of the frame width (0 is the left edge)."),
  y: z.number().min(0).max(1).describe("Top edge, as a share of the frame height (0 is the top)."),
  width: z.number().gt(0).max(1).describe("Width, as a share of the frame width."),
  height: z.number().gt(0).max(1).describe("Height, as a share of the frame height."),
}).describe("A part of the picture, as shares of the frame (0 to 1). x + width and y + height must be at most 1.");

const tint = z.object({
  hue: z.number().min(0).max(360).describe("Hue in degrees: 0 red, 30 orange/skin, 60 yellow, 120 green, 180 cyan, 210 blue, 270 purple, 330 magenta."),
  amount: z.number().min(0).max(1).describe("0 is no tint, 1 is a strong one."),
});

export const colorAudioTools: BridgeTool[] = [
  {
    name: "apply_color",
    title: "Grade clips",
    description:
      "Colour-grade video or image clips with the editor's own grade (the inspector's Color tab; no LUTs). Fields you leave out keep their value on that clip, so a call can change one thing. Units: temperature is a Kelvin-like shift, +300 warmer and -300 cooler, mapped onto the editor's -100 to 100 white-balance scale at about 60 K per step (so +300 is +5; the editor's own presets are Tungsten -40, Shade +30, so about -2400 K and +1800 K); tint is the editor's -100 to 100 (positive toward magenta); exposure is in stops, -2 to 2; contrast is a multiplier, 1 is none, 1.1 is a tenth more, held to 0.35 to 2.83; highlights, shadows, whites and blacks are -1 to 1; saturation is a multiplier for the whole picture, 1 is none, 0 is grey, 2 is double; hueSaturation scales saturation for ranges of hue (hue in degrees: 0 red, 30 skin, 120 green, 180 cyan, 210 blue; satScale 0 to 2; width is how many degrees either side of the hue the change reaches before fading out, default 30), and a list replaces the clip's earlier hue ranges, so pass all you want to keep (an empty list clears them); shadowsTint and highlightsTint push the dark or bright tones toward a hue (amount 0 to 1) on the colour wheels. reset: true clears the clip's whole grade first, then applies whatever else you passed. Saturation and hue ranges use the editor's Premiere-order grading pipeline; a clip with an older classic-order grade is moved to it, and the reply says so. The reply lists each clip's grade in these same units. Look at a frame afterward (read_frames, or inspect_color for numbers). " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipIds: z.array(z.string()).min(1).max(100).describe("Clip ids from read_timeline. Video and image clips only."),
      temperature: z.number().min(-6000).max(6000).optional().describe("Kelvin-like shift: +300 is warmer, -300 cooler. About 60 K per step of the editor's -100 to 100 scale."),
      tint: z.number().min(-100).max(100).optional().describe("The editor's tint, -100 (green) to 100 (magenta)."),
      exposure: z.number().min(-4).max(4).optional().describe("Stops, -2 to 2 (more is held to 2)."),
      contrast: z.number().min(0).max(10).optional().describe("Multiplier. 1 is none; 1.1 is a tenth more contrast; held to 0.35 to 2.83."),
      highlights: z.number().min(-1).max(1).optional(),
      shadows: z.number().min(-1).max(1).optional(),
      whites: z.number().min(-1).max(1).optional(),
      blacks: z.number().min(-1).max(1).optional(),
      saturation: z.number().min(0).max(2).optional().describe("Multiplier for the whole picture. 1 is none, 0 is grey, 2 is double."),
      hueSaturation: z.array(z.object({
        hue: z.number().min(0).max(360).describe("Degrees: 0 red, 30 skin, 120 green, 180 cyan, 210 blue."),
        satScale: z.number().min(0).max(2).describe("0 removes the colour, 1 leaves it, 2 doubles it."),
        width: z.number().min(1).max(180).optional().describe("Degrees either side of hue before the change fades out. Default 30."),
      })).max(12).optional().describe("Saturation for ranges of hue. Replaces the clip's earlier hue ranges."),
      shadowsTint: tint.optional().describe("Push the shadows toward a hue."),
      highlightsTint: tint.optional().describe("Push the highlights toward a hue."),
      reset: z.boolean().optional().describe("Clear the clip's whole grade first (including any LUT), then apply the rest."),
    }),
  },
  {
    name: "copy_clip_settings",
    title: "Copy settings between clips",
    description:
      "Copy settings from one clip onto others, in one undo step. what is a list of: color (the whole grade, as in apply_color; a clip with no grade clears the others'), transform (position, scale, rotation, anchor, opacity, crop), effects (the video effect stack, with new ids), volume (the clip volume, 0 to 4; volume lanes and fades are not copied), speed (playback speed, which changes the targets' lengths). Nothing else about the targets changes. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      fromClipId: z.string().describe("The clip to copy from, from read_timeline."),
      toClipIds: z.array(z.string()).min(1).max(100).describe("The clips to copy onto."),
      what: z.array(z.enum(["color", "transform", "effects", "volume", "speed"])).min(1).describe("Which settings to copy."),
    }),
  },
  {
    name: "inspect_color",
    title: "Measure a frame's colour",
    description:
      "Measure the picture at one moment, in numbers, so shots can be matched across cuts. Give time (timeline seconds), or clipId plus clipTime (seconds into that clip's own footage, as the clip plays: 0 is its first frame). region limits it to a part of the picture (shares 0 to 1). It reports mean luma, the 1st and 99th percentile of luma (the black and white levels), mean RGB, mean saturation, a skin-tone estimate (share, mean hue and saturation of the pixels whose hue is 5 to 50 degrees, not dark and moderately saturated), and the share of clipped highlights and crushed blacks. Luma is Rec. 709 on the preview's encoded 0 to 255 values, shown as 0 to 100; it is measured on the preview picture (scaled to at most 640 wide, graded and with titles and captions on it if they are up at that moment), not on the source file. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      versionId,
      time: z.number().min(0).optional().describe("Timeline seconds. Use this, or clipId with clipTime."),
      clipId: z.string().optional().describe("A clip from read_timeline, with clipTime."),
      clipTime: z.number().min(0).optional().describe("Seconds into the clip as it plays on the timeline (0 is its first frame)."),
      region: region.optional(),
    }),
  },
  {
    name: "inspect_media",
    title: "Look at a library file",
    description:
      "Pictures from a library file that is not on the timeline, so you can choose moments in a source before cutting. times are seconds in the file (up to 8, in the order to show them). region shows only that part, zoomed. Frames are decoded from the file itself at up to 640 wide. A video or an image works; an audio file has no picture. The reply names each time. Look at the images. Read-only.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      mediaId: z.string().describe("A media id from read_media."),
      times: z.array(z.number().min(0)).min(1).max(8).describe("Seconds in the file, in the order to show them."),
      region: region.optional(),
    }),
  },
  {
    name: "detect_beats",
    title: "Find the beats",
    description:
      "Find the beat and onset times in an audio file, or in a video file's sound, from the library (read_media). Times are seconds in the file, not on the timeline. start and end limit the part of the file the answer covers (the whole file is read at 16 kHz mono, a packet at a time, so a long 4K file's picture is never held in memory). Reports the tempo in BPM with a confidence from 0 to 1, the downbeats, every hit the detector heard with its strength (0 to 1, relative to the loudest hit), and the strongest hits (strength 0.7 or more, at most 24) marked. Beats are the tempo grid snapped to the hits that sit on it; a beat with no hit under it is marked as filled in. This is an energy-onset detector: it is reliable for drums and clicks, and unreliable for sustained or very sparse music (the confidence says so). Read-only; it can take 10 to 60 seconds on a long file.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      mediaId: z.string().describe("An audio file, or a video file with sound, from read_media."),
      start: z.number().min(0).optional().describe("Seconds in the file to start at. Default 0."),
      end: z.number().min(0).optional().describe("Seconds in the file to stop at. Default the end."),
    }),
  },
  {
    name: "denoise_audio",
    title: "Reduce background noise",
    description:
      "Add the editor's own noise reduction effect (the inspector's Noise Reduction) to a clip's sound, or change it if the clip already has one. amount is how much noise to take out, 0 (none) to 1 (all the detector finds); the default 0.3 is a light pass that keeps the voice natural. Threshold -40 dB, attack 10 ms, release 100 ms, balanced focus. For a video clip it goes on the sound the clip plays (a separate audio clip it was detached to, if there is one). Listen with play_range afterward. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("A clip id from read_timeline: an audio clip, or a video clip with sound."),
      amount: z.number().min(0).max(1).optional().describe("0 to 1. Default 0.3."),
      focus: z.enum(["balanced", "speech", "whiteNoise", "music", "heavy", "wind", "hum"]).optional().describe("What kind of noise to aim at. Default balanced; speech keeps voices, hum is for mains hum, wind for wind rumble."),
    }),
  },
  {
    name: "match_loudness",
    title: "Match the loudness of clips",
    description:
      "Measure each clip's integrated loudness (LUFS, ITU-R BS.1770 gated) over the part of it that plays, then set each clip's volume so they all reach targetLufs. The volume goes up to 4 (+12 dB), beyond edit_volume's 1, so a quiet clip can be raised; a clip that would need more is raised as far as that allows and the reply says it fell short. A clip with a volume lane has the lane scaled. The reply gives each clip's loudness before and after (measured again after the change), and its change in dB. It sets clip volume only: no compressor, no limiter, so peaks rise with the gain. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipIds: z.array(z.string()).min(1).max(50).describe("Clips from read_timeline: audio clips, or video clips with sound."),
      targetLufs: z.number().min(-40).max(-5).optional().describe("Integrated loudness to reach. Default -16 (a common level for spoken video online)."),
    }),
  },
  {
    name: "detect_scenes",
    title: "Find the cuts in a file",
    description:
      "Find where the picture cuts in a video file from the library, the way Detect Scene Edits does on a clip: hard cuts, cross-dissolves and fades through black, in seconds in the file. The file is sampled at 5 frames per second at 96 px wide, so cuts are found to about a fifth of a second and then refined. threshold is sensitivity from 0 to 1 (default 0.5): higher finds more cuts, including small ones; lower only the obvious ones. Read-only. Use inspect_media to look at the moments it finds.",
    readOnly: true,
    destructive: false,
    inputSchema: z.object({
      mediaId: z.string().describe("A video file from read_media."),
      threshold: z.number().min(0).max(1).optional().describe("Sensitivity 0 to 1. Default 0.5. Higher finds more cuts."),
    }),
  },
  {
    name: "apply_audio_effect",
    title: "Add an audio effect",
    description:
      "Add one of the inspector's audio effects to a clip's sound, or change it if the clip already has one of that kind: eq (preset: voice-clarity, low-cut, warmth, presence, or your own bands: [{type: lowshelf|highshelf|peaking|lowpass|highpass|notch, frequency 20 to 20000 Hz, gain -24 to 24 dB, q 0.1 to 18}]), compressor (preset: voice or gentle, or threshold -60 to 0 dB, ratio 1 to 20, attack 0.001 to 1 s, release 0.01 to 3 s, knee 0 to 40 dB, makeupGain 0 to 24 dB), pan (value -1 left to 1 right), gate (preset: dialogue, tight, or threshold -80 to 0 dB, range -80 to 0 dB, attack 0.0002 to 0.2 s, hold 0 to 1 s, release 0.01 to 2 s: closes between phrases), limiter (preset: broadcast, streaming, or ceiling -24 to 0 dB, release 0.01 to 1 s: a lookahead true-peak limiter). params gives the values by name and wins over the preset. Not covered: ducking, fades (edit_fades), volume (edit_volume, match_loudness) and the creative effects. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("A clip id from read_timeline: an audio clip, or a video clip with sound."),
      effect: z.enum(["eq", "compressor", "pan", "gate", "limiter"]),
      preset: z.string().optional().describe("eq: voice-clarity, low-cut, warmth, presence. compressor: voice, gentle. gate: dialogue, tight. limiter: broadcast, streaming."),
      params: z.record(z.string(), z.unknown()).optional().describe("Values by name for the effect, as listed in the description."),
    }),
  },
];
