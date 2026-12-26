import type { PlanGap } from "./plan-gaps";
import type { PlanBrief } from "./plan-brief";
/**
 * The video plan: what the person means to say, line by line, with a shot for each line.
 *
 * Named `VideoPlan` so it never collides with the agent panel's Plan mode (`propose_plan`,
 * `edit-plans.ts`), which is a list of steps an agent proposes, not a video.
 *
 * Stored on the project (`Project.videoPlan`) and edited only through the `plan/*` actions,
 * so a plan edit is undoable on the same history as a timeline edit.
 */

export type LayoutId =
  | "face-close" // speaker, close-up crop
  | "face-full" // speaker, full frame
  | "face-top-screen-bottom" // speaker top half, screen recording or B-roll bottom half
  | "screen-only" // screen recording full frame, the speaker's voice under it
  | "broll-over-voice" // B-roll full frame, the speaker's voice under it
  | "custom"; // free text in shotNote, not built automatically

export const LAYOUT_IDS: readonly LayoutId[] = [
  "face-close",
  "face-full",
  "face-top-screen-bottom",
  "screen-only",
  "broll-over-voice",
  "custom",
];

/** Layouts that need a second picture (a screen recording or B-roll) besides the speaker. */
export const PICTURE_LAYOUTS: ReadonlySet<LayoutId> = new Set<LayoutId>([
  "face-top-screen-bottom",
  "screen-only",
  "broll-over-voice",
]);

export type PlanSource = "pasted" | "written" | "drafted-from-clips" | "agent";
export type PlanRole = "hook" | "line" | "end";

export interface PlanLine {
  readonly id: string;
  readonly role: PlanRole;
  /** What is said, in the person's words; may be empty for a silent shot. */
  readonly text: string;
  readonly layout: LayoutId;
  /** "laptop, typing", "Stripe dashboard": anything the person wrote about the shot. */
  readonly shotNote?: string;
  /** True once the person types in this line; an agent must ask before changing it. */
  readonly editedByPerson: boolean;
  /** The layout was not given and is a default (shown as "suggested"). */
  readonly layoutSuggested?: boolean;
  /**
   * Facts the agent did not know, left as bracketed tokens in `text` ("I lost [how many?] users"), with the tiny
   * question to ask for each (plan-gaps.ts). Bracketed words are never spoken, matched or built into the cut.
   */
  readonly gaps?: readonly PlanGap[];
}

export interface VideoPlan {
  readonly id: string;
  readonly version: 1;
  readonly source: PlanSource;
  /** Array order is the video's order. */
  readonly lines: readonly PlanLine[];
  readonly updatedAt: number;
  /** Story, angle, format and hook, and the stage the script is at (prompt 18, plan-brief.ts). Not spoken. */
  readonly brief?: PlanBrief;
}

export interface ClipSpan {
  readonly mediaId: string;
  /** Seconds in the source media. */
  readonly sourceIn: number;
  readonly sourceOut: number;
  readonly score?: number;
}

export type MatchStatus = "matched" | "choose" | "missing";
export type PictureStatus = "matched" | "needs-pick" | "not-needed" | "suggested";

export interface LineMatch {
  readonly lineId: string;
  readonly status: MatchStatus;
  /** The talking span chosen. */
  readonly speech?: ClipSpan;
  /** All spans that fit, best first (status "choose" shows the top two). */
  readonly candidates: readonly ClipSpan[];
  /** The screen or B-roll span the layout needs, if any. */
  readonly picture?: ClipSpan;
  readonly pictureStatus?: PictureStatus;
  /** 0..1; see plan-match-constants.ts for what it means. */
  readonly confidence: number;
  readonly chosenBy: "cobble" | "person";
  /** Who chose the picture; a person's choice is never moved by a re-match. */
  readonly pictureChosenBy?: "cobble" | "person";
}

export interface PlanDecisionOption {
  readonly id: string;
  readonly label: string;
  readonly recommended?: boolean;
}

