/**
 * The plan check: the cut on the timeline compared with the plan, line by line, after any hand edit.
 *
 * Pure. It reads the timeline (tags, tracks, transforms) and never changes it: the plan describes intent, and the check
 * reports where the cut differs. Manual edits always win; the person decides per item (Keep the cut / Use the plan).
 *
 * Per line:
 *  - missing   no clip is tagged with the line;
 *  - layout    the layout read back from the tracks and transforms (readLayoutFromTracks) is not the plan's;
 *  - clip      the line's speech comes from a clip other than the matched one (info only when the person chose it);
 *  - text      the words under the line's speech clips no longer say the line (below COMPLETE_COVERAGE), e.g. trimmed too far;
 *  - order     the line sits out of the plan's order in the cut.
 * Also listed: every auto-change ("Changed without asking") and every open decision from the build.
 */
import { spokenPlan } from "./plan-gaps";
import type { Project } from "../types/project";
import type { Clip, Track } from "../types/timeline";
import { lineLabels } from "./plan-state";
import { readLayoutFromTracks, type LayoutReadBack, type LayoutSize } from "./plan-layouts";
import { COMPLETE_COVERAGE } from "./plan-match-constants";
import { normaliseText, normaliseWords, type TimedWord } from "./plan-match-normalise";
import { bestCoverage } from "./plan-match-align";
import { LAYOUT_NAMES } from "./plan-script-checklist";
import {
  PLAN_LINE_META_KEY,
  type AutoChange,
  type ClipKind,
  type LayoutId,
  type LineMatch,
  type PlanDecision,
  type PlanDecisionOption,
  type PlanLine,
  type VideoPlan,
} from "./plan-types";

export type CheckKind = "missing" | "layout" | "clip" | "text" | "order" | "auto-change" | "decision";

/**
 * open: needs a look (counted). info: shown, not counted (a clip the person chose). kept: the person kept the cut as it
 * is, or marked a change fine (or undid it); shown with the lines that match.
 */
export type CheckState = "open" | "info" | "kept";

export interface CheckItem {
  /** Stable: `<kind>:<lineId>`, `auto-change:<changeId>` or `decision:<decisionId>`. */
  readonly id: string;
  readonly kind: CheckKind;
  readonly state: CheckState;
  /** For the colour: text not heard is an error, the rest warnings. */
  readonly severity: "warning" | "error";
  readonly lineId?: string;
  /** Hook, 1, 2, …, End. */
  readonly label?: string;
  /** The line's words in the plan. */
  readonly lineText?: string;
  /** One line each, in plain English (screens translate from `params`). */
  readonly plan: string;
  readonly cut: string;
  /** The numbers and names in `plan` and `cut`, so a screen can say them in the person's language. */
  readonly params: Readonly<Record<string, string | number>>;
  /** The line's stretch of the timeline, for a preview. */
  readonly start?: number;
  readonly end?: number;
  /** What "Keep the cut" remembers: when the cut changes again the item comes back. */
  readonly signature: string;
  readonly autoChangeId?: string;
  readonly decisionId?: string;
  readonly options?: readonly PlanDecisionOption[];
}

export type LineMark = "match" | "differs" | "none";

export interface LineCheck {
  readonly lineId: string;
  readonly label: string;
  /** ✓ matches the plan, ≠ differs, – no clip. */
  readonly mark: LineMark;
  readonly severity?: "warning" | "error";
  /** Timeline seconds its tagged clips cover; absent when none. */
  readonly start?: number;
  readonly end?: number;
  readonly clipIds: readonly string[];
}

export interface CheckSummary {
  readonly lines: number;
  readonly matching: number;
  /** Lines with an open difference, missing lines included. */
  readonly needLook: number;
  /** Open auto-changes. */
  readonly changes: number;
  /** Open decisions (the recommended answer in use). */
  readonly questions: number;
  /** Every open item: what the top bar counts. */
  readonly open: number;
}

