/**
 * Prompt 25, part 1a: the real cut against a studied reel. Structure only: lengths, cuts, pace, where things land,
 * never what the reel says. "How close?" decides which differences are worth a finding; it never changes a number.
 */
import { compareBeats, timeInText, type PacingBeat, type PacingComparison, type ReelPacingInput } from "../video-plan/plan-pacing";
import { momentText, round1, type Finding } from "./review-types";

export type Closeness = "loose" | "close" | "beat";
export const CLOSENESS: readonly Closeness[] = ["loose", "close", "beat"];

/** How far apart two numbers are before it is a finding: one so many times the other, and at least `least` apart. */
const RATIO: Record<Closeness, number> = { loose: 2, close: 1.5, beat: 1.2 };
/** For a share of the video (0..1), how far apart. */
const SHARE: Record<Closeness, number> = { loose: 0.4, close: 0.25, beat: 0.12 };

export type CaptionPlace = "top" | "middle" | "bottom";

/** What is measured on both. null: it could not be read, so it is never compared. */
export interface CutShape {
  readonly seconds: number;
  readonly hook: number | null;
  readonly firstCut: number | null;
  readonly shot: number | null;
  readonly wordsPerSecond: number | null;
  readonly payoffAt: number | null;
  /** Share of the video that shows something other than the speaker. */
  readonly broll: number | null;
  /** Words on screen at once; 0 when there are no captions. */
  readonly captionWords: number | null;
  readonly captionPlace: CaptionPlace | null;
}

export interface CutInput {
  readonly seconds: number;
  /** When the picture changes to another shot, in order, without 0 and the end. */
  readonly cuts: readonly number[];
  readonly words: readonly { readonly text: string; readonly start: number; readonly end: number }[];
  readonly hookEnd: number | null;
  readonly payoffAt: number | null;
  /** When something other than the speaker fills or covers the picture. null when there is no way to tell. */
  readonly broll: readonly { readonly start: number; readonly end: number }[] | null;
  readonly captions: readonly { readonly start: number; readonly words: number; readonly place: CaptionPlace }[];
}

export interface ReelShapeInput {
  readonly pacing: ReelPacingInput;
  readonly wordsPerMinute: number | null;
  readonly speechStart: number | null;
  readonly broll: number | null;
  /** The reading's own line: "Bold white with a shadow, at the bottom, 2 words at a time", or "No captions". */
  readonly captions: string;
}

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

export function captionStyleIn(text: string): { words: number | null; place: CaptionPlace | null } {
  if (/^no captions/i.test(text.trim())) return { words: 0, place: null };
  const words = /(\d+) words? at a time/i.exec(text);
  const place = /at the top/i.test(text) ? "top" : /in the middle/i.test(text) ? "middle" : /at the bottom/i.test(text) ? "bottom" : null;
  return { words: words ? Number(words[1]) : null, place };
}

export function reelShape(reel: ReelShapeInput): CutShape {
  const { pacing } = reel;
  const cuts = pacing.cutTimes.filter((c) => c > 0.2 && c < pacing.seconds - 0.2);
  const wps = reel.wordsPerMinute === null ? null : round1(reel.wordsPerMinute / 60);
  // The hook ends with its last word: its words at the reel's own pace. Its words are only counted, never kept.
  const hookWords = pacing.hookLine?.trim().split(/\s+/).filter(Boolean).length ?? 0;
  const spoken = hookWords && wps ? round1((reel.speechStart ?? 0) + hookWords / wps) : null;
  const captions = captionStyleIn(reel.captions);
  return {
    seconds: round1(pacing.seconds),
    hook: spoken ?? (cuts.length ? round1(cuts[0]) : null),
    firstCut: cuts.length ? round1(cuts[0]) : null,
    shot: round1(pacing.seconds / (cuts.length + 1)),
    wordsPerSecond: wps,
    payoffAt: timeInText(pacing.payoff) ?? null,
    broll: reel.broll,
    captionWords: captions.words,
    captionPlace: captions.place,
  };
}

export function cutShape(cut: CutInput): CutShape {
  const places = cut.captions.map((c) => c.place);
  const common = (["bottom", "middle", "top"] as const).map((place) => ({ place, n: places.filter((p) => p === place).length })).sort((a, b) => b.n - a.n)[0];
  const covered = cut.broll?.reduce((sum, span) => sum + Math.max(0, Math.min(cut.seconds, span.end) - Math.max(0, span.start)), 0) ?? null;
  return {
    seconds: round1(cut.seconds),
    hook: cut.hookEnd === null ? null : round1(cut.hookEnd),
    firstCut: cut.cuts.length ? round1(cut.cuts[0]) : null,
    shot: cut.seconds > 0 ? round1(cut.seconds / (cut.cuts.length + 1)) : null,
    wordsPerSecond: cut.words.length && cut.seconds > 0 ? round1(cut.words.length / cut.seconds) : null,
    payoffAt: cut.payoffAt === null ? null : round1(cut.payoffAt),
    broll: covered === null || !(cut.seconds > 0) ? null : Math.round((covered / cut.seconds) * 100) / 100,
    captionWords: cut.captions.length ? median(cut.captions.map((c) => c.words)) : 0,
    captionPlace: cut.captions.length ? common.place : null,
  };
}

