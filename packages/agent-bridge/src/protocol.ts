/** Messages between the companion and the open editor tab. The companion does not persist them. */

export const BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_PORT = 47321;
export const MCP_PATH = "/mcp";
export const EDITOR_SOCKET_PATH = "/editor";

export interface BridgeImage {
  /** image/jpeg or image/png */
  mimeType: string;
  /** Raw base64, no data: prefix. */
  data: string;
}

export interface BridgeResult {
  text: string;
  isError?: boolean;
  images?: BridgeImage[];
}

export interface EditorHello {
  type: "hello";
  token: string;
}

export interface CompanionHello {
  type: "paired" | "refused";
  reason?: string;
}

export interface ToolCall {
  type: "call";
  id: string;
  tool: string;
  args: unknown;
  /** Tools that share a turn are one undo step. A new turn starts after a gap. */
  turn?: string;
}

/** Who is connected to the companion, and where the playbook is installed. Sent to the editor when it changes. */
export interface CompanionStatus {
  type: "status";
  agents: string[];
  skills: string[];
}

/** Header that names one agent process, so its calls form its own request. */
export const CLIENT_HEADER = "x-cobble-client";
/** Header with the agent's display name, such as Claude Code. */
export const AGENT_HEADER = "x-cobble-agent";
export const AGENT_PATH = "/agent";

export interface TurnEnd {
  type: "turn-end";
}

export interface ToolReply {
  type: "result";
  id: string;
  text: string;
  isError?: boolean;
  images?: BridgeImage[];
}

export type EditorMessage = EditorHello | ToolReply;
export type CompanionMessage = CompanionHello | ToolCall | TurnEnd | CompanionStatus;

export const CAPTION_STYLE_NAMES = [
  "default",
  "classic",
  "modern",
  "cinematic",
  "bold",
  "minimal",
  "topCenter",
  "centered",
  "pop-words",
] as const;

export type CaptionStyleName = (typeof CAPTION_STYLE_NAMES)[number];

/**
 * What the model can do, and what it cannot. Returned by `what_can_you_do`.
 * This text is static. It is not a copy of the project.
 */
export const WHAT_YOU_CAN_DO = [
  "You are connected to the open Cobble Desktop editor. The project stays in that browser tab. You never receive media bytes to keep, and nothing here is a model login.",
  "",
  "Read first, then edit. Every edit result starts with Done, Not done, or Can't tell. Done is only said after the new project state was checked. If it says Not done, the difference is named. Do not tell the person an edit worked unless the result says Done.",
  "",
  "Read: read_project (name, frame size, duration), read_timeline (tracks, clips, overlays, markers), read_media (library metadata, no file bytes), read_transcript (words with start and end, in seconds), read_takes (speech attempts with words, times, signals, and the chosen take; a hand-made choice is locked), read_frames (one time, or several times for a strip — the pictures are the preview at those timeline seconds).",
  "",
  "Edit, each call is one undo step shared with the person's own undo: edit_keep and edit_cut (by word times from read_transcript, or by {start, end} seconds), edit_trim (source in and out), edit_split, edit_reorder, edit_delete, edit_add_clip (media already in the library), edit_add_overlay (a text line or a shape), edit_captions (a named style, a size and/or a maximum words per caption), edit_pace (the whole cut faster or slower), edit_text, edit_volume (0 is silent, 1 is full), edit_speed (1 is normal).",
  "",
  "Versions: create_variations makes several variations in one call without changing what is on screen; list_versions, create_version, switch_version, diff_versions and export_versions do the rest. Most tools take a versionId, so several helpers can each work on their own version at the same time.",
  "",
  "Style: read_style (the person's saved style, in plain words), apply_style (its words per caption, caption look and longest pause on the cut), update_style (set values, or refine the style from the person's own edits since the first cut), mark_first_cut.",
  "",
  "Control: undo, redo, play_range, export_project (opens the export dialog; it does not save a file by itself), what_can_you_do.",
  "",
  "Not available from these tools, so do not invent a way: importing a file from disk, recording a take, color grading, effects, transitions, keyframes, masks, mixing, markers, multicam, motion graphics, bins, or changing export codecs. Ask the person to do those in the editor.",
].join("\n");