/** A question the cut builder could not settle alone (Part 6). Answered or not, the build goes on. */
export interface PlanDecision {
  readonly id: string;
  readonly lineId: string;
  readonly kind: string;
  /** At most 14 words. */
  readonly question: string;
  readonly options: readonly PlanDecisionOption[];
  /** What the thumbnails show. */
  readonly about?: readonly ClipSpan[];
  /** The option id in effect: the person's answer, or the recommended one used by default. */
  readonly answer?: string;
  readonly answeredBy?: "person" | "default";
  /** The numbers and names in the question, so a screen can say it in the person's language (Part 6). */
  readonly params?: Readonly<Record<string, string | number>>;
}

/** Something Cobble changed that the person did not ask for (Part 6). */
export interface AutoChange {
  readonly id: string;
  readonly lineId?: string;
  readonly kind: string;
  /** One line of plain words. */
  readonly text: string;
  readonly status: "open" | "fine" | "undone";
  /** Whatever the builder needs to undo this one change (opaque to the store). */
  readonly undo?: Readonly<Record<string, unknown>>;
  /** The numbers and names in `text`, so a screen can say it in the person's language (Part 6). */
  readonly params?: Readonly<Record<string, string | number>>;
}

export type ClipKind = "talking" | "broll" | "screen";

export interface MediaKindTag {
  readonly kind: ClipKind;
  readonly chosenBy: "cobble" | "person";
  /** The rule that decided it, in words ("speech covers 64%", "file name says screen recording"). */
  readonly reason?: string;
}

/** Everything about the video plan that lives on the project. */
export interface ProjectVideoPlan {
  /** Bumped when this shape changes; see migrateVideoPlanState. */
  readonly schemaVersion: 1;
  readonly plan: VideoPlan;
  readonly matches: readonly LineMatch[];
  readonly decisions: readonly PlanDecision[];
  readonly autoChanges: readonly AutoChange[];
  /** Per media id: Talking, B-roll or Screen. */
  readonly mediaKinds?: Readonly<Record<string, MediaKindTag>>;
  /** Per media id: a one-line description of a screen or B-roll clip (from an agent looking at frames). */
  readonly mediaDescriptions?: Readonly<Record<string, string>>;
  /** Shot checklist ticks, by shot key. */
  readonly checklist?: Readonly<Record<string, boolean>>;
  /** What each line looked like when the cut was last built (for "Re-cut changed lines"). */
  readonly built?: {
    readonly at: number;
    readonly lines: Readonly<Record<string, string>>;
  };
  /** Plan check items the person kept as cut (Part 8): item id → what the cut was then; a new difference shows again. */
  readonly checkKept?: Readonly<Record<string, string>>;
  /**
   * Prompt 23: the radio edit, per line id (lengths and who read it; the audio is kept on the device, not here). A
   * guide, never the video's sound, unless `voiceOver` is on.
   */
  readonly radio?: Readonly<Record<string, import("./plan-preview").RadioLine>>;
  /** The person chose "Use this as voice-over": the radio edit is the video's sound (a faceless video). */
  readonly voiceOver?: boolean;
  /** The placeholder timeline was opened ("See it as a video"): the cut builder keeps its lengths for lines still to film. */
  readonly preview?: { readonly at: number };
  /** Prompt 23: "Match its pacing": the proposals from comparing a studied reel, each accepted or declined by the person. */
  readonly pacing?: import("./plan-pacing").PacingState;
  /**
   * Prompt 27: the made clip that is a line's graphic shot ("chart of my followers"), per line id. It plays on the
   * placeholder timeline, and the cut builder puts it where the line lands.
   */
  readonly made?: Readonly<Record<string, Omit<import("../overlays/code-overlay").CodeOverlay, "start" | "duration">>>;
  /**
   * Prompt 31: what a viewer sees on each line, decided before the cut is made. `key` is what it was made for (the
   * script, the clips, the person's taste); `missing` is what would help and no clip shows.
   */
  readonly visuals?: { readonly key: string; readonly lines: import("../taste/visuals").VisualPlan; readonly missing?: readonly import("../taste/visuals").MissingPicture[] };
  /** Prompt 31: one easy thing to film for each line, suggested at the Shots stage. */
  readonly easyShots?: import("../taste/easy-shots").EasyShots;
}

/** The metadata key a placed clip carries its plan line id under. */
export const PLAN_LINE_META_KEY = "planLineId";

export const VIDEO_PLAN_SCHEMA_VERSION = 1 as const;
