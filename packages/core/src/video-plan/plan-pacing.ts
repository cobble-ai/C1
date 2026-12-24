/**
 * Prompt 23: a studied reel's timeline beside the plan's, on the same time scale, and the numbers that compare them
 * ("theirs cuts every 2.1 s, yours every 4.8 s; their payoff lands at 0:26, yours at 0:34").
 *
 * "Match its pacing" proposes changes the person accepts one at a time, never silently. A proposal takes the reel's
 * structure (where cuts fall, when the hook ends, when the payoff lands), never its words: a proposal whose new words
 * repeat the reel's transcript is refused (`copiesWords`).
 */
import type { PlaceholderTimeline } from "./plan-preview";
import type { LayoutId } from "./plan-types";

/** A studied reel, as far as pacing goes. */
export interface ReelPacingInput {
  readonly id: string;
  readonly name: string;
  readonly seconds: number;
  /** Seconds where a cut was seen. */
  readonly cutTimes: readonly number[];
  /** What is said, in timed pieces (may be empty). */
  readonly pieces: readonly { readonly start: number; readonly end: number; readonly text: string }[];
  /** The breakdown's payoff line ("Lands at 0:26 with…"), when it says a time. */
  readonly payoff?: string;
  /** The hook's words, when known (only to mark it; never copied). */
  readonly hookLine?: string;
}

export interface PacingBeat {
  readonly start: number;
  readonly end: number;
  /** "hook", "payoff" or "" for the beats between. */
  readonly kind: "hook" | "payoff" | "";
}

export interface PacingLink {
  readonly theirs: number;
  readonly yours: number;
  readonly kind: "hook" | "payoff" | "beat";
}

