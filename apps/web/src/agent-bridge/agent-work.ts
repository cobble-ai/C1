import type { Project } from "@openreel/core";

/** What the agent is doing, worked out from the real tool call and the project before and after it. Nothing here is timed or made up. */

/** One thing on the timeline that a person can see move. */
export interface WorkItem {
  id: string;
  kind: "clip" | "title" | "graphic" | "overlay";
  start: number;
  duration: number;
  track: string;
  mediaId?: string;
  inPoint?: number;
  outPoint?: number;
  speed?: number;
}

export interface Work {
  items: Map<string, WorkItem>;
  captions: string;
}

export interface WorkChange {
  /** Things now somewhere else, and the time on the timeline each came from. A piece of a cut clip comes from where it was in that clip. */
  moved: Array<{ id: string; from: number }>;
  added: string[];
  removed: string[];
  captions: boolean;
  /** The picture has something new over it: a title, graphic, overlay or caption. */
  picture: boolean;
}

export function workOf(project: Project): Work {
  const items = new Map<string, WorkItem>();
  for (const track of project.timeline.tracks) {
    for (const clip of track.clips) items.set(clip.id, { id: clip.id, kind: "clip", start: clip.startTime, duration: clip.duration, track: track.id, mediaId: clip.mediaId, inPoint: clip.inPoint, outPoint: clip.outPoint, speed: clip.speed ?? 1 });
  }
  const placed = (kind: WorkItem["kind"], list: ReadonlyArray<{ id: string; startTime: number; duration: number; trackId: string }> | undefined) => {
    for (const item of list ?? []) items.set(item.id, { id: item.id, kind, start: item.startTime, duration: item.duration, track: item.trackId });
  };
  placed("title", project.textClips);
  placed("graphic", project.shapeClips);
  placed("graphic", project.svgClips);
  placed("graphic", project.stickerClips);
  for (const overlay of project.codeOverlays ?? []) items.set(overlay.id, { id: overlay.id, kind: "overlay", start: overlay.start, duration: overlay.duration, track: "overlays" });
  return { items, captions: JSON.stringify((project.timeline.subtitles ?? []).map((cue) => [cue.text, cue.startTime, cue.style, cue.animationStyle])) };
}

/** Where on the old timeline this piece of footage was, or undefined when it was not there. */
function cameFrom(piece: WorkItem, before: Work): number | undefined {
  if (piece.kind !== "clip" || piece.inPoint === undefined) return undefined;
  for (const old of before.items.values()) {
    if (old.mediaId !== piece.mediaId || old.track !== piece.track || old.inPoint === undefined || old.outPoint === undefined) continue;
    if (piece.inPoint >= old.inPoint - 0.01 && piece.inPoint < old.outPoint) return old.start + (piece.inPoint - old.inPoint) / Math.abs(old.speed || 1);
  }
  return undefined;
}

export function changeBetween(before: Work, after: Work): WorkChange {
  const change: WorkChange = { moved: [], added: [], removed: [], captions: before.captions !== after.captions, picture: false };
  for (const item of after.items.values()) {
    const old = before.items.get(item.id);
    const from = old ? old.start : cameFrom(item, before);
    if (from === undefined) change.added.push(item.id);
    else if (Math.abs(from - item.start) > 0.001 || (old && old.track !== item.track)) change.moved.push({ id: item.id, from });
  }
  for (const id of before.items.keys()) if (!after.items.has(id)) change.removed.push(id);
  change.picture = change.captions || change.added.some((id) => after.items.get(id)?.kind !== "clip");
  return change;
}

export type WorkArea = "timeline" | "preview" | "library" | "versions";

