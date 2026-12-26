/** Messages between the companion and the open editor tab. The companion does not persist them. */

export const BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_PORT = 47321;
/**
 * Where a bridge started by hand looks for room, and where the hosted editor looks for its bridge (prompt 29): yesterday's
 * window still open must not stop today's. 47322 belongs to the phone link.
 */
export const BRIDGE_PORTS = [DEFAULT_BRIDGE_PORT, 47330, 47331, 47332, 47333] as const;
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
  /** With "paired": the bridge's build stamp (stamp.ts). The editor compares it with its own; none means an older bridge. */
  version?: string;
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

/**
 * How much the agent may do. The companion enforces it on every tool call,
 * for agents started from the editor's panel and from a terminal alike.
 *   ask:   read only. Anything that would change the edit is refused.
 *   plan:  read, then propose_plan. Edits are refused until the person applies the plan.
 *   agent: edits directly. The default, so a terminal agent works as it always did.
 */
export const AGENT_MODES = ["ask", "plan", "agent"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

/** Why an edit was not done in each mode. The first sentence is what the panel shows. */
export const MODE_REFUSALS: Record<Exclude<AgentMode, "agent">, string> = {
  ask: "Ask mode: this would change the edit, so it was not done. Switch to Agent or Plan.",
  plan: "Plan mode: this would change the edit, so it was not done. Write the steps with propose_plan instead; the person applies the plan.",
};

/** The models a panel run may ask Claude Code for. Anything else is ignored, never passed on. */
export const AGENT_MODELS = [
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
  { id: "claude-fable-5-2", label: "Fable 5.2" },
] as const;
export type AgentModelId = (typeof AGENT_MODELS)[number]["id"];

export function isAgentModel(x: unknown): x is AgentModelId {
  return typeof x === "string" && AGENT_MODELS.some((model) => model.id === x);
}

/** The editor's mode. Sent by the paired editor when it pairs and whenever the person switches. */
export interface ModeMessage {
  type: "mode";
  mode: AgentMode;
}

/** Start one request with the person's own agent. Only the paired editor tab can send this. */
export interface RunStart {
  type: "run-start";
  /** Made by the editor. Also the undo step's id: every call of the run is one undo step. */
  runId: string;
  prompt: string;
  mode: AgentMode;
  /** The agent's session to continue, from an earlier run's "session" event. */
  resume?: string;
  /** Which model Claude Code runs with, from AGENT_MODELS. Ignored for Codex, and when not in the list. */
  model?: AgentModelId;
  /** Carry out a plan the agent proposed. Edits are allowed for this run whatever the mode. */
  apply?: { steps: string[]; versionId?: string };
  /**
   * Continue `resume` in a new session of its own (Claude Code's --fork-session), so the session it came from stays as
   * it was. The editor forks every turn: each message's session is then the conversation up to it, and a retry or an
   * edit can go back to the one before without the agent remembering the turns that left the chat.
   */
  fork?: boolean;
}

/** What a blind run is for. The bridge holds the instructions of each; the editor sends only what the run may see. */
export type BlindTask = "first-watch" | "same-idea" | "shots" | "visuals" | "easy-shots";

/**
 * Prompt 25: a run that knows nothing about the project. It gets this message's text and pictures and nothing else: a
 * session of its own that is not kept, no tools at all (so it cannot read the plan), no playbook, no chat, no settings
 * or memory files, in an empty folder. It runs beside a chat request, not instead of it. Its answer is the end event's
 * text. A message type of its own, so a bridge from before this ignores it rather than running it with the tools.
 */
export interface BlindStart {
  type: "blind-start";
  runId: string;
  task: BlindTask;
  text: string;
  images?: Array<{ mimeType: string; data: string }>;
  model?: AgentModelId;
}

/**
 * Prompt 26: a run of its own that turns what the buddy found into ideas for Home. Only the buddy's few tools and, for
 * Claude Code, web search. It is never in the way: a chat or edit request stops it. A message type of its own, so a
 * bridge from before this ignores it.
 */
export interface BuddyStart {
  type: "buddy-start";
  runId: string;
  prompt: string;
  model?: AgentModelId;
  /** Allow one or two web searches. */
  web?: boolean;
  /** The person is there, in the back and forth on Home: one idea or one short answer, quickly (prompt 28). */
  talk?: boolean;
}

/** Ask the bridge to restart itself (an editor newer than the bridge). The launcher starts it again. */
export interface BridgeRestart {
  type: "bridge-restart";
}

/** What the bridge exits with when it was asked to restart: the launcher (pnpm cobble, the app) starts it again. */
export const RESTART_EXIT_CODE = 75;

export interface RunStop {
  type: "run-stop";
  runId: string;
}

/** Ask again which agent is installed and signed in. */
export interface CliCheck {
  type: "cli-check";
}

export type AgentCliKind = "claude" | "codex";

/** Which agent the companion can start. The panel turns this into plain words and fix steps. */
export interface AgentCliStatus {
  type: "agent-cli";
  /** ready: installed and signed in. missing: neither is installed. signed-out: installed, not signed in. */
  state: "ready" | "missing" | "signed-out" | "checking";
  kind?: AgentCliKind;
  /** Claude Code or Codex. */
  name?: string;
  version?: string;
}

/** What a run is doing, already worked out from the agent's own stream. */
export type RunEvent =
  | { kind: "started"; agent: string }
  | { kind: "session"; sessionId: string }
  | { kind: "step"; id: string; tool: string; state: "running" }
  | { kind: "step-end"; id: string; ok: boolean; refused?: AgentMode; text?: string }
  | { kind: "say"; text: string }
  /** Pages a buddy run's web search found: an idea may name only one of these as a web source. */
  | { kind: "web"; urls: string[] }
  /** The reply as it is being written: words to add to the text block being written, or a new block (`fresh`). */
  | { kind: "say-delta"; text: string; fresh?: boolean }
  /**
   * How full the agent's context is, as the agent itself reported it. `used` is the latest request's input tokens
   * plus cache-read and cache-creation tokens (Claude Code's own definition of context in use). `window` is the
   * model's context window as the CLI reported it, or null when the CLI does not say.
   */
  | { kind: "usage"; used: number; window: number | null; model?: string }
  | { kind: "end"; ok: boolean; stopped?: boolean; exitCode: number | null; text: string; signedOut?: boolean };

export interface RunEventMessage {
  type: "run";
  runId: string;
  event: RunEvent;
}

/** A plan the agent proposed with propose_plan. runId is empty for a terminal agent. */
export interface PlanMessage {
  type: "plan";
  runId: string;
  agent: string;
  summary: string;
  steps: string[];
}

export type EditorControl = ModeMessage | RunStart | BlindStart | BuddyStart | RunStop | CliCheck | BridgeRestart;
export type EditorMessage = EditorHello | ToolReply | EditorControl;
export type CompanionMessage = CompanionHello | ToolCall | TurnEnd | CompanionStatus | AgentCliStatus | RunEventMessage | PlanMessage;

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
  "Edit, each call is one undo step shared with the person's own undo: edit_keep and edit_cut (by word times from read_transcript, or by {start, end} seconds), edit_trim (source in and out), edit_split, edit_reorder, edit_delete, edit_add_clip (media already in the library), edit_add_overlay (a text line or a shape), edit_captions (a named style, a size and/or a maximum words per caption), edit_pace (the whole cut faster or slower), edit_canvas (the frame size: a ratio or a width and height; it follows the first clip by itself), edit_text, edit_volume (0 is silent, 1 is full), edit_speed (1 is normal).",
  "",
  "Picture, text and tracks (same rules: each call is one undo step and ends Done or Not done): edit_transform (crop, fit, zoom and centre, size and place, rotation, opacity), set_keyframes (zoom, centre, position, scale, rotation, opacity or volume over a clip), edit_freeze_frame, edit_duplicate_clip, apply_effect (blur, drop shadow and the editor's other effects), add_texts and update_text (text on exact frames, with a font and its fallbacks), manage_tracks (add, remove, rename, reorder, mute, lock, hide) and manage_masks. edit_captions also takes a font, bold, colour, shadow, a height (y) and hideUnderText.",
  "",
  "Versions: create_variations makes several variations in one call without changing what is on screen; list_versions, create_version, switch_version, diff_versions and export_versions do the rest. Most tools take a versionId, so several helpers can each work on their own version at the same time.",
  "",
  "Modes: the person picks Ask, Plan or Agent in the editor. In Ask every edit is refused, so only read and answer. In Plan, read, then call propose_plan with numbered steps in plain words and stop; the person applies it. In Agent, edit as usual.",
  "Style: read_style (the person's saved style, in plain words), apply_style (its words per caption, caption look and longest pause on the cut), update_style (set values, or refine the style from the person's own edits since the first cut), mark_first_cut.",
  "",
  "Cut from the video plan: build_cut_from_plan (the whole cut from the plan, in its order, built by code: words trimmed, pauses cut, layouts, captions; one undo step), build_cut_for_line (one line again, to answer a build question or undo one change), apply_layout (face close-up, face, face on top with the screen below, screen only, B-roll over the voice, on a plan line or a clip; two clips side by side or top and bottom, each moved and zoomed inside its half). When a plan exists, cut with these and never reorder the lines. plan_check (read-only) compares the cut with the plan after any edit and gives one summary line to report.",
  "",
  "Check the cut before it is exported: review_cut (four lenses, or one: the plan, a studied reel, a first-time viewer who knows nothing about the plan and judges it by Cobble's taste, and the sound; findings with times and measured numbers), fix_finding (one fix by its id, one undo step, the number before and after), measure_sound (loudness, peaks, crackles, clip jumps, voice over music, silences, noise), watch_cut (the frames, words and captions the first-time viewer gets). It is advice: it changes nothing by itself and never stops an export.",
  "",
  "What is seen: shot_log (what every clip shows, moment by moment, and where it is dark, shaky or cut off), visual_plan (which clip is seen on which words of each plan line, checked in code), frame_shot (a shot framed on its face or subject, and a slow push in or out on the footage), measure_look (words, pace, B-roll and faces measured against Cobble's taste: use it before you say a cut is ready), ask_for_footage (one tiny question with Add it and Skip), ask_to_keep (Just this video, or Always, after somebody corrected how a video looks).",
  "",
  "Colour and sound: apply_color (temperature, tint, exposure, contrast, highlights, shadows, whites, blacks, saturation, hue ranges, shadow and highlight tints; no LUTs), copy_clip_settings (colour, transform, effects, volume, speed from one clip onto others), inspect_color (luma, black and white levels, RGB, saturation, skin tone and clipping of a frame or a region of it), inspect_media (frames from a library file that is not on the timeline), detect_beats and detect_scenes (beats and cuts in a library file, in the file's seconds), denoise_audio, match_loudness (clips to a LUFS target) and apply_audio_effect (eq, compressor, pan, gate, limiter). read_frames also takes a region to look closely at part of the picture.",
  "",
  "Script and plan (the person's script, line by line, with a shot for each line; each edit is one undo step, ends Done or Not done, and is checked against the plan): plan_read (lines, ids, who wrote each, clip matches, open decisions), plan_set (the whole script), plan_edit_line, plan_insert_line, plan_remove_line, plan_reorder, plan_set_layout (face-close, face-full, face-top-screen-bottom, screen-only, broll-over-voice, custom). A line the person wrote (editedByPerson) is never replaced or removed without asking them first; pass confirmOverwrite only after they said yes. ask_tiny_question asks one fact about the person the script needs (a few words, 2 or 3 short answers; one at a time; never invent the fact, write a gap such as [how many?] in the line and list it in gaps), script_offer_choices offers a craft choice with 2 to 4 buttons (their tap is their next message), standing_asks keeps what they asked for that has to wait for a later stage and lists it. Before any script line: offer_angles shows 2 or 3 truly different angle cards built from their story, offer_formats shows 2 or 3 format cards for the chosen angle (each with a hook in their words, a length and an honest source: one of their past videos, their inspiration, or a common format), set_brief records story, angle, format and hook above the script (claudesPick for what you chose after they said just write it). Write no script lines until they picked an angle and a format and hook, unless they say just write it. script_suggest_line shows one inline rewrite under a line (Tab accepts, Esc skips), script_check runs the person's script rules, read_past_videos lists their earlier videos with hook, length, plan and trial results. Scripting also uses read_profile (what they make, how often they post), read_style, read_trial_results and list_inspiration; study_reel reads a reel the person picked from Instagram (frames, transcript, real numbers) and saves your breakdown on its card. You never open Instagram yourself. In Ask mode the plan edits are refused; in Plan mode they wait for Apply.",
  "Views of the plan (canvases, tabs beside the script): canvas_templates (the seven built-in views and the person's saved ones, and a template's HTML to start from), canvas_create (from a template or your own self-contained HTML page), canvas_update, canvas_read, canvas_look (a PNG the view draws of itself; look before you say it is done). A view shows the plan and changes it only through cobble.updateLine, setShot, reorder and ask (cobble.playBeside opens this cut beside their last video). No network, ever.",
  "See it as a video (before filming): timeline_preview (the plan as an animatic, card lengths spoken or estimated), radio_edit (the script read out by a voice, or recorded by the person, which sets real lengths; never the final sound unless they choose Use this as voice-over), compare_pacing (a studied reel's timeline beside the plan, its numbers, and Match its pacing proposals the person accepts one by one; structure, never the creator's words), timeline_look (a picture of it).",
  "Video plan: plan_read_matches (which clip says each plan line, the picture each layout needs, and the unused clips), plan_describe_clips (a one-line description of each Screen and B-roll clip, from frames you looked at), plan_choose_clip (put a clip on a line for the person).",
  "",
  "What Cobble knows and its ideas: memory_read (what the person said about themselves, their preferences, past videos and saved creators; the only facts there are about them), remember (one thing they just said, in their exact words; sensitive things only when they say remember that), forget, saved_creators, buddy_research (one polite check of the creators they saved, logged out, within a daily limit), ideas (at most 3, each with its sources; ask a tiny question instead of making a fact up).",
  "",
  "Make what was not filmed (made clips): make_templates (ten templates and their settings, the video's own look, the figures Cobble measured), make_clip (a title, a name, a big number, a chart, a list, a quote, a box round part of the picture, a countdown, an end card, or your own code; it is a clip on the timeline with an Edit panel; use it for a title too, not add_texts), edit_made_clip (colour, words, numbers, speed, place), look_at_frame (the cut as exported, with what was measured on it). Look at your made clip before saying it's done. Text must be readable on a phone: large, 4 words at most on top of its number, still for 1.5 s or longer. Never cover the speaker's face unless asked. Numbers only from the person or from Cobble's own measurements. Prefer a template; write your own only when none fits.",
  "",
  "Control: undo, redo, play_range, export_project (with no settings it opens the export dialog and does not save a file; with width, height, fps, bitrates, loudnessLufs, peakDb or dryRun it exports an MP4 as a download, or with dryRun lists the settings it would use), what_can_you_do.",
  "",
  "Not available from these tools, so do not invent a way: recording a take, LUTs and curves, audio buses, syncing clips by their sound, split screens of more than two clips, multicam, or export codecs other than H.264 MP4. Ask the person to do those in the editor.",
].join("\n");