export interface PacingComparison {
  readonly reelId: string;
  readonly theirs: { readonly seconds: number; readonly cutEvery: number; readonly hookEnds: number; readonly payoffAt: number; readonly beats: readonly PacingBeat[] };
  readonly yours: { readonly seconds: number; readonly cutEvery: number; readonly hookEnds: number; readonly payoffAt: number; readonly beats: readonly PacingBeat[] };
  readonly links: readonly PacingLink[];
  /** The numbers in one sentence, for the person and for Claude. */
  readonly summary: string;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** 26 → "0:26". */
export const clockTime = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/** A time written in a breakdown line: "0:26", "at 26 s", "26s". */
export function timeInText(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const clock = /(\d+):(\d{2})/.exec(text);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const secs = /(\d+(?:\.\d+)?)\s?(?:s\b|sec|second)/i.exec(text);
  return secs ? Number(secs[1]) : undefined;
}

/** The reel's shots: between its cuts (or its spoken pieces when no cut was seen). */
export function reelBeats(reel: ReelPacingInput): PacingBeat[] {
  const seconds = reel.seconds > 0 ? reel.seconds : reel.pieces.at(-1)?.end ?? 0;
  if (!(seconds > 0)) return [];
  let edges = [...new Set(reel.cutTimes.filter((c) => c > 0.2 && c < seconds - 0.2).map(round1))].sort((a, b) => a - b);
  if (!edges.length) edges = reel.pieces.slice(1).map((p) => round1(p.start)).filter((c) => c > 0 && c < seconds);
  const starts = [0, ...edges];
  const payoffAt = timeInText(reel.payoff);
  const beats = starts.map((start, i) => ({ start, end: i + 1 < starts.length ? starts[i + 1] : round1(seconds), kind: "" as PacingBeat["kind"] }));
  if (beats.length) beats[0] = { ...beats[0], kind: "hook" };
  const payoffIndex = payoffAt !== undefined ? beats.findIndex((b) => payoffAt >= b.start && payoffAt < b.end) : beats.length - 1;
  const at = payoffIndex > 0 ? payoffIndex : beats.length > 1 ? beats.length - 1 : -1;
  if (at > 0) beats[at] = { ...beats[at], kind: "payoff" };
  return beats;
}

function planBeats(timeline: PlaceholderTimeline): PacingBeat[] {
  const cards = timeline.cards;
  const endIndex = cards.findIndex((c) => c.role === "end");
  const payoff = endIndex > 0 ? endIndex : cards.length > 1 ? cards.length - 1 : -1;
  return cards.map((card, i) => ({ start: card.start, end: round1(card.start + card.seconds), kind: card.role === "hook" ? "hook" : i === payoff ? "payoff" : "" }));
}

const cutEvery = (seconds: number, beats: number) => (beats > 0 ? round1(seconds / beats) : 0);

export function comparePacing(reel: ReelPacingInput, timeline: PlaceholderTimeline): PacingComparison {
  return compareBeats(reel, planBeats(timeline), timeline.seconds);
}

/** The same comparison for any beats: the plan's cards, or the shots of the real cut (prompt 25). */
export function compareBeats(reel: ReelPacingInput, yourBeats: readonly PacingBeat[], seconds: number): PacingComparison {
  const theirBeats = reelBeats(reel);
  const theirSeconds = round1(reel.seconds > 0 ? reel.seconds : theirBeats.at(-1)?.end ?? 0);
  const yourSeconds = round1(seconds);
  const theirHook = theirBeats.find((b) => b.kind === "hook");
  const yourHook = yourBeats.find((b) => b.kind === "hook") ?? yourBeats[0];
  const theirPayoff = timeInText(reel.payoff) ?? theirBeats.find((b) => b.kind === "payoff")?.start ?? theirSeconds;
  const yourPayoff = yourBeats.find((b) => b.kind === "payoff")?.start ?? yourSeconds;
  const theirs = { seconds: theirSeconds, cutEvery: cutEvery(theirSeconds, theirBeats.length), hookEnds: round1(theirHook?.end ?? 0), payoffAt: round1(theirPayoff), beats: theirBeats };
  const yours = { seconds: yourSeconds, cutEvery: cutEvery(yourSeconds, yourBeats.length), hookEnds: round1(yourHook?.end ?? 0), payoffAt: round1(yourPayoff), beats: yourBeats };
  // Matching beats: hook to hook, payoff to payoff, and the beats between by where they fall in each video.
  const links: PacingLink[] = [];
  if (theirHook && yourHook) links.push({ theirs: 0, yours: 0, kind: "hook" });
  const middle = theirBeats.filter((b) => b.kind === "");
  const yourMiddle = yourBeats.filter((b) => b.kind === "");
  if (middle.length && yourMiddle.length) {
    const count = Math.min(middle.length, yourMiddle.length, 4);
    for (let i = 0; i < count; i++) {
      const a = middle[Math.floor(((i + 0.5) * middle.length) / count)];
      const b = yourMiddle[Math.floor(((i + 0.5) * yourMiddle.length) / count)];
      links.push({ theirs: a.start, yours: b.start, kind: "beat" });
    }
  }
  if (theirBeats.some((b) => b.kind === "payoff") && yourBeats.some((b) => b.kind === "payoff")) links.push({ theirs: theirs.payoffAt, yours: yours.payoffAt, kind: "payoff" });
  const summary = `Theirs cuts every ${theirs.cutEvery} s, yours every ${yours.cutEvery} s; their hook ends at ${theirs.hookEnds} s, yours at ${yours.hookEnds} s; their payoff lands at ${clockTime(theirs.payoffAt)}, yours at ${clockTime(yours.payoffAt)}.`;
  return { reelId: reel.id, theirs, yours, links, summary };
}

const SECONDS_IN_TEXT = /(\d+(?:\.\d+)?)\s?(?:s\b|secs?\b|seconds?\b)/gi;
const CLOCK_IN_TEXT = /\b(\d+):(\d{2})\b/g;

/**
 * An estimate quoted for a line that has a real spoken timing (prompt 25: an agent quoted "about 4.1 s" from a reply it
 * got before the script was read out, when the hook is spoken in 3.7 s). Returns the figure and what it should be, or
 * null. Only figures that are an old estimate and not also a real one of this comparison count.
 */
export function quotedEstimate(text: string, comparison: PacingComparison, now: PlaceholderTimeline, estimated: PlaceholderTimeline): { said: string; line: string; now: string } | null {
  if (!now.spoken) return null;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.051;
  const real = new Set<number>([
    comparison.theirs.seconds, comparison.theirs.cutEvery, comparison.theirs.hookEnds, comparison.theirs.payoffAt,
    comparison.yours.seconds, comparison.yours.cutEvery, comparison.yours.hookEnds, comparison.yours.payoffAt,
    ...comparison.theirs.beats.flatMap((b) => [b.start, b.end, b.end - b.start]),
    ...now.cards.flatMap((c) => [c.seconds, round1(c.seconds), c.start, c.start + c.seconds]),
  ]);
  const old: Array<{ value: number; line: string; now: number }> = [];
  now.cards.forEach((card, i) => {
    const guess = estimated.cards[i];
    if (card.timing === "spoken" && guess) old.push({ value: guess.seconds, line: card.label === "Hook" ? "the hook" : card.label === "End" ? "the end line" : `Line ${card.label}`, now: card.seconds });
  });
  if (now.spoken === now.speakable) {
    old.push({ value: estimated.seconds, line: "the whole plan", now: now.seconds });
    if (estimated.cards.length) old.push({ value: estimated.seconds / estimated.cards.length, line: "the time between cuts", now: comparison.yours.cutEvery });
  }
  const check = (value: number, said: string) => {
    if ([...real].some((r) => near(r, value))) return null;
    const hit = old.find((o) => near(o.value, value) || near(round1(o.value), value));
    return hit ? { said, line: hit.line, now: `${round1(hit.now)} s` } : null;
  };
  // A clause that names one of the person's lines is checked against that line alone: an old estimate can happen to
  // equal another line's real length.
  const named = (clause: string): number => {
    if (/\b(their|theirs|the reel)\b/i.test(clause)) return -1;
    if (/\b(hook|opening)\b/i.test(clause)) return now.cards.findIndex((c) => c.role === "hook");
    const line = /\bline (\d+)\b/i.exec(clause);
    return line ? now.cards.findIndex((c) => c.label === line[1]) : -1;
  };
  for (const clause of text.split(/[;,\n]|\.(?!\d)/)) {
    for (const m of clause.matchAll(SECONDS_IN_TEXT)) {
      const value = Number(m[1]);
      const at = named(clause);
      const card = at >= 0 ? now.cards[at] : undefined;
      if (card?.timing === "spoken" && near(round1(estimated.cards[at]?.seconds ?? -1), value) && !near(card.seconds, value)) return { said: m[0], line: card.role === "hook" ? "the hook" : `Line ${card.label}`, now: `${round1(card.seconds)} s` };
      const found = check(value, m[0]);
      if (found) return found;
    }
  }
  // A clock time ("0:29") is whole seconds: only the plan's length or payoff is said that way.
  for (const m of text.matchAll(CLOCK_IN_TEXT)) {
    const value = Number(m[1]) * 60 + Number(m[2]);
    if ([...real].some((r) => Math.round(r) === value)) continue;
    const last = estimated.cards.at(-1);
    if (now.spoken === now.speakable && (Math.round(estimated.seconds) === value || (last && Math.round(last.start) === value))) return { said: m[0], line: Math.round(estimated.seconds) === value ? "the whole plan" : "the end line's start", now: clockTime(Math.round(estimated.seconds) === value ? now.seconds : now.cards.at(-1)?.start ?? 0) };
  }
  return null;
}

/** One change "Match its pacing" proposes. Accepting it runs its plan change; nothing happens until then. */
export interface PacingProposal {
  readonly id: string;
  /** What changes, in plain words ("Put the payoff before Line 4"). */
  readonly title: string;
  /** The numbers it is based on ("theirs lands at 0:26, yours at 0:34"). */
  readonly why: string;
  readonly change:
    | { readonly kind: "reorder"; readonly lineIds: readonly string[] }
    | { readonly kind: "layout"; readonly lineId: string; readonly layout: LayoutId; readonly shotNote?: string }
    | { readonly kind: "text"; readonly lineId: string; readonly text: string };
  readonly status: "open" | "accepted" | "declined";
}

export interface PacingState {
  readonly reelId: string;
  readonly reelName: string;
  readonly proposals: readonly PacingProposal[];
  readonly at: number;
}

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);