export interface CheckOptions {
  /** Transcript words per media id (source seconds). A clip without words is not checked for text. */
  readonly words?: Readonly<Record<string, readonly TimedWord[]>>;
  /** Talking, B-roll or Screen per media id. */
  readonly kinds?: Readonly<Record<string, ClipKind>>;
  /** Items the person kept as cut: item id → its signature then. Default: `project.videoPlan.checkKept`. */
  readonly kept?: Readonly<Record<string, string>>;
}

const LINE_KINDS: ReadonlySet<CheckKind> = new Set(["missing", "layout", "clip", "text", "order"]);

const round = (value: number, places = 3) => {
  const k = 10 ** places;
  return Math.round(value * k) / k;
};

export const planTagOf = (clip: { metadata?: Record<string, unknown> }) => clip.metadata?.[PLAN_LINE_META_KEY] as string | undefined;

/** "The hook", "Line 2", "The end". */
export const checkLineName = (label: string) => (label === "Hook" ? "The hook" : label === "End" ? "The end" : `Line ${label}`);

/** A layout (or what was read back) in words. */
/** "0:07", "1:05": a moment on the timeline. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function layoutWords(layout: LayoutId | "none" | "unknown"): string {
  if (layout === "none") return "Nothing on screen";
  if (layout === "unknown") return "A layout of its own";
  return LAYOUT_NAMES[layout];
}

interface Tagged {
  readonly clip: Clip;
  readonly track: Track;
}

/** Every clip tagged with a line of the plan, by line id, in timeline order. */
export function taggedClips(tracks: readonly Track[], lineIds: ReadonlySet<string>): Map<string, Tagged[]> {
  const out = new Map<string, Tagged[]>();
  for (const track of tracks) {
    for (const clip of track.clips) {
      const id = planTagOf(clip);
      if (!id || !lineIds.has(id)) continue;
      const list = out.get(id) ?? [];
      list.push({ clip, track });
      out.set(id, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.clip.startTime - b.clip.startTime);
  return out;
}

/** The clips that carry the line's voice: the builder's speech parts, else Talking clips, else clips on a track named Main. */
function speechClips(list: readonly Tagged[], kinds: Readonly<Record<string, ClipKind>> | undefined): Tagged[] {
  const byPart = list.filter(({ clip }) => clip.metadata?.planPart === "speech");
  if (byPart.length) return byPart;
  const byKind = list.filter(({ clip }) => kinds?.[clip.mediaId] === "talking");
  if (byKind.length) return byKind;
  return list.filter(({ track, clip }) => track.name === "Main" && !["picture", "hold"].includes(String(clip.metadata?.planPart ?? "")));
}

/** The words a speech clip plays: each word whose middle is inside the clip's source range. */
function wordsUnder(clip: Clip, words: readonly TimedWord[]): TimedWord[] {
  return words.filter((word) => {
    const middle = (word.start + word.end) / 2;
    return middle >= clip.inPoint - 1e-6 && middle <= clip.outPoint + 1e-6;
  });
}

/**
 * Whether a clip nobody tied to the line plays its words: put in by hand, or by Claude, with another tool (prompt 29:
 * "Missing" stood beside a line the person had just heard).
 */
function heardElsewhere(tracks: readonly Track[], line: PlanLine, words: CheckOptions["words"]): boolean {
  const said = normaliseText(line.text);
  if (!said.length) return false;
  return tracks.some((track) => !track.hidden && !track.muted && track.clips.some((clip) => {
    if (planTagOf(clip) || clip.volume === 0) return false;
    const heard = wordsUnder(clip, words?.[clip.mediaId] ?? []);
    return heard.length > 0 && (bestCoverage(said, normaliseWords(heard))?.coverage ?? 0) >= COMPLETE_COVERAGE;
  }));
}

const overlapShare = (a: { from: number; to: number }, b: { from: number; to: number }) => {
  const overlap = Math.min(a.to, b.to) - Math.max(a.from, b.from);
  const shorter = Math.min(a.to - a.from, b.to - b.from);
  return shorter > 0 ? Math.max(0, overlap) / shorter : 0;
};

/**
 * Compares the cut on the timeline with the plan. Never changes anything. Items come in plan order, each line's items
 * together, then the auto-changes and the open decisions in plan order.
 */
export function compareCutToPlan(
  project: Project,
  plan: VideoPlan,
  matches: readonly LineMatch[],
  decisions: readonly PlanDecision[],
  autoChanges: readonly AutoChange[],
  options: CheckOptions = {},
): CheckItem[] {
  plan = spokenPlan(plan);
  const labels = lineLabels(plan.lines);
  const labelOf = new Map(plan.lines.map((line, index) => [line.id, labels[index]]));
  const indexOf = new Map(plan.lines.map((line, index) => [line.id, index]));
  const lineIds = new Set(plan.lines.map((line) => line.id));
  const matchOf = new Map(matches.map((match) => [match.lineId, match]));
  const kept = options.kept ?? project.videoPlan?.checkKept ?? {};
  const kinds = options.kinds ?? {};
  const tracks = project.timeline.tracks;
  const tagged = taggedClips(tracks, lineIds);
  const canvas: LayoutSize = { width: project.settings.width, height: project.settings.height };
  const sizes: Record<string, LayoutSize> = Object.fromEntries(
    project.mediaLibrary.items.map((item) => [item.id, { width: item.metadata.width ?? 0, height: item.metadata.height ?? 0 }]),
  );
  const items: CheckItem[] = [];
  const stateFor = (id: string, signature: string, base: CheckState = "open"): CheckState => (base === "open" && kept[id] === signature ? "kept" : base);

  // Order: each placed line by where its speech (else any tagged clip) starts.
  const firstStart = (lineId: string) => {
    const list = tagged.get(lineId) ?? [];
    const speech = speechClips(list, kinds);
    const from = (speech.length ? speech : list).map(({ clip }) => clip.startTime);
    return from.length ? Math.min(...from) : undefined;
  };
  const placed = plan.lines.filter((line) => firstStart(line.id) !== undefined);
  const cutOrder = [...placed].sort((a, b) => firstStart(a.id)! - firstStart(b.id)! || indexOf.get(a.id)! - indexOf.get(b.id)!);
  const inOrder = longestInOrder(cutOrder.map((line) => indexOf.get(line.id)!));

  for (const line of plan.lines) {
    const label = labelOf.get(line.id)!;
    const list = tagged.get(line.id) ?? [];
    const base = { lineId: line.id, label, lineText: line.text };
    // Prompt 27: a graphic made for this line is its picture. With nothing to say, the line is done.
    const made = (project.codeOverlays ?? []).find((overlay) => overlay.made?.lineId === line.id);
    if (!list.length && made && !line.text.trim()) continue;
    if (!list.length && heardElsewhere(tracks, line, options.words)) continue;
    if (!list.length) {
      // Prompt 29: the line was matched to a clip and that clip is not in the cut, so somebody took it out on purpose.
      const left = !made && matchOf.get(line.id)?.speech !== undefined;
      // Prompt 23: a line still to film keeps its place in the cut, under a "Still to film" marker.
      const hold = (project.timeline.markers ?? []).find((marker) => marker.label === `Still to film · ${label === "Hook" ? "The hook" : label === "End" ? "The end" : `Line ${label}`}`);
      items.push({
        ...base,
        id: `missing:${line.id}`,
        kind: "missing",
        state: "open",
        severity: "warning",
        plan: line.text ? `“${line.text}”` : layoutWords(line.layout),
        cut: made ? "The graphic is in, but nobody says the line yet." : hold ? `Still to film, at ${clock(hold.time)}.` : left ? "Taken out of the cut." : "Not in the cut.",
        params: { line: label, ...(left && !hold ? { left: 1 } : {}), ...(made ? { made: 1 } : {}), ...(hold ? { at: clock(hold.time) } : {}) },
        ...(hold ? { start: round(hold.time, 6), end: round(hold.time + (hold.duration ?? 0), 6) } : {}),
        signature: "missing",
      });
      continue;
    }
    const start = round(Math.min(...list.map(({ clip }) => clip.startTime)), 6);
    const end = round(Math.max(...list.map(({ clip }) => clip.startTime + clip.duration)), 6);
    const range = { start, end };
    const speech = speechClips(list, kinds);
    const match = matchOf.get(line.id);

    // Layout: read back at the line's start (a picture that ends early is still there) and at its middle.
    if (line.layout !== "custom") {
      const speechKinds = { ...kinds, ...Object.fromEntries(speech.map(({ clip }) => [clip.mediaId, "talking" as ClipKind])) };
      const read = (at: number): LayoutReadBack => readLayoutFromTracks({ tracks, start: at, end: at, canvas, sizes, kinds: speechKinds });
      const near = read(start + Math.min(0.25, (end - start) / 2));
      const middle = read((start + end) / 2);
      if (near.layout !== line.layout && middle.layout !== line.layout) {
        const shown = middle.layout === "none" || middle.layout === "unknown" ? near : middle;
        const signature = `layout:${shown.layout}`;
        const id = `layout:${line.id}`;
        items.push({
          ...base,
          ...range,
          id,
          kind: "layout",
          state: stateFor(id, signature),
          severity: "warning",
          plan: layoutWords(line.layout),
          cut: layoutWords(shown.layout),
          params: { line: label, planLayout: line.layout, cutLayout: shown.layout },
          signature,
        });
      }
    }

    // A different clip.
    const spoken = speech.filter(({ clip }) => clip.mediaId);
    if (match?.speech && spoken.length) {
      const media = [...new Set(spoken.map(({ clip }) => clip.mediaId))];
      const sameMedia = spoken.filter(({ clip }) => clip.mediaId === match.speech!.mediaId);
      const cutSpan = sameMedia.length
        ? { from: Math.min(...sameMedia.map(({ clip }) => clip.inPoint)), to: Math.max(...sameMedia.map(({ clip }) => clip.outPoint)) }
        : undefined;
      const same = media.length === 1 && !!cutSpan && overlapShare(cutSpan, { from: match.speech.sourceIn, to: match.speech.sourceOut }) > 0.5;
      if (!same) {
        const used = spoken[0].clip;
        const name = (id: string) => project.mediaLibrary.items.find((item) => item.id === id)?.name ?? id;
        const personAnswered = decisions.some((d) => d.id === `dec-${line.id}-choose-clip` && d.answeredBy === "person" && d.answer === "b");
        // Cobble put one of its own other candidates there (the matched span was used by another line): a look. Anything
        // else got there by hand (a swap, a clip dropped on the line): the person chose it, so it is info only.
        const fromCobble = !personAnswered && match.candidates.some((c) => c.mediaId === used.mediaId && overlapShare({ from: used.inPoint, to: used.outPoint }, { from: c.sourceIn, to: c.sourceOut }) > 0.5);
        const signature = `clip:${used.mediaId}:${round(used.inPoint, 2)}`;
        const id = `clip:${line.id}`;
        // Taken because nobody could see the face in the first one: its own card says so and takes it back. A second one
        // here said the opposite, and its button re-cut the line with the same clip again.
        const said = fromCobble && autoChanges.some((change) => change.kind === "better-clip" && change.lineId === line.id && change.status !== "undone");
        if (!said) items.push({
          ...base,
          ...range,
          id,
          kind: "clip",
          state: stateFor(id, signature, fromCobble ? "open" : "info"),
          severity: "warning",
          plan: `${name(match.speech.mediaId)} at ${round(match.speech.sourceIn, 1)} s`,
          cut: `${name(used.mediaId)} at ${round(used.inPoint, 1)} s`,
          params: {
            line: label,
            planClip: name(match.speech.mediaId),
            planAt: round(match.speech.sourceIn, 1),
            cutClip: name(used.mediaId),
            cutAt: round(used.inPoint, 1),
          },
          signature,
        });
      }
    }

    // Text not heard: what the speech clips play against the line's words.
    const lineWords = normaliseText(line.text);
    const known = spoken.length > 0 && spoken.every(({ clip }) => options.words?.[clip.mediaId] !== undefined);
    if (lineWords.length && (known || !speech.length)) {
      const heard = speech.flatMap(({ clip }) => wordsUnder(clip, options.words?.[clip.mediaId] ?? []));
      const coverage = heard.length ? bestCoverage(lineWords, normaliseWords(heard))?.coverage ?? 0 : 0;
      if (coverage < COMPLETE_COVERAGE) {
        const said = heard.map((word) => word.text.trim()).filter(Boolean).join(" ");
        const signature = `text:${said}`;
        const id = `text:${line.id}`;
        items.push({
          ...base,
          ...range,
          id,
          kind: "text",
          state: stateFor(id, signature),
          severity: "error",
          plan: `“${line.text}”`,
          cut: said ? `“${said}”` : "Nothing is heard.",
          params: { line: label, heard: said, coverage: Math.round(coverage * 100) },
          signature,
        });
      }
    }

    // Order.
    const at = cutOrder.findIndex((l) => l.id === line.id);
    if (at >= 0 && !inOrder.has(at)) {
      const planBefore = [...plan.lines.slice(0, indexOf.get(line.id)!)].reverse().find((l) => firstStart(l.id) !== undefined);
      const cutBefore = at > 0 ? cutOrder[at - 1] : undefined;
      const name = (l?: PlanLine) => (l ? checkLineName(labelOf.get(l.id)!).replace(/^The /, "the ").replace(/^Line /, "line ") : "");
      const signature = `order:${cutBefore?.id ?? "first"}`;
      const id = `order:${line.id}`;
      items.push({
        ...base,
        ...range,
        id,
        kind: "order",
        state: stateFor(id, signature),
        severity: "warning",
        plan: planBefore ? `After ${name(planBefore)}.` : "First.",
        cut: cutBefore ? `After ${name(cutBefore)}.` : "First.",
        params: { line: label, planAfter: planBefore ? labelOf.get(planBefore.id)! : "", cutAfter: cutBefore ? labelOf.get(cutBefore.id)! : "" },
        signature,
      });
    }
  }

  // Changed without asking.
  for (const change of [...autoChanges].sort((a, b) => (indexOf.get(a.lineId ?? "") ?? 1e9) - (indexOf.get(b.lineId ?? "") ?? 1e9))) {
    if (change.lineId && !lineIds.has(change.lineId)) continue;
    const label = change.lineId ? labelOf.get(change.lineId) : undefined;
    const list = change.lineId ? tagged.get(change.lineId) ?? [] : [];
    // The picture it tells about has been taken out since: there is nothing to undo.
    if (change.kind === "broll-added" && !list.some(({ clip }) => clip.metadata?.planPart === "picture")) continue;
    items.push({
      id: `auto-change:${change.id}`,
      kind: "auto-change",
      // A face position taken as a guess (no face detection) is not a change to approve one line at a time: it is shown,
      // not counted, so the person is not asked "Fine?" for every close-up.
      state: change.status !== "open" ? "kept" : change.kind === "face-assumed" ? "info" : "open",
      severity: "warning",
      ...(change.lineId ? { lineId: change.lineId } : {}),
      ...(label ? { label } : {}),
      ...(list.length ? { start: Math.min(...list.map(({ clip }) => clip.startTime)), end: Math.max(...list.map(({ clip }) => clip.startTime + clip.duration)) } : {}),
      plan: "Not asked for.",
      cut: change.text,
      params: { ...(change.params ?? {}), changeKind: change.kind, status: change.status },
      signature: change.status,
      autoChangeId: change.id,
    });
  }

  // Questions from the build still on their recommended answer.
  for (const decision of [...decisions].sort((a, b) => (indexOf.get(a.lineId) ?? 1e9) - (indexOf.get(b.lineId) ?? 1e9))) {
    if (decision.answeredBy !== "default" || !lineIds.has(decision.lineId)) continue;
    const label = labelOf.get(decision.lineId)!;
    const list = tagged.get(decision.lineId) ?? [];
    const answer = decision.options.find((option) => option.id === decision.answer);
    items.push({
      id: `decision:${decision.id}`,
      kind: "decision",
      state: "open",
      severity: "warning",
      lineId: decision.lineId,
      label,
      plan: decision.question,
      cut: answer ? `${answer.label} (recommended, in use).` : "No answer yet.",
      params: { ...(decision.params ?? {}), line: label, decisionKind: decision.kind, answer: decision.answer ?? "" },
      ...(list.length ? { start: Math.min(...list.map(({ clip }) => clip.startTime)), end: Math.max(...list.map(({ clip }) => clip.startTime + clip.duration)) } : {}),
      signature: decision.answer ?? "",
      decisionId: decision.id,
      options: decision.options,
    });
  }
  return items;
}

/** Indexes (into `values`) of one longest strictly increasing run: the lines that are in the plan's order. */
function longestInOrder(values: readonly number[]): Set<number> {
  const n = values.length;
  const length = new Array<number>(n).fill(1);
  const previous = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < i; j += 1) {
      // Ties keep the earlier line in place, so the line that moved is the one reported.
      if (values[j] < values[i] && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
  }
  let best = -1;
  for (let i = 0; i < n; i += 1) if (best === -1 || length[i] > length[best]) best = i;
  const out = new Set<number>();
  for (let i = best; i >= 0; i = previous[i]) out.add(i);
  return out;
}

/** Each line's mark (✓ ! –), colour and stretch of the timeline, from the check's items. */
export function lineChecks(project: Project, plan: VideoPlan, items: readonly CheckItem[]): LineCheck[] {
  const labels = lineLabels(plan.lines);
  const tagged = taggedClips(project.timeline.tracks, new Set(plan.lines.map((line) => line.id)));
  return plan.lines.map((line, index) => {
    const mine = items.filter((item) => item.lineId === line.id && LINE_KINDS.has(item.kind) && item.state === "open");
    const list = tagged.get(line.id) ?? [];
    // With no clip of its own the line is missing only when the check says so: it may be a graphic, or said by a clip put in by hand.
    const mark: LineMark = !list.length ? (items.some((item) => item.lineId === line.id && item.kind === "missing") ? "none" : "match") : mine.length ? "differs" : "match";
    return {
      lineId: line.id,
      label: labels[index],
      mark,
      ...(mark === "differs" ? { severity: mine.some((item) => item.severity === "error") ? ("error" as const) : ("warning" as const) } : {}),
      ...(list.length
        ? { start: round(Math.min(...list.map(({ clip }) => clip.startTime)), 6), end: round(Math.max(...list.map(({ clip }) => clip.startTime + clip.duration)), 6) }
        : {}),
      clipIds: list.map(({ clip }) => clip.id),
    };
  });
}

export function summarizeCheck(lines: readonly LineCheck[], items: readonly CheckItem[]): CheckSummary {
  const open = items.filter((item) => item.state === "open");
  const matching = lines.filter((line) => line.mark === "match").length;
  return {
    lines: lines.length,
    matching,
    needLook: lines.length - matching,
    changes: open.filter((item) => item.kind === "auto-change").length,
    questions: open.filter((item) => item.kind === "decision").length,
    open: open.length,
  };
}

/** The check's one-line summary in English: "4 of 6 lines match. 2 need a look, and Cobble made 1 change you didn't ask for." */
export function checkSummaryText(summary: CheckSummary): string {
  if (summary.open === 0) return "Matches your plan.";
  const head = `${summary.matching} of ${summary.lines} ${summary.lines === 1 ? "line matches" : "lines match"}.`;
  const parts: string[] = [];
  if (summary.needLook) parts.push(`${summary.needLook} ${summary.needLook === 1 ? "needs" : "need"} a look`);
  if (summary.changes) parts.push(`Cobble made ${summary.changes} ${summary.changes === 1 ? "change" : "changes"} you didn't ask for`);
  if (summary.questions) parts.push(`${summary.questions} ${summary.questions === 1 ? "question is" : "questions are"} open`);
  if (!parts.length) return head;
  const joined = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
  return `${head} ${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
}

/** Everything a screen or the agent needs in one call. */
export function checkCut(
  project: Project,
  options: CheckOptions = {},
): { items: CheckItem[]; lines: LineCheck[]; summary: CheckSummary } | null {
  const state = project.videoPlan;
  if (!state) return null;
  const items = compareCutToPlan(project, state.plan, state.matches, state.decisions, state.autoChanges, options);
  const lines = lineChecks(project, state.plan, items);
  return { items, lines, summary: summarizeCheck(lines, items) };
}