/** The cut's shots as beats: the first holds the hook, the one the payoff starts in holds the payoff. */
export function cutBeats(cut: CutInput): PacingBeat[] {
  const starts = [0, ...cut.cuts];
  const payoff = cut.payoffAt === null ? starts.length - 1 : starts.filter((s) => s <= cut.payoffAt! + 0.05).length - 1;
  return starts.map((start, i) => ({ start: round1(start), end: round1(i + 1 < starts.length ? starts[i + 1] : cut.seconds), kind: i === 0 ? "hook" : i === payoff ? "payoff" : "" }));
}

export interface CutComparison {
  readonly theirs: CutShape;
  readonly yours: CutShape;
  /** The two timelines with their matched beats, as "Compare with my plan" draws them. */
  readonly timelines: PacingComparison;
}

export function compareCut(reel: ReelShapeInput, cut: CutInput): CutComparison {
  const theirs = reelShape(reel);
  const yours = cutShape(cut);
  const drawn = compareBeats(reel.pacing, cutBeats(cut), cut.seconds);
  // Where a real number is known, the drawing uses it.
  const timelines: PacingComparison = {
    ...drawn,
    yours: { ...drawn.yours, ...(yours.payoffAt === null ? {} : { payoffAt: yours.payoffAt }), ...(yours.hook === null ? {} : { hookEnds: yours.hook }) },
    links: drawn.links.map((link) => (link.kind === "payoff" && yours.payoffAt !== null ? { ...link, yours: yours.payoffAt } : link)),
  };
  return { theirs, yours, timelines };
}

const percent = (share: number) => Math.round(share * 100);