/** Words that repeat the reel: five or more of its words in a row. Proposals take structure, never words. */
export function copiesWords(text: string, reelText: string, run = 5): string | null {
  const mine = words(text);
  const theirs = words(reelText);
  if (mine.length < run || theirs.length < run) return null;
  const seen = new Set<string>();
  for (let i = 0; i + run <= theirs.length; i++) seen.add(theirs.slice(i, i + run).join(" "));
  for (let i = 0; i + run <= mine.length; i++) {
    const piece = mine.slice(i, i + run).join(" ");
    if (seen.has(piece)) return piece;
  }
  return null;
}

/**
 * The proposals Cobble can make from the numbers alone (Claude can propose its own through compare_pacing): the
 * payoff earlier when it lands much later than theirs, and a B-roll cut on the longest talking line when theirs cuts
 * much more often. Never new words.
 */
export function pacingProposals(comparison: PacingComparison, timeline: PlaceholderTimeline): Omit<PacingProposal, "status">[] {
  const out: Omit<PacingProposal, "status">[] = [];
  const cards = timeline.cards;
  const payoffIndex = cards.findIndex((c) => c.start === comparison.yours.payoffAt);
  const theirShare = comparison.theirs.seconds > 0 ? comparison.theirs.payoffAt / comparison.theirs.seconds : 1;
  const yourShare = comparison.yours.seconds > 0 ? comparison.yours.payoffAt / comparison.yours.seconds : 1;
  if (payoffIndex > 1 && yourShare - theirShare > 0.12) {
    // Move the payoff up to where theirs falls, in proportion; never above the hook.
    const target = Math.max(1, Math.min(payoffIndex - 1, Math.round(theirShare * cards.length)));
    const ids = cards.map((c) => c.lineId);
    const [moved] = ids.splice(payoffIndex, 1);
    ids.splice(target, 0, moved);
    out.push({
      id: "payoff-earlier",
      title: `Put the payoff (${cards[payoffIndex].label === "End" ? "the end line" : `Line ${cards[payoffIndex].label}`}) before ${cards[target].label === "Hook" ? "the hook" : `Line ${cards[target].label}`}`,
      why: `Their payoff lands at ${clockTime(comparison.theirs.payoffAt)} of ${clockTime(comparison.theirs.seconds)}; yours at ${clockTime(comparison.yours.payoffAt)} of ${clockTime(comparison.yours.seconds)}.`,
      change: { kind: "reorder", lineIds: ids },
    });
  }
  if (comparison.theirs.cutEvery > 0 && comparison.yours.cutEvery > comparison.theirs.cutEvery * 1.5) {
    const longest = [...cards].filter((c) => c.roll === "a" && c.role !== "hook").sort((a, b) => b.seconds - a.seconds)[0];
    if (longest) {
      out.push({
        id: `broll-${longest.lineId}`,
        title: `Cut to B-roll over Line ${longest.label}`,
        why: `Theirs cuts every ${comparison.theirs.cutEvery} s, yours every ${comparison.yours.cutEvery} s; Line ${longest.label} holds one shot for ${round1(longest.seconds)} s.`,
        change: { kind: "layout", lineId: longest.lineId, layout: "broll-over-voice", shotNote: "B-roll of what this line is about, over your voice" },
      });
    }
  }
  return out;
}
