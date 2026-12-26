/**
 * The visual plan (prompt 31): for every line, what a viewer sees while it is said, decided before the cut is made. The
 * agent or the person's Claude proposes it from the shot log; this file checks it in code, and dress.ts builds it.
 * A picture belongs to words of the line, never to a second, so it lands on its word however fast the line is said.
 */
import { normaliseText, normaliseWords, wordSimilarity } from "../video-plan/plan-match-normalise";
import { PICTURE_LAYOUTS, type PlanLine } from "../video-plan/plan-types";
import { goodUntil, momentAt, type ShotLog, type ShotTrouble } from "./shot-log";
import { longestStill, TASTE, type TasteFor } from "./rules";
import type { ShotSize } from "./framing";

export interface PicturePart {
  /** The words of the line it is up for, exactly as they are in the plan. */
  readonly words: string;
  readonly mediaId: string;
  /** Seconds into that clip. */
  readonly at: number;
  /** What it shows and why it fits, in a few words. */
  readonly why?: string;
  /** The person asked for this one: it is built whatever the numbers say. */
  readonly asked?: boolean;
}
export interface LineVisual {
  readonly pictures: readonly PicturePart[];
  /** How close the speaker is framed where the face shows. */
  readonly framing?: ShotSize;
  /** A slow push towards the face: for the line that matters. */
  readonly push?: boolean;
  /** Stay on one still picture on purpose. */
  readonly held?: boolean;
  readonly by?: "cobble" | "claude" | "person";
}
export type VisualPlan = Readonly<Record<string, LineVisual>>;

/** Something worth filming or recording that no clip shows. */
export interface MissingPicture { readonly lineId: string; readonly what: string; readonly kind: "screen" | "clip"; /** The words it goes on; the whole line when left out. */ readonly words?: string }

export interface PhraseWord { readonly text: string; readonly start: number; readonly end: number }
/** Where a phrase is said among a line's words: the first and last word. A word heard slightly wrong still counts. */
export function findPhrase(words: readonly PhraseWord[], phrase: string): { first: number; last: number } | null {
  const said = normaliseWords(words);
  const want = normaliseText(phrase);
  if (!want.length || !said.length) return null;
  let best: { first: number; last: number; score: number } | null = null;
  for (let i = 0; i < said.length; i += 1) {
    let score = 0, last = i;
    for (let k = 0; k < want.length && i + k < said.length; k += 1) if (wordSimilarity(said[i + k].norm, want[k], 4, 0.72, 0.9) > 0) { score += 1; last = i + k; }
    if (score && (!best || score > best.score)) best = { first: said[i].from, last: said[last].to, score };
  }
  return best && best.score / want.length >= 0.6 ? { first: best.first, last: best.last } : null;
}

export interface VisualFacts {
  readonly lines: readonly PlanLine[];
  /** Each line's words with the seconds they will be said at, from the start of the line. Estimated when there is no clip yet. */
  readonly words: Readonly<Record<string, readonly PhraseWord[]>>;
  readonly shots: Readonly<Record<string, ShotLog>>;
  /** Clips where somebody talks to the camera. */
  readonly talking: ReadonlySet<string>;
  readonly style?: TasteFor;
  /** What is wrong with each line's own shot of the speaker, when something is. */
  readonly trouble?: Readonly<Record<string, readonly ShotTrouble[]>>;
}
export interface VisualProblem {
  readonly lineId?: string;
  readonly kind: "no-clip" | "past-end" | "words" | "short" | "talking" | "trouble" | "twice" | "still" | "little" | "much" | "not-wanted" | "unseen" | "bare" | "reads" | "tight";
  /** In plain words, for whoever made the plan. */
  readonly text: string;
  /** It can't be built like this; the rest are advice. */
  readonly stops?: boolean;
}

/** The numbers in some words, "a thousand" and "1,000" alike. */
const numbersIn = (text = ""): string[] => normaliseText(text).filter((word) => /^\d+(\.\d+)?$/.test(word));
const secs = (value: number) => `${Math.round(value * 10) / 10} s`;