/** Tool name → while it runs, when it is done, and where on screen it happens. */
const WORDS: Record<string, [doing: string, did: string, area: WorkArea]> = {
  read_project: ["Looking at the project", "Looked at the project", "library"],
  read_timeline: ["Looking at the timeline", "Looked at the timeline", "timeline"],
  read_media: ["Looking through the footage", "Looked through the footage", "library"],
  read_transcript: ["Reading what was said", "Read what was said", "library"],
  read_takes: ["Comparing the clips", "Compared the clips", "library"],
  read_frames: ["Looking at the picture", "Looked at the picture", "preview"],
  edit_keep: ["Keeping the best parts", "Kept the best parts", "timeline"],
  edit_cut: ["Cutting a part out", "Cut a part out", "timeline"],
  edit_trim: ["Trimming a clip", "Trimmed a clip", "timeline"],
  edit_split: ["Splitting a clip", "Split a clip", "timeline"],
  edit_reorder: ["Moving a clip", "Moved a clip", "timeline"],
  edit_delete: ["Removing a clip", "Removed a clip", "timeline"],
  edit_add_clip: ["Adding a clip", "Added a clip", "timeline"],
  edit_detach_audio: ["Detaching the sound", "Detached the sound", "timeline"],
  import_media: ["Bringing in files", "Brought in files", "library"],
  remove_silence: ["Removing silences", "Removed silences", "timeline"],
  insert_clips: ["Inserting a clip", "Inserted a clip", "timeline"],
  swap_clip_media: ["Swapping footage", "Swapped footage", "timeline"],
  edit_transition: ["Adding a transition", "Changed a transition", "timeline"],
  edit_markers: ["Marking the timeline", "Marked the timeline", "timeline"],
  edit_ducking: ["Ducking the music", "Ducked the music", "timeline"],
  search_media: ["Searching the footage", "Searched the footage", "library"],
  rename_media: ["Renaming a file", "Renamed a file", "library"],
  create_project: ["Making a new project", "Made a new project", "library"],
  set_project: ["Changing the project settings", "Changed the project settings", "preview"],
  edit_add_overlay: ["Adding something over the picture", "Added something over the picture", "timeline"],
  edit_captions: ["Working on the captions", "Changed the captions", "preview"],
  edit_text: ["Changing a title", "Changed a title", "timeline"],
  edit_volume: ["Changing the volume", "Changed the volume", "timeline"],
  edit_speed: ["Changing a clip's speed", "Changed a clip's speed", "timeline"],
  edit_fades: ["Fading the sound", "Faded the sound", "timeline"],
  edit_pace: ["Changing the pace", "Changed the pace", "timeline"],
  edit_transform: ["Cropping and placing a clip", "Cropped and placed a clip", "preview"],
  shot_log: ["Looking at every clip", "Looked at every clip", "library"],
  visual_plan: ["Choosing what to show", "Chose what to show", "library"],
  frame_shot: ["Framing a shot", "Framed a shot", "preview"],
  measure_look: ["Checking how it looks", "Checked how it looks", "preview"],
  ask_for_footage: ["Asking for a clip", "Asked for a clip", "library"],
  ask_to_keep: ["Asking you something small", "Asked you something small", "timeline"],
  set_keyframes: ["Animating a clip", "Animated a clip", "timeline"],
  edit_freeze_frame: ["Holding a frame", "Held a frame", "timeline"],
  edit_duplicate_clip: ["Copying a clip", "Copied a clip", "timeline"],
  apply_effect: ["Adding an effect", "Added an effect", "preview"],
  add_texts: ["Adding text", "Added text", "timeline"],
  update_text: ["Changing text", "Changed text", "timeline"],
  manage_tracks: ["Working on the tracks", "Worked on the tracks", "timeline"],
  manage_masks: ["Working on a mask", "Worked on a mask", "preview"],
  edit_canvas: ["Changing the canvas size", "Changed the canvas size", "preview"],
  edit_opening: ["Writing the opening", "Wrote the opening", "timeline"],
  build_cut_from_plan: ["Making the cut from the plan", "Made the cut from the plan", "timeline"],
  build_cut_for_line: ["Re-cutting a line", "Re-cut a line", "timeline"],
  apply_layout: ["Laying out a line", "Laid out a line", "preview"],
  undo: ["Undoing a change", "Undid a change", "timeline"],
  redo: ["Redoing a change", "Redid a change", "timeline"],
  play_range: ["Playing a part", "Played a part", "preview"],
  export_project: ["Opening the export", "Opened the export", "preview"],
  make_templates: ["Looking at what it can make", "Looked at what it can make", "preview"],
  make_clip: ["Making a clip", "Made a clip", "timeline"],
  edit_made_clip: ["Changing a made clip", "Changed a made clip", "timeline"],
  look_at_frame: ["Looking at its work", "Looked at its work", "preview"],
  list_overlay_examples: ["Looking at motion styles", "Looked at motion styles", "preview"],
  place_overlay_template: ["Adding motion", "Added motion", "timeline"],
  create_code_overlay: ["Making a motion graphic", "Made a motion graphic", "timeline"],
  edit_code_overlay: ["Changing a motion graphic", "Changed a motion graphic", "timeline"],
  remove_code_overlay: ["Removing motion", "Removed motion", "timeline"],
  list_code_overlays: ["Checking the motion", "Checked the motion", "timeline"],
  read_overlay_error: ["Checking the motion", "Checked the motion", "timeline"],
  read_overlay_code: ["Checking the motion", "Checked the motion", "timeline"],
  render_overlay_frames: ["Checking the motion", "Checked the motion", "preview"],
  read_export_frames: ["Checking the exported video", "Checked the exported video", "preview"],
  list_versions: ["Looking at the versions", "Looked at the versions", "versions"],
  create_version: ["Making a new version", "Made a new version", "versions"],
  create_variations: ["Making variations", "Made variations", "versions"],
  create_trial_set: ["Making a trial set", "Made a trial set", "versions"],
  export_trial_set: ["Exporting the trial set", "Exported the trial set", "versions"],
  record_trial_results: ["Saving results", "Saved results", "versions"],
  read_trial_results: ["Reading results", "Read results", "versions"],
  save_trial_winners: ["Saving winners to your style", "Saved winners to your style", "library"],
  suggest_next_test: ["Choosing the next test", "Chose the next test", "versions"],
  memory_read: ["Reading what you told Cobble", "Read what you told Cobble", "library"],
  remember: ["Saving what you said", "Saved what you said", "library"],
  forget: ["Forgetting a line", "Forgot a line", "library"],
  saved_creators: ["Looking at your saved creators", "Looked at your saved creators", "library"],
  buddy_research: ["Checking your saved creators", "Checked your saved creators", "library"],
  ideas: ["Looking at ideas for you", "Looked at ideas for you", "library"],
  import_timeline: ["Importing a timeline", "Imported a timeline", "timeline"],
  export_timeline: ["Exporting the timeline", "Exported the timeline", "versions"],
  list_inspiration: ["Looking at your inspiration", "Looked at your inspiration", "library"],
  read_inspiration: ["Reading a reference", "Read a reference", "library"],
  edit_inspiration: ["Fixing a reference card", "Fixed a reference card", "library"],
  add_inspiration_link: ["Keeping a link", "Kept a link", "library"],
  apply_inspiration: ["Opening like a reference", "Set up an opening like a reference", "versions"],
  switch_version: ["Switching version", "Switched version", "versions"],
  diff_versions: ["Comparing versions", "Compared versions", "versions"],
  export_versions: ["Exporting", "Exported", "versions"],
  read_style: ["Reading your style", "Read your style", "library"],
  read_profile: ["Reading about you", "Read about you", "library"],
  apply_style: ["Applying your style", "Applied your style", "timeline"],
  update_style: ["Updating your style", "Updated your style", "library"],
  mark_first_cut: ["Remembering the first cut", "Remembered the first cut", "timeline"],
  what_can_you_do: ["Getting started", "Got started", "library"],
  propose_plan: ["Writing the plan", "Wrote the plan", "timeline"],
  apply_color: ["Grading the colour", "Graded the colour", "preview"],
  copy_clip_settings: ["Copying settings between clips", "Copied settings between clips", "timeline"],
  inspect_color: ["Measuring the colour", "Measured the colour", "preview"],
  inspect_media: ["Looking through a file", "Looked through a file", "library"],
  detect_beats: ["Listening for the beat", "Listened for the beat", "library"],
  denoise_audio: ["Cleaning up the sound", "Cleaned up the sound", "timeline"],
  match_loudness: ["Matching the loudness", "Matched the loudness", "timeline"],
  detect_scenes: ["Looking for the cuts in a file", "Looked for the cuts in a file", "library"],
  apply_audio_effect: ["Shaping the sound", "Shaped the sound", "timeline"],
  plan_read: ["Reading the script", "Read the script", "library"],
  plan_set: ["Writing the script", "Wrote the script", "library"],
  plan_edit_line: ["Changing a line", "Changed a line", "library"],
  plan_insert_line: ["Adding a line", "Added a line", "library"],
  plan_remove_line: ["Removing a line", "Removed a line", "library"],
  plan_reorder: ["Reordering the lines", "Reordered the lines", "library"],
  plan_set_layout: ["Setting a shot", "Set a shot", "library"],
  ask_tiny_question: ["Asking you", "Asked you", "library"],
  script_offer_choices: ["Offering a choice", "Offered a choice", "library"],
  standing_asks: ["Noting what you asked for", "Noted what you asked for", "library"],
  script_suggest_line: ["Suggesting a line", "Suggested a line", "library"],
  script_check: ["Checking the script", "Checked the script", "library"],
  read_past_videos: ["Looking at your past videos", "Looked at your past videos", "library"],
  offer_angles: ["Finding angles", "Found angles", "library"],
  offer_formats: ["Picking formats", "Picked formats", "library"],
  study_reel: ["Studying a reel", "Studied a reel", "library"],
  read_reference: ["Looking at what you added", "Looked at what you added", "library"],
  set_brief: ["Updating the brief", "Updated the brief", "library"],
  plan_read_matches: ["Reading which clip says each line", "Read which clip says each line", "library"],
  plan_describe_clips: ["Describing the clips", "Described the clips", "library"],
  plan_choose_clip: ["Choosing a clip for a line", "Chose a clip for a line", "library"],
  review_cut: ["Checking the cut", "Checked the cut", "timeline"],
  watch_cut: ["Looking at what a viewer sees", "Looked at what a viewer sees", "preview"],
  measure_sound: ["Measuring the sound", "Measured the sound", "timeline"],
  fix_finding: ["Fixing one thing", "Fixed one thing", "timeline"],
  plan_check: ["Checking the cut against the plan", "Checked the cut against the plan", "timeline"],
  canvas_templates: ["Looking at the views you can make", "Looked at the views you can make", "library"],
  canvas_create: ["Making a view", "Made a view", "library"],
  canvas_update: ["Changing a view", "Changed a view", "library"],
  canvas_read: ["Reading a view", "Read a view", "library"],
  canvas_look: ["Looking at the view", "Looked at the view", "library"],
  timeline_preview: ["Playing the plan as a video", "Played the plan as a video", "library"],
  radio_edit: ["Reading the script out", "Read the script out", "library"],
  compare_pacing: ["Comparing with the reel", "Compared with the reel", "library"],
  timeline_look: ["Looking at the video preview", "Looked at the video preview", "library"],
};

export function wordsFor(tool: string): { doing: string; did: string; area: WorkArea } {
  const [doing, did, area] = WORDS[tool] ?? ["Working", "Worked", "timeline"];
  return { doing, did, area };
}

/** The thing on the timeline the call names. */
export function itemNamed(args: unknown): string | undefined {
  if (typeof args !== "object" || !args) return undefined;
  const { clipId, clipIds, id } = args as Record<string, unknown>;
  return [clipId, Array.isArray(clipIds) ? clipIds[0] : undefined, id].find((value): value is string => typeof value === "string" && value !== "");
}