/** The differences worth a look at this closeness. The numbers in them are the ones in the comparison, always. */
export function inspirationFindings(comparison: CutComparison, cut: CutInput, closeness: Closeness = "close"): Finding[] {
  const { theirs, yours } = comparison;
  const out: Finding[] = [];
  const end = Math.max(0, cut.seconds - 0.05);
  const apart = (a: number | null, b: number | null, least: number): boolean => {
    if (a === null || b === null || Math.abs(a - b) < least) return false;
    const [low, high] = a < b ? [a, b] : [b, a];
    return low <= 0 ? true : high / low >= RATIO[closeness] - 1e-9;
  };
  const add = (kind: string, at: number, stop: number | undefined, text: string, unit: string, mine: number, target: number, request: string, params: Record<string, string | number> = {}) =>
    out.push({
      id: `inspiration:${kind}`, lens: "inspiration", kind, at: Math.min(Math.max(0, at), end), ...(stop === undefined ? {} : { end: Math.min(stop, cut.seconds) }), text,
      detail: `Theirs ${target} ${unit}, yours ${mine} ${unit}.`, number: { value: mine, unit, target }, params: { theirs: target, yours: mine, ...params },
      fix: { kind: "ask", request: `${text} ${request} Make one change, and only that.` },
    });

  if (apart(theirs.hook, yours.hook, 0.7)) add("hook", 0, yours.hook!, `Your hook ends at ${yours.hook} s; theirs ends at about ${theirs.hook} s.`, "s", yours.hook!, theirs.hook!, yours.hook! > theirs.hook! ? "Tighten the hook." : "Look at whether the hook needs a beat more.");
  if (theirs.firstCut !== null && yours.firstCut === null) {
    if (cut.seconds > theirs.firstCut * RATIO[closeness]) add("first-cut", 0, undefined, `Your picture never changes; theirs first cuts at ${theirs.firstCut} s.`, "s", yours.seconds, theirs.firstCut, "Add a cut or B-roll early on.", { never: 1 });
  } else if (apart(theirs.firstCut, yours.firstCut, 0.7)) add("first-cut", yours.firstCut!, undefined, `Your first cut comes at ${yours.firstCut} s; theirs at ${theirs.firstCut} s.`, "s", yours.firstCut!, theirs.firstCut!, yours.firstCut! > theirs.firstCut! ? "Bring the first change of picture earlier." : "Hold the first shot a little longer.");
  if (apart(theirs.shot, yours.shot, 0.4)) {
    const shots = cutBeats(cut);
    const longest = [...shots].sort((a, b) => b.end - b.start - (a.end - a.start))[0];
    const slower = yours.shot! > theirs.shot!;
    add("shots", slower ? longest.start : 0, slower ? longest.end : undefined, `Your shots last ${yours.shot} s on average; theirs last ${theirs.shot} s.`, "s", yours.shot!, theirs.shot!,
      slower ? `The longest holds from ${momentText(longest.start)} to ${momentText(longest.end)}. Break it up with B-roll or a cut.` : "Let the shots breathe where the point needs it.",
      slower ? { from: momentText(longest.start), to: momentText(longest.end) } : {});
  }
  if (apart(theirs.wordsPerSecond, yours.wordsPerSecond, 0.4)) {
    const slower = yours.wordsPerSecond! < theirs.wordsPerSecond!;
    add("pace", slowest(cut), undefined, `You say ${yours.wordsPerSecond} words a second; they say ${theirs.wordsPerSecond}.`, "words/s", yours.wordsPerSecond!, theirs.wordsPerSecond!, slower ? "Tighten the pauses first." : "Leave a little more room between the points.");
  }
  if (theirs.payoffAt !== null && yours.payoffAt !== null && Math.abs(theirs.payoffAt / theirs.seconds - yours.payoffAt / yours.seconds) > SHARE[closeness] / 2 && Math.abs(theirs.payoffAt - yours.payoffAt) > 1) {
    const later = yours.payoffAt / yours.seconds > theirs.payoffAt / theirs.seconds;
    add("payoff", yours.payoffAt, undefined, `Your payoff lands at ${momentText(yours.payoffAt)} of ${momentText(yours.seconds)}; theirs at ${momentText(theirs.payoffAt)} of ${momentText(theirs.seconds)}.`, "s", yours.payoffAt, theirs.payoffAt, later ? "Get to the payoff sooner." : "Build up to the payoff a little longer.",
      { yoursAt: momentText(yours.payoffAt), yoursOf: momentText(yours.seconds), theirsAt: momentText(theirs.payoffAt), theirsOf: momentText(theirs.seconds) });
  }
  if (theirs.broll !== null && yours.broll !== null && Math.abs(theirs.broll - yours.broll) > SHARE[closeness]) {
    const less = yours.broll < theirs.broll;
    const stretch = plainStretch(cut);
    add("broll", less ? stretch.start : cut.broll?.[0]?.start ?? 0, less ? stretch.end : undefined, `Something other than you is on screen for ${percent(yours.broll)}% of the video; in theirs it is ${percent(theirs.broll)}%.`, "%", percent(yours.broll), percent(theirs.broll), less ? `You are on screen alone from ${momentText(stretch.start)} to ${momentText(stretch.end)}. Put B-roll over part of it.` : "Show the speaker more.");
  }
  if (theirs.captionWords !== null && yours.captionWords !== null) {
    if ((theirs.captionWords === 0) !== (yours.captionWords === 0)) {
      add("captions", 0, undefined, yours.captionWords === 0 ? "You have no captions; they do." : "You have captions; they don't.", "words", yours.captionWords, theirs.captionWords, yours.captionWords === 0 ? "Add captions." : "Ask me whether to keep the captions.", { has: yours.captionWords === 0 ? "theirs" : "yours" });
      // Losing captions is the reel's taste, not a flaw of the cut: only "Beat for beat" says it.
      if (yours.captionWords > 0 && closeness !== "beat") out.pop();
    } else if (apart(theirs.captionWords, yours.captionWords, 2)) add("caption-words", cut.captions[0].start, undefined, `Your captions show ${yours.captionWords} words at once; theirs show ${theirs.captionWords}.`, "words", yours.captionWords, theirs.captionWords, `Set the captions to about ${theirs.captionWords} words at a time.`);
    if (closeness === "beat" && theirs.captionPlace && yours.captionPlace && theirs.captionPlace !== yours.captionPlace) {
      out.push({ id: "inspiration:caption-place", lens: "inspiration", kind: "caption-place", at: Math.min(cut.captions[0].start, end), text: `Your captions sit at the ${yours.captionPlace}; theirs sit at the ${theirs.captionPlace}.`, params: { yours: yours.captionPlace, theirs: theirs.captionPlace }, fix: { kind: "ask", request: `Move the captions to the ${theirs.captionPlace} of the picture, and only that.` } });
    }
  }
  if (apart(theirs.seconds, yours.seconds, 4)) add("length", yours.seconds > theirs.seconds ? theirs.seconds : end, undefined, `Your video runs ${momentText(yours.seconds)}; theirs runs ${momentText(theirs.seconds)}.`, "s", yours.seconds, theirs.seconds, yours.seconds > theirs.seconds ? "Say which one line could go, and wait for my yes before cutting it." : "Say what is missing, if anything.", { yoursOf: momentText(yours.seconds), theirsOf: momentText(theirs.seconds) });
  return out.sort((a, b) => a.at - b.at);
}

/** Where the words come slowest: the start of the 3 s with the fewest. */
function slowest(cut: CutInput): number {
  let best = { at: 0, n: Infinity };
  for (let at = 0; at + 3 <= cut.seconds; at += 0.5) {
    const n = cut.words.filter((w) => w.start >= at && w.start < at + 3).length;
    if (n < best.n) best = { at, n };
  }
  return best.at;
}

/** The longest stretch with only the speaker on screen. */
function plainStretch(cut: CutInput): { start: number; end: number } {
  const spans = [...(cut.broll ?? [])].sort((a, b) => a.start - b.start);
  let at = 0;
  let best = { start: 0, end: 0 };
  for (const span of [...spans, { start: cut.seconds, end: cut.seconds }]) {
    if (span.start - at > best.end - best.start) best = { start: at, end: span.start };
    at = Math.max(at, span.end);
  }
  return best;
}
