import * as z from "zod/v4";
import type { BridgeTool } from "./tools";

/** Which cut a call is for. Same as in tools.ts; kept here so this file does not import its value (no cycle). */
const versionId = z.string().optional().describe("The version this is for, from list_versions or create_variations. Leave it out for the version on screen. A version that is not on screen is changed without showing it.");

const checkNote =
  "The reply starts with Done, Not done, or Can't tell, after the editor compares the project. Treat only Done as success. One call is one undo step.";

const point = z.object({ x: z.number(), y: z.number() });

/** The effects the editor offers a clip, by the name this tool takes. The test in picture-math.test.ts keeps the list in step with the editor's own. */
export const BASIC_EFFECTS = [
  "brightness", "contrast", "saturation", "hue", "grayscale", "sepia", "invert", "tonal", "temperature", "tint",
  "blur", "motion-blur", "radial-blur", "sharpen", "vignette", "grain", "shadow", "glow", "chromatic-aberration", "chromaKey",
] as const;

export const PRO_EFFECTS = [
  "mosaic", "posterize", "mirror", "lens-distortion", "directional-blur", "find-edges", "emboss", "exposure", "threshold", "halftone",
  "vhs-glitch", "unsharp-mask", "gaussian-blur", "crop", "vibrance", "skew", "hsl-secondary", "camera-blur", "channel-blur", "tilt-shift",
  "luma-key", "color-key", "ultra-key", "alpha-adjust", "leave-color", "change-to-color", "solarize", "levels", "channel-mixer", "tint-map",
  "spherize", "twirl", "ripple", "turbulent-displace", "offset", "corner-pin", "polar-coordinates", "replicate", "color-emboss", "noise",
  "bevel-alpha", "four-color-gradient", "lens-flare", "strobe-light", "grid", "dehaze", "deflicker", "deband", "lumetri-creative",
  "lens-correction", "echo", "posterize-time",
  "vr-rotate-sphere", "vr-projection", "vr-blur", "vr-plane-to-sphere", "vr-sharpen", "vr-glow", "vr-chromatic-aberrations", "vr-digital-glitch", "vr-de-noise",
] as const;

const FOUND = [...BASIC_EFFECTS, "drop-shadow", ...PRO_EFFECTS].join(", ");

const textFields = {
  font: z.string().optional().describe("A font family name, such as Playfair Display. If it is not installed (catalog fonts are fetched when online), the first installed one of fallbackFonts is used, else a serif or sans like it; the reply says which."),
  fallbackFonts: z.array(z.string()).max(8).optional().describe("Font families to try, in order, when font is not installed."),
  bold: z.boolean().optional().describe("Bold. Default true."),
  italic: z.boolean().optional().describe("Italic. Default false."),
  uppercase: z.boolean().optional().describe("Store the words in capitals."),
  size: z.number().min(6).max(1000).optional().describe("Font size in pixels at the canvas size (a 1080-high canvas: 48 is a small title, 120 is large)."),
  widthShare: z.number().min(0.02).max(2).optional().describe("Or: the width of the text block as a share of the canvas width (0.6 is 60%). The size is worked out from the words and the font. Use size or widthShare, not both."),
  color: z.string().optional().describe("Fill colour as hex, such as #F4DE43. Default #FFFFFF."),
  outline: z.union([z.literal(false), z.object({ width: z.number().min(0).max(100), color: z.string().optional() })]).optional().describe("{width px, color} for an outline, or false for none. Default none."),
  shadow: z.union([z.literal(false), z.object({
    blur: z.number().min(0).max(200).describe("Softness in pixels."),
    opacity: z.number().min(0).max(1).describe("0 to 1."),
    offsetX: z.number().optional().describe("Pixels right. Default 0."),
    offsetY: z.number().optional().describe("Pixels down. Default a few pixels, a share of the size."),
    color: z.string().optional().describe("Hex. Default #000000."),
  })]).optional().describe("A shadow behind the words, or false for none. Default: a soft dark shadow."),
  center: point.optional().describe("Where the text block's centre sits on the canvas, each 0 to 1 (0.5, 0.5 is the middle; 0.5, 0.82 is low). Default 0.5, 0.5."),
  align: z.enum(["left", "center", "right"]).optional().describe("Alignment of the lines. Default center."),
  animation: z.enum(["none"]).optional().describe("none: the text cuts on and off (the only choice)."),
};