/** Checks a visual plan against the clips there are and Cobble's taste, before a cut is made. */
export function checkVisuals(plan: VisualPlan, facts: VisualFacts): VisualProblem[] {
  const { style = {} } = facts;
  const out: VisualProblem[] = [];
  const used: Array<{ mediaId: string; from: number; to: number; line: number; until: number }> = [];
  /** The second of the video a word is said at. */
  const starts: number[] = [];
  const saidFrom = (line: PlanLine, index: number, second: number) => (starts[index] ?? 0) + second - (facts.words[line.id]?.[0]?.start ?? 0);
  let covered = 0, total = 0, unseen = 0;
  const everywhere = new Set(facts.lines.flatMap((line) => numbersIn(line.text)));
  /** Their own rhythm is quicker than one picture a line. */
  const quick = style.stillShot !== undefined && style.stillShot < TASTE.stillShot;
  const footage = Object.values(facts.shots).some((log) => !facts.talking.has(log.mediaId) && log.moments.some((moment) => !moment.trouble?.length && !moment.speaker));
  facts.lines.forEach((line, index) => {
    const words = facts.words[line.id] ?? [];
    const length = words.length ? words[words.length - 1].end - words[0].start : 0;
    starts[index] = total;
    total += length;
    const visual = plan[line.id];
    const name = `Line ${index + 1}`;
    const bad = facts.trouble?.[line.id]?.filter((trouble) => trouble !== "shaky") ?? [];
    const orFace = bad.length ? "" : ", or the face";
    let hidden = 0, shown = 0;
    const cover: Array<[number, number]> = [];
    for (const part of visual?.pictures ?? []) {
      const add = (kind: VisualProblem["kind"], text: string, stops = true) => out.push({ lineId: line.id, kind, text: `${name}: ${text}`, ...(stops ? { stops: true } : {}) });
      const log = facts.shots[part.mediaId];
      if (style.noBroll && !part.asked) { add("not-wanted", "they want to be on screen the whole time, so leave the picture out."); continue; }
      if (!log) { add("no-clip", `there is no clip ${part.mediaId}. Take one from the shot log.`); continue; }
      const said = findPhrase(words, part.words);
      if (!said) { add("words", `“${part.words}” isn't in the line. Use its exact words.`); continue; }
      const long = words[said.last].end - words[said.first].start;
      const need = Math.max(long, TASTE.brollSeconds);
      if (!log.still && part.at + Math.min(need, TASTE.brollSeconds) > log.seconds + 0.05) { add("past-end", `${log.name} ends at ${secs(log.seconds)}, before ${secs(part.at)} plus the ${secs(need)} it is up for.`); continue; }
      if (length < TASTE.brollSeconds) add("short", `the whole line is only ${secs(length)}, too short for a picture of ${TASTE.brollSeconds} s.`, false);
      const moment = momentAt(log, part.at);
      if (!part.asked && (moment?.speaker || (facts.talking.has(part.mediaId) && moment?.speaker !== false))) add("talking", `${log.name} shows somebody talking to the camera there. Their mouth would say other words.`);
      if (!part.asked && moment?.trouble?.some((trouble) => trouble !== "no-face")) add("trouble", `${log.name} at ${secs(part.at)} is ${moment.trouble.filter((trouble) => trouble !== "no-face").join(" and ")}. Use a better one${orFace}.`);
      // A number to read that isn't the one being said: two numbers at once, or the point given away.
      const numbers = numbersIn(moment?.words);
      const here = numbersIn(words.slice(said.first, said.last + 1).map((word) => word.text).join(" "));
      if (!part.asked && numbers.length && !numbers.some((one) => here.includes(one)) && (here.length || numbers.some((one) => everywhere.has(one)))) add("reads", `${log.name} at ${secs(part.at)} reads “${moment!.words}”, and that isn't the number being said. Take another picture${orFace}.`);
      const last = used[used.length - 1];
      // The same clip again with nothing between is the same picture going on: no cut anybody sees.
      const lastMoment = last?.mediaId === part.mediaId ? momentAt(log, last.from) : undefined;
      // Another moment of it from the same distance is the same picture with a jump in it.
      const goesOn = last?.mediaId === part.mediaId && !log.still && (lastMoment === moment || lastMoment?.size === moment?.size) && last.until >= saidFrom(line, index, words[said.first].start) - TASTE.brollSeconds * 0.5;
      if (goesOn) add("twice", `${log.name} is up right before this already, so it looks like one long shot. Take another clip${orFace}.`, false);
      const twice = !goesOn && used.find((item) => item.mediaId === part.mediaId && !log.still && Math.min(item.to, part.at + need) - Math.max(item.from, part.at) > 0.2);
      if (twice) add("twice", `line ${twice.line} already shows that part of ${log.name}. Take another moment.`, false);
      used.push({ mediaId: part.mediaId, from: part.at, to: part.at + need, line: index + 1, until: saidFrom(line, index, words[said.first].start) + need });
      shown += Math.min(need, log.still ? need : Math.max(0, goodUntil(log, part.at) - part.at));
      cover.push([words[said.first].start, Math.max(words[said.last].end, words[said.first].start + TASTE.brollSeconds)]);
      hidden += Math.min(need, length);
    }
    // Two pictures nearer than one of them needs: the second is left out when the cut is made.
    const spots = (visual?.pictures ?? []).flatMap((part) => { const said = findPhrase(words, part.words); return said ? [{ part, at: words[said.first].start }] : []; }).sort((a, b) => a.at - b.at);
    const end = words[words.length - 1]?.end ?? 0;
    const tight = spots.length > 1 ? spots.find((spot, i) => (spots[i + 1]?.at ?? end) - (i ? spot.at : words[0].start) < TASTE.brollSeconds - 0.15) : undefined;
    if (tight) out.push({ lineId: line.id, kind: "tight", text: `${name}: the picture on “${tight.part.words}” would be up for ${secs((spots[spots.indexOf(tight) + 1]?.at ?? end) - (spots[0] === tight ? words[0].start : tight.at))} before the next one or the end of the line, and it needs ${TASTE.brollSeconds} s. Give it more of the line's words, and leave out the one that fits less.` });
    covered += Math.min(hidden, length);
    if (bad.length) unseen += length;
    if (bad.length && footage && !style.noBroll && length >= 0.8 && hidden < length * 0.5) out.push({ lineId: line.id, kind: "unseen", text: `${name}: nobody can see the speaker in it (${bad.join(", ")}). Put a picture on most of it: whatever in the log comes nearest to its words, or to what the video is about.` });
    if (PICTURE_LAYOUTS.has(line.layout) && line.layout !== "face-top-screen-bottom" && footage && !style.noBroll && visual?.pictures.length && Math.min(hidden, shown) < length - 0.8) {
      out.push({ lineId: line.id, kind: "bare", text: `${name}: it shows a picture on all its words, ${secs(length)}, and yours last ${secs(Math.min(hidden, shown))}. Give it another one for the rest, or a longer moment.` });
    }
    if (length && !visual?.held && !visual?.push && (style.noPush || quick)) {
      const edges = [words[0].start, ...cover.flat().sort((a, b) => a - b), words[words.length - 1].end];
      const longest = Math.max(...edges.slice(1).map((edge, i) => edge - edges[i]));
      if (longest > longestStill(style) + 0.25 && facts.talking.size) out.push({ lineId: line.id, kind: "still", text: `${name}: one shot for ${secs(longest)}. ${quick && visual?.pictures.length ? "They like it to change more often: give it two or three different pictures, each on its own words." : "Show something on part of it."}` });
    }
  });
  if (total > 6 && footage && !style.noBroll) {
    const share = covered / total;
    // Lines nobody can see the speaker in are covered anyway; who likes a lot of it gets it on the others too.
    const least = style.broll === undefined ? TASTE.broll.least : style.broll < TASTE.broll.most ? style.broll * 0.6 : Math.max(style.broll * 0.6, Math.min(0.9, unseen / total + (1 - unseen / total) * style.broll * 0.7));
    // A line whose speaker can't be seen is better covered, however many there are.
    const most = (style.broll ?? 0) >= TASTE.broll.most ? 1 : Math.max(style.broll !== undefined ? Math.max(style.broll * 1.6, style.broll + 0.15) : TASTE.broll.most, Math.min(0.85, unseen / total + 0.25));
    if (share < least) out.push({ kind: "little", text: `Pictures cover ${Math.round(share * 100)}% of the video. With this footage about ${Math.round(Math.max(style.broll ?? TASTE.broll.good, least) * 100)}% is right. Show what is being said on one more line.` });
    else if (share > most) out.push({ kind: "much", text: `Pictures cover ${Math.round(share * 100)}% of the video, so the speaker is hardly seen. Take one away.` });
  }
  return out;
}

