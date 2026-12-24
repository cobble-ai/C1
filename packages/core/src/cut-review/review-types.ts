/**
 * Prompt 25: review the cut. Four lenses (the plan, the inspiration, a first-time viewer, the sound), each giving
 * findings of the same shape: a moment in the video, one plain sentence, the measured number when there is one, and a
 * fix the person can accept. Nothing here predicts views or retention, and nothing blocks an export.
 */
export type ReviewLens = "plan" | "inspiration" | "viewer" | "sound";
export const REVIEW_LENSES: readonly ReviewLens[] = ["plan", "inspiration", "viewer", "sound"];

/** What a finding's Fix does. "ask" hands it to the chat: the fix needs judgement, so the agent proposes it there. */
export type FindingFix =
  | { readonly kind: "even-out"; readonly clipIds: readonly string[]; readonly toLufs: number }
  | { readonly kind: "stop-clipping"; readonly clipIds: readonly string[] }
  | { readonly kind: "lower-music"; readonly clipId: string; readonly byDb: number }
  | { readonly kind: "trim"; readonly start: number; readonly end: number }
  | { readonly kind: "plan"; readonly itemId: string }
  | { readonly kind: "ask"; readonly request: string };

export interface FindingNumber {
  readonly value: number;
  /** dB, LUFS, dBTP, s, words/s, words, or a plain count. */
  readonly unit: string;
  /** What it should be near, in the same unit. */
  readonly target?: number;
}

export interface Finding {
  /** Stable across reruns: the same problem keeps its id, so a rerun can say it is fixed and Ignore can be remembered. */
  readonly id: string;
  readonly lens: ReviewLens;
  readonly kind: string;
  /** Seconds on the timeline, inside the video. */
  readonly at: number;
  readonly end?: number;
  /** One plain sentence in English. A screen may say it again in the person's language from `kind` and `params`. */
  readonly text: string;
  /** The measurement with its units, for whoever wants it. */
  readonly detail?: string;
  readonly number?: FindingNumber;
  readonly params?: Readonly<Record<string, string | number>>;
  readonly fix?: FindingFix;
  /** Shown first: the viewer got something other than what was meant. */
  readonly top?: boolean;
}

/** 14.3 → "0:14". A moment is said by the second it falls in. */
export const momentText = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds + 1e-6));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Whether a finding points at a real moment of a video this long. */
export const insideVideo = (finding: Pick<Finding, "at" | "end">, seconds: number): boolean =>
  Number.isFinite(finding.at) && finding.at >= 0 && finding.at <= seconds && (finding.end === undefined || (finding.end >= finding.at && finding.end <= seconds + 0.05));