export const pictureTools: BridgeTool[] = [
  {
    name: "edit_transform",
    title: "Crop, fit, zoom and place a clip",
    description:
      "Set how a picture clip (video or still) sits in the frame, the same controls as the inspector's Transform tab. All params are optional; whatever you leave out stays as it is. " +
      "crop {left,right,top,bottom}: insets as a share of the source, 0 to 0.95 each; all zero removes the crop. " +
      "fit: fill scales the cropped picture to cover the whole canvas (no gaps), fit places it inside the canvas, none leaves the fit as it is. " +
      "zoom: 1 is the picture as fitted (with fit fill: covering the canvas); 1.5 is 50% larger. " +
      "center {x,y}: the point of the SOURCE (0 to 1 each) that sits at the canvas centre. A 4:3 window at zoom z on a 2160×3840 portrait on a 1440×1080 canvas is 1/z of the source width and 0.4219/z of its height, centred there; with fit fill, zoom and center work that out against the whole source (an earlier crop is replaced by the window), and center is moved if needed to keep the picture inside the footage. " +
      "widthShare: the picture is drawn this share of the canvas width wide (0.58 is 58%), for stills and overlays; with it, center is read as a place on the canvas. Use zoom or widthShare, not both. " +
      "position {x,y}: where the clip's centre sits on the canvas, 0 to 1 each (0.5, 0.5 is the middle). Use position or center, not both. " +
      "rotation: degrees (-3 tilts left). opacity: 0 to 1. blendMode: a blend mode name such as multiply, screen, overlay (normal removes it); blendOpacity: 0 to 100. " +
      "The reply says what the picture now shows (the drawn size, whether it covers the canvas, and which part of the source is on screen). To move these over time use set_keyframes. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("A video or image clip from read_timeline."),
      crop: z.object({ left: z.number().min(0).max(0.95), right: z.number().min(0).max(0.95), top: z.number().min(0).max(0.95), bottom: z.number().min(0).max(0.95) }).optional().describe("Insets, each 0 to 0.95 of the source."),
      fit: z.enum(["fill", "fit", "none"]).optional(),
      zoom: z.number().min(0.05).max(20).optional(),
      center: point.optional(),
      widthShare: z.number().min(0.01).max(10).optional(),
      position: point.optional(),
      rotation: z.number().min(-3600).max(3600).optional(),
      opacity: z.number().min(0).max(1).optional(),
      blendMode: z.string().optional(),
      blendOpacity: z.number().min(0).max(100).optional(),
    }),
  },
  {
    name: "set_keyframes",
    title: "Animate a clip property",
    description:
      "Replace one property's keyframes on a clip. points: [{time, value}], time in seconds from the clip's start (0 to the clip's length). " +
      "property zoom: a number (1 is the fitted size; the centre stays where it is). center: {x,y} of the source, 0 to 1 (the point at the canvas centre; the zoom stays). position: {x,y} on the canvas, 0 to 1. scale: a number, the size multiplier. rotation: degrees. opacity: 0 to 1. " +
      "volume: dB (0 is the clip's own level; -14 is quiet under speech; the lane tops out at +12), written to the clip's volume lane; easeFrames (frames at the project rate): a change from one level to the next holds the old level, then ramps over that many frames and arrives on the new point's time. " +
      "easing: linear (default), ease (starts and ends gently; volume draws it as a straight ramp) or hold (steps: the value jumps at the next point). Zoom and center are made from the clip's scale and position, because the editor animates those; in between two points a zoom and a pan move together in a straight line, which is close but not exactly a zoom on a fixed point. " +
      "The property's earlier keyframes on the clip are replaced; other properties keep theirs. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      property: z.enum(["zoom", "center", "position", "scale", "rotation", "opacity", "volume"]),
      points: z.array(z.object({ time: z.number().min(0), value: z.union([z.number(), point]) })).min(1).max(60),
      easing: z.enum(["linear", "ease", "hold"]).optional(),
      easeFrames: z.number().min(0).max(600).optional().describe("Volume only: ramp length in frames at the project's frame rate."),
    }),
  },
  {
    name: "edit_freeze_frame",
    title: "Hold one frame",
    description:
      "Place a clip that holds one frame of a video file for a set time (a freeze frame). mediaId from read_media; sourceTime: seconds into the file; frames (a count at the project's frame rate) or duration (seconds): how long to hold; trackId: a track id from read_timeline, or Main or B-roll (made if missing); startTime: timeline seconds. " +
      "The held clip has its sound muted. It is made as a clip on its own that the editor's Freeze Frame control (speed section of the inspector) holds for its whole length, so it moves, trims and takes effects like any clip. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      mediaId: z.string().describe("A video file from read_media."),
      sourceTime: z.number().min(0).describe("Seconds into the file."),
      frames: z.number().int().min(1).max(100000).optional().describe("How many frames to hold, at the project frame rate."),
      duration: z.number().positive().max(3600).optional().describe("Or how long to hold, in seconds."),
      trackId: z.string().describe("A track id, or Main or B-roll."),
      startTime: z.number().min(0).describe("Timeline seconds."),
    }),
  },
  {
    name: "edit_duplicate_clip",
    title: "Duplicate a clip",
    description:
      "Make a copy of a clip with the same transform, effects, colour grade, keyframes and masks (a video or image clip; a text clip is copied with its style). The copy goes on trackId (default: a new track directly above the clip's, of the same kind) at startTime (default the same as the original). Use it for a blurred region over a still: duplicate, then apply_effect blur and a mask on the copy. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string(),
      trackId: z.string().optional().describe("A track id from read_timeline, or Main or B-roll. Default: a new track just above the clip's."),
      startTime: z.number().min(0).optional().describe("Timeline seconds. Default: the original's."),
    }),
  },
  {
    name: "apply_effect",
    title: "Add, change or remove a clip effect",
    description:
      "Put a video effect on a clip, change one it already has (params are merged in), or remove it (remove: true). The effects the editor offers: " + FOUND + ". " +
      "blur: params.radius in pixels at the canvas size (default 10); it is scaled to the footage's own pixels, so it looks the same whatever the source size. The editor's GPU blur stops at 10 pixels of the footage's own resolution, so a very large radius draws as 10 (the reply says so). " +
      "drop-shadow (the editor's shadow effect): params blur (pixels, default 12), opacity (0 to 1, default 0.5), offsetX (default 0), offsetY (default 6), color (default #000000), also at canvas size. On a fully opaque picture the editor insets it a little (up to 15%) to make room for the shadow; a picture with transparent edges is shadowed at full size. " +
      "Other effects take the parameters the inspector shows (brightness: value -100 to 100; contrast, saturation: value, 1 is neutral; hue: rotation degrees; sharpen, grain, vignette: amount; grayscale, sepia, invert: amount 0 to 1; temperature, tint: value; motion-blur: distance, angle; radial-blur: amount, centerX, centerY; mosaic, posterize and the rest: their own named values) and start from the editor's own defaults. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("A video or image clip from read_timeline."),
      effect: z.string().describe("An effect name from the list in the description. drop-shadow and shadow are the same."),
      params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
      remove: z.boolean().optional().describe("Remove this effect from the clip."),
    }),
  },
  {
    name: "add_texts",
    title: "Add text on exact frames",
    description:
      "Plain text clips. For a title, a name, a number or any graphic the person asks for, use make_clip instead: it follows the video's look and they can edit it. Add one or more text clips, each on a text track from start to end (timeline seconds, rounded to exact frames at the project's frame rate; the reply says when it rounded). " +
      "Each text: text (new lines allowed), start, end, and any of font, fallbackFonts, bold, italic, uppercase, size or widthShare, color, outline, shadow, center, align. Defaults: the editor's font, bold, white, no outline, a soft dark shadow, centred, cut on and off with no animation. " +
      "trackId: a text track id, or leave it out for the Titles track above everything (made if missing). Several texts may overlap in time on one track. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      texts: z.array(z.object({
        text: z.string().min(1).max(2000),
        start: z.number().min(0).describe("Timeline seconds."),
        end: z.number().min(0).describe("Timeline seconds, after start."),
        ...textFields,
      })).min(1).max(40),
      trackId: z.string().optional().describe("A text track id from read_timeline. Default: the Titles track above everything."),
    }),
  },
  {
    name: "update_text",
    title: "Change a text clip",
    description:
      "Change a text clip made by add_texts or edit_add_overlay: any of text, start, end (rounded to exact frames), font (with fallbackFonts), bold, italic, uppercase, size or widthShare, color, outline, shadow, center, align. What you leave out stays as it is. The id comes from read_timeline. " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      clipId: z.string().describe("A text clip id from read_timeline."),
      text: z.string().min(1).max(2000).optional(),
      start: z.number().min(0).optional().describe("Timeline seconds."),
      end: z.number().min(0).optional().describe("Timeline seconds."),
      ...textFields,
    }),
  },
  {
    name: "manage_tracks",
    title: "Add, remove, rename, reorder or switch tracks",
    description:
      "Change the track list. action: add (type video, audio or text; name optional; position optional: 0 is the top of the timeline, which draws over the tracks below it), remove (trackId; its clips go with it), rename (trackId, name), reorder (trackId, position: its new place in the list, 0 the top), mute / unmute (a track's sound), lock / unlock (stops edits to its clips), hide / show (a video track's picture). trackId is a track id from read_timeline. " + checkNote,
    readOnly: false,
    destructive: true,
    inputSchema: z.object({
      versionId,
      action: z.enum(["add", "remove", "rename", "reorder", "mute", "unmute", "lock", "unlock", "hide", "show"]),
      trackId: z.string().optional(),
      type: z.enum(["video", "audio", "text"]).optional().describe("For add."),
      name: z.string().min(1).max(60).optional().describe("For add and rename."),
      position: z.number().int().min(0).optional().describe("For add and reorder. 0 is the top."),
    }),
  },
  {
    name: "manage_masks",
    title: "Masks on a clip",
    description:
      "List, add, change or remove masks on a clip (the inspector's Masks section). action: list (clipId); add (clipId, shape rectangle or ellipse, and rect {x,y,width,height} for a rectangle or ellipse {cx,cy,rx,ry} for an ellipse, all 0 to 1 of the frame; feather 0 to 100; expansion -100 to 100; opacity 0 to 1; inverted; appliesTo visibility (cuts the clip to the shape; default) or effects (keeps the whole clip and limits its effects and colour to the shape: use it to blur one region)); update (maskId plus any of those); remove (maskId). " + checkNote,
    readOnly: false,
    destructive: false,
    inputSchema: z.object({
      versionId,
      action: z.enum(["list", "add", "update", "remove"]),
      clipId: z.string(),
      maskId: z.string().optional(),
      shape: z.enum(["rectangle", "ellipse"]).optional(),
      rect: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0.001).max(1), height: z.number().min(0.001).max(1) }).optional(),
      ellipse: z.object({ cx: z.number().min(0).max(1), cy: z.number().min(0).max(1), rx: z.number().min(0.001).max(1), ry: z.number().min(0.001).max(1) }).optional(),
      feather: z.number().min(0).max(100).optional(),
      expansion: z.number().min(-100).max(100).optional(),
      opacity: z.number().min(0).max(1).optional(),
      inverted: z.boolean().optional(),
      appliesTo: z.enum(["visibility", "effects"]).optional(),
    }),
  },
];
