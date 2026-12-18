/**
 * Shot phrases people write, mapped to layouts. Checked most specific first, so "screen at the
 * bottom" is a split before "screen" can mean a screen recording. A phrase not in this table is
 * never guessed: the line becomes `custom`, the phrase stays in its shot note, and it is flagged.
 */
import type { LayoutId } from "./plan-types";

export const LAYOUT_PHRASES: ReadonlyArray<readonly [LayoutId, readonly string[]]> = [
  [
    "face-top-screen-bottom",
    [
      "face-top-screen-bottom",
      "face top, screen bottom",
      "face top screen bottom",
      "face on top",
      "face at the top",
      "face top",
      "me on top",
      "me at the top",
      "speaker on top",
      "screen below",
      "screen underneath",
      "screen at the bottom",
      "screen on the bottom",
      "screen bottom",
      "recording below",
      "split screen",
      "split-screen",
      "splitscreen",
      "split",
      "top and bottom",
      "half and half",
      "stacked",
    ],
  ],
  [
    "screen-only",
    [
      "screen-only",
      "screen only",
      "full screen recording",
      "screen recording",
      "screenrecording",
      "screen rec",
      "screen capture",
      "screencast",
      "screen share",
      "show the app",
      "show the screen",
      "show the dashboard",
      "app on screen",
      "the app full screen",
      "just the screen",
    ],
  ],
  [
    "broll-over-voice",
    [
      "broll-over-voice",
      "b-roll",
      "b roll",
      "broll",
      "cutaway",
      "cut away",
      "cut-away",
      "over voice",
      "over the voice",
      "voiceover",
      "voice over",
      "voice-over",
      "insert shot",
      "stock footage",
      "overlay footage",
    ],
  ],
  [
    "face-full",
    ["face-full", "full frame", "full-frame", "wide shot", "wide", "medium shot", "mid shot", "full shot", "waist up", "whole frame"],
  ],
  [
    "face-close",
    [
      "face-close",
      "face close-up",
      "face close up",
      "face close",
      "close-up",
      "close up",
      "closeup",
      "talking head",
      "talking-head",
      "to camera",
      "to cam",
      "piece to camera",
      "face cam",
      "facecam",
      "a-roll",
      "a roll",
      "head and shoulders",
      "tight shot",
      "selfie",
    ],
  ],
  ["custom", ["custom"]],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const COMPILED: ReadonlyArray<readonly [LayoutId, RegExp, string]> = LAYOUT_PHRASES.flatMap(([layout, phrases]) =>
  phrases.map((phrase) => [layout, new RegExp(`(^|[^a-z0-9])${escape(phrase)}(?![a-z0-9])`, "i"), phrase] as const),
);

export interface LayoutReading {
  readonly layout: LayoutId;
  /** The phrase that decided it. */
  readonly phrase: string;
  /** What is left of the shot text once the phrase and filler are taken out ("laptop, typing"). */
  readonly rest: string;
}

/** Reads a shot description. Null when no phrase in the table is in it. */
export function readLayoutPhrase(shot: string): LayoutReading | null {
  const text = shot.trim();
  if (!text) return null;
  for (const [layout, pattern, phrase] of COMPILED) {
    const found = pattern.exec(text);
    if (!found) continue;
    // Take out every phrase of this layout ("me on top, screen below" is one layout said twice).
    let rest = text;
    for (const [other, otherPattern, otherPhrase] of COMPILED) {
      if (other !== layout) continue;
      const g = new RegExp(otherPattern.source, "gi");
      rest = rest.replace(g, (m, lead: string) => (m.length >= otherPhrase.length ? `${lead} ` : m));
    }
    return { layout, phrase, rest: tidyNote(rest) };
  }
  return null;
}

/** Takes connective filler off a shot note: "of the editor timeline" → "the editor timeline". */
export function tidyNote(note: string): string {
  let s = note.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) {
    s = s
      .replace(/^[\s:;,.\-–—|/]+/, "")
      .replace(/[\s:;,\-–—|/]+$/, "")
      .replace(/^(of|showing|with|shows|show|on|over|in|for|at|and|while|then|the shot is|shot)\b\s*/i, "")
      .replace(/^(a|an)\s+(?=shot|clip)\b/i, "")
      .trim();
  }
  s = s.replace(/\.$/, "").trim();
  // A word left over from the phrase is not a note.
  return /^(face|me|my face|shot|camera|cam|screen|the screen|frame|view|video|clip|on|of)$/i.test(s) ? "" : s;
}