/**
 * A line nobody can see the speaker in and nothing is shown on, after all the asking: something from the rest of the
 * video goes there, another clip than the ones beside it. A hidden face with a picture beats half a face.
 */
export function coverUnseen(plan: VisualPlan, facts: VisualFacts): VisualPlan {
  if (facts.style?.noBroll) return plan;
  const out: Record<string, LineVisual> = { ...plan };
  facts.lines.forEach((line, index) => {
    const words = facts.words[line.id] ?? [], own = out[line.id];
    const length = words.length ? words[words.length - 1].end - words[0].start : 0;
    const bad = facts.trouble?.[line.id]?.some((trouble) => trouble !== "shaky");
    if (!bad || length < 0.8 || own?.pictures.length || own?.by === "person") return;
    const beside = new Set([out[facts.lines[index - 1]?.id]?.pictures.at(-1)?.mediaId, out[facts.lines[index + 1]?.id]?.pictures[0]?.mediaId]);
    const used = Object.values(out).flatMap((visual) => visual.pictures);
    const need = Math.max(length, TASTE.brollSeconds);
    const free = Object.values(facts.shots).flatMap((log) => (facts.talking.has(log.mediaId) || beside.has(log.mediaId) ? [] : log.moments.flatMap((moment) => {
      if (moment.trouble?.length || moment.speaker || !moment.shows) return [];
      const taken = used.filter((part) => part.mediaId === log.mediaId).map((part) => part.at);
      const at = [moment.seenAt ?? moment.start, moment.start, ...taken.map((from) => from + need + 1.5)].find((from) => from >= moment.start && from + need <= moment.end + 0.01 && taken.every((other) => Math.abs(other - from) >= need));
      const part: PicturePart = { words: words.map((word) => word.text).join(" "), mediaId: log.mediaId, at: at ?? 0 };
      if (at === undefined || checkVisuals({ [line.id]: { pictures: [part] } }, facts).some((problem) => problem.lineId === line.id && problem.stops)) return [];
      return [{ part, worth: (taken.length ? 2 : 0) + (moment.head ? 1 : 0) }];
    })));
    const best = free.sort((a, b) => b.worth - a.worth)[0];
    if (best) out[line.id] = { ...own, by: own?.by ?? "cobble", pictures: [best.part] };
  });
  return out;
}

/** The plan without what can't be built. */
export function buildableVisuals(plan: VisualPlan, facts: VisualFacts): VisualPlan {
  return Object.fromEntries(Object.entries(plan).map(([lineId, visual]) => [lineId, {
    ...visual,
    pictures: visual.pictures.filter((part) => !checkVisuals({ [lineId]: { pictures: [part] } }, facts).some((problem) => problem.lineId === lineId && problem.stops)),
  }]));
}
