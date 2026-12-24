/**
 * Canvases (prompt 22, part B): a view of one video's plan, drawn by a self-contained HTML page in a sandboxed iframe.
 * The plan stays the single source of truth: a canvas only shows the data it is sent and asks for changes through
 * four calls, each checked here and run as an ordinary, undoable plan action.
 *
 * Inside the canvas (canvas-runtime.ts defines `window.cobble`):
 *
 *   cobble.onData(fn)              fn(data) now (if data has come) and after every plan change. data: CanvasData.
 *   cobble.data                    the latest CanvasData, or null before the first.
 *   cobble.updateLine(id, patch)   patch { text?, shotNote?, role? }            → Promise<CanvasReply>
 *   cobble.setShot(lineId, shot)   shot  { layout?, shotNote?, done? }          → Promise<CanvasReply>
 *   cobble.reorder(ids)            every line id once, in the new order          → Promise<CanvasReply>
 *   cobble.ask(text)               puts text in the chat box for the person to send → Promise<CanvasReply>
 *
 * Images (reel frames, clip thumbnails) arrive as blob: URLs made inside the canvas. The canvas cannot fetch, open a
 * socket, read storage or the editor, or navigate: see canvas-frame.ts for the sandbox and the CSP.
 */
import type { LayoutId, PlanRole } from "@openreel/core";

export type TemplateId = "shot-list" | "storyboard" | "film-view" | "timeline" | "phone-preview" | "compare" | "review" | "knows";
export const TEMPLATE_IDS: readonly TemplateId[] = ["shot-list", "storyboard", "film-view", "timeline", "phone-preview", "compare", "review", "knows"];

/** A canvas as saved on the project. A template canvas keeps no HTML: it always draws with the current template. */
export interface PlanCanvas {
  readonly id: string;
  readonly title: string;
  /** A built-in template, or a saved "my template" id (mine:…). */
  readonly template?: string;
  /** A custom canvas's own page (Claude's, or one started from a template's source). */
  readonly html?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** A canvas kept for future videos ("Save as my template"). Lives on this device, not in the project. */
export interface MyTemplate {
  readonly id: string;
  readonly title: string;
  readonly html: string;
  readonly savedAt: number;
}

export interface CanvasLine {
  readonly id: string;
  /** Hook, 1, 2, … End. */
  readonly label: string;
  readonly role: PlanRole;
  readonly text: string;
  readonly layout: LayoutId;
  /** "Face, close-up". */
  readonly layoutName: string;
  readonly shotNote: string;
  /** Spoken length, from estimateLength at the person's speaking rate. */
  readonly seconds: number;
  /** Where the line starts in the video, in seconds (the lines before it, added up). */
  readonly start: number;
  /** A-roll (the speaker on screen) or B-roll (screen recording or B-roll over the voice). */
  readonly roll: "a" | "b";
  /** Ticked on the shot list or in Film view. */
  readonly done: boolean;
  /** The person wrote or changed this line. */
  readonly yours: boolean;
  /** A thumbnail of the clip matched to the line, once there is one. */
  readonly thumb?: string;
}

export interface CanvasReel {
  readonly id: string;
  /** "@creator · Their hook". */
  readonly name: string;
  readonly url?: string;
  /** Claude's saved breakdown (hook, format, pace…), if the reel was studied. */
  readonly breakdown?: string;
  readonly seconds?: number;
  /** What is said, in timed pieces, when the reel has a transcript. */
  readonly shots: readonly { readonly start: number; readonly end: number; readonly text: string }[];
  /** Frames of the reel (inspiration, never the person's footage). */
  readonly frames: readonly string[];
}

export interface CanvasReview {
  /** The brief's angle, and what the first-time viewer got. */
  readonly meant?: string;
  readonly about?: string;
  readonly lenses: readonly {
    readonly id: string;
    readonly name: string;
    readonly ran: boolean;
    readonly findings: readonly { readonly at: number; readonly atText: string; readonly text: string; readonly detail?: string; readonly state: "open" | "fixed" | "ignored" }[];
  }[];
}

export interface CanvasData {
  readonly canvas: { readonly id: string; readonly title: string };
  readonly video: { readonly name: string };
  readonly brief: { readonly story?: string; readonly angle?: string; readonly format?: string; readonly hook?: string };
  readonly lines: readonly CanvasLine[];
  readonly totalSeconds: number;
  /** Words a second used for the lengths. */
  readonly wordsPerSecond: number;
  readonly layouts: readonly { readonly id: LayoutId; readonly name: string }[];
  /** The person's style, in words (captions, pace), when they have one. */
  readonly style?: { readonly name: string; readonly captions?: string; readonly notes?: string };
  readonly reels: readonly CanvasReel[];
  /** The person's last video, for Compare. */
  readonly lastVideo?: { readonly name: string; readonly lines: readonly { readonly label: string; readonly text: string; readonly seconds: number; readonly start: number }[] };
  /** This cut's numbers and the last finished video's, as Check the cut measures them (prompt 27), when both are here. */
  readonly beside?: { readonly name: string; readonly rows: readonly (readonly [string, string, string])[] };
  /** The last Check the cut (prompt 25), when there was one. */
  readonly review?: CanvasReview;
  /** What Cobble knows about the person (prompt 26): only for that built-in view, never for a page an agent wrote. */
  readonly memory?: readonly { readonly kind: string; readonly text: string; readonly when: string; readonly from?: string }[];
  /** The person's Instagram username, when they gave it. */
  readonly username?: string;
  readonly theme: "light" | "dark";
}

export type CanvasCall = "updateLine" | "setShot" | "reorder" | "ask" | "playBeside";
export const CANVAS_CALLS: readonly CanvasCall[] = ["updateLine", "setShot", "reorder", "ask", "playBeside"];

export interface CanvasReply {
  readonly ok: boolean;
  /** Plain words when not ok. */
  readonly error?: string;
}

/** What the runtime posts to the editor. Everything else is ignored. */
export type FromCanvas =
  | { readonly cobble: 1; readonly type: "ready" }
  | { readonly cobble: 1; readonly type: CanvasCall; readonly reqId: string; readonly payload: unknown }
  | { readonly cobble: 1; readonly type: "png"; readonly reqId: string; readonly payload: { readonly png?: string; readonly error?: string } }
  | { readonly cobble: 1; readonly type: "error"; readonly payload: { readonly message: string } };
