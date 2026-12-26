/**
 * The rows under Home's box (prompt 30): at most three questions to the person, each the start of a video. They come from
 * Cobble's ideas, from what the person told it, and from its own open questions. `dealRows` decides which, from facts;
 * the rest is what a person does with one: answer it, say not this one, or ask for new ones. Rows only change when the
 * person asks for it, so nobody taps a row that has just become another one.
 */
import { create } from "zustand";
import { compareWithUsual, type BuddyReel, type SavedCreator } from "@openreel/agent-bridge/buddy-types";
import { problemWords } from "../plain-errors";
import { useInstagramStore } from "../../stores/instagram-store";
import { creatorReels, markOwn } from "./buddy-api";
import { canTalk, inspirationOf, ROW_RULE, talkRun } from "./buddy-run";
import { notForMe } from "./idea-actions";
import { SAYS_THINGS, allIdeas, laterIdea, waitingIdeas, type Idea, type IdeaSource } from "./ideas";
import { readKnown, type KnownLine } from "./knows";
import { OPEN_QUESTIONS, type RowMark } from "./open-questions";
import { sameQuestion, shapeProblem } from "./row-check";
import { firstNameIn, sensitiveKind } from "./sensitive";
import { sourceText } from "./sources";
import { allWords, fold } from "./words";

export const ROWS = 3;

/** Where a row came from, for its quiet words on the right. */
export type RowFrom = { kind: "reel"; handle: string; thumb?: string } | { kind: "person" } | { kind: "said" } | { kind: "video" } | { kind: "viewers"; handle: string } | { kind: "web"; host: string } | { kind: "saved" } | null;

export interface Row {
  key: string;
  question: string;
  taps: string[];
  from: RowFrom;
  mark: RowMark;
  /** It starts from something they said or made. */
  life: boolean;
  /** Cobble's own words, which screens translate. */
  own?: boolean;
  /** The fact it stands on, in words, for the line under the box. */
  because?: string;
  idea?: Idea;
  /** “Is @x you?”: the answer settles the account, it starts no video. */
  you?: string;
}

/** Their own account saved as a creator: the handle or its name holds their name. */
export function looksLikeThem(creator: Pick<SavedCreator, "handle" | "name">, name: string, myHandle = ""): boolean {
  if (myHandle && creator.handle === myHandle.toLowerCase()) return true;
  const mine = fold(name).split(" ").filter((part) => part.length >= 3);
  if (!mine.length) return false;
  const words = allWords(creator.name);
  return words.some((word) => mine.includes(word)) || mine.some((part) => creator.handle.replace(/[._\d]/g, "").startsWith(part) || (part.length >= 5 && creator.handle.includes(part)));
}

function fromIdea(idea: Idea): Row | null {
  if (!idea.ask || idea.ask.answered || idea.ask.skipped || shapeProblem(idea.ask.question)) return null;
  const [first] = idea.sources;
  const life = idea.sources.some((source) => source.kind === "memory" || source.kind === "video");
  const theirs = idea.sources.find((source) => source.kind === "memory" || source.kind === "video");
  return { key: idea.id, question: idea.ask.question, taps: idea.ask.answers, from: fromSource(first, idea.ask.question), mark: "chat", life, idea, ...(theirs ? { because: sourceText(theirs) } : {}) };
}
function fromSource(source: IdeaSource, question: string): RowFrom {
  switch (source.kind) {
    case "reel": return { kind: "reel", handle: source.handle, thumb: inspirationOf(source.id)?.source?.thumb };
    case "questions": return { kind: "viewers", handle: source.handle };
    case "web": return { kind: "web", host: source.host };
    case "video": return { kind: "video" };
    case "memory": { const name = firstNameIn(source.text); return name && allWords(question).includes(fold(name)) ? { kind: "person" } : { kind: "said" }; }
  }
}

/** “You left your job in March” → “you left your job”: something they did, short enough to ask about. */
function whatTheyDid(text: string): string | null {
  const did = /^you (?:left|quit|shipped|launched|released|built|moved|started|finished|lost|won|sold|met|made|broke|fixed|hired|deleted|rewrote|cancelled)\b[^,.;:!?]*/i.exec(text.trim())?.[0]
    .replace(/\s+(?:in|on|at|last|this|around|by|since|over|for|yesterday|today)\b.*$/i, "").trim();
  return did && did.split(/\s+/).length >= 3 && did.split(/\s+/).length <= 5 ? did.charAt(0).toLowerCase() + did.slice(1) : null;
}

/** Questions Cobble can ask by itself from what it knows, before any idea is made: about someone they named, or a video they made. */
export function lifeRows(lines: readonly KnownLine[], t: (source: string, vars?: Record<string, string>) => string = plain): Row[] {
  const rows: Row[] = [];
  for (const line of lines) {
    if (line.kind === "life") {
      const name = firstNameIn(line.said ?? line.text) ?? firstNameIn(line.text);
      if (sensitiveKind(line.text)) continue;
      const because = sourceText({ kind: "memory", id: line.id, text: line.text, at: line.at });
      if (!name) {
        const did = whatTheyDid(line.text);
        if (did) rows.push({ key: `since:${line.id}`, question: t("What changed after {what}?", { what: did }), taps: [], from: { kind: "said" }, mark: "chat", life: true, own: true, because });
        continue;
      }
      const question = t("What did {name} say this time?", { name });
      // Only of somebody who says things: “Carl keeps writing to you”.
      const says = SAYS_THINGS.test(`${line.text} ${line.said ?? ""}`);
      rows.push({ key: `said:${line.id}`, question: says ? question : t("What's new with {name}?", { name }), taps: [], from: { kind: "person" }, mark: "chat", life: true, own: true, because });
      rows.push({ key: `show:${line.id}`, question: t("What would you show {name} first?", { name }), taps: [], from: { kind: "person" }, mark: "eye", life: true, own: true, because });
    } else if (line.kind === "video" && line.from && line.from.split(" ").length <= 4) {
      const question = t("What happened after “{name}”?", { name: line.from });
      if (question.split(" ").length <= 8) rows.push({ key: `after:${line.id}`, question, taps: [], from: { kind: "video" }, mark: "eye", life: true, own: true });
    }
  }
  const seen = new Set<string>();
  return rows.filter((row) => !seen.has(fold(row.question)) && seen.add(fold(row.question)));
}
const plain = (source: string, vars?: Record<string, string>) => source.replace(/\{(\w+)\}/g, (_, key: string) => vars?.[key] ?? "");

export interface DealFacts {
  ideas: readonly Idea[];
  lines: readonly KnownLine[];
  creators: readonly SavedCreator[];
  name: string;
  myHandle: string;
  /** Rows they said no to: never again. */
  gone: readonly string[];
  /** When a row was last on Home, by key. */
  shown: Readonly<Record<string, number>>;
  /** When one was answered. */
  answered: Readonly<Record<string, number>>;
  now: number;
  t?: (source: string, vars?: Record<string, string>) => string;
}
const WEEK = 7 * 86_400_000;

/** Every row that could stand on Home now, the best first. */
export function pool(facts: DealFacts): Row[] {
  const t = facts.t ?? plain;
  const you = facts.creators.find((creator) => creator.own === undefined && looksLikeThem(creator, facts.name, facts.myHandle));
  const rows: Row[] = [
    ...(you ? [{ key: `you:${you.handle}`, question: t("Is @{handle} you?", { handle: you.handle }), taps: ["Yes", "No"], from: { kind: "saved" } as const, mark: "person" as const, life: false, own: true, you: you.handle }] : []),
    ...waitingIdeas(facts.ideas, facts.now, Infinity).flatMap((idea) => fromIdea(idea) ?? []),
    ...lifeRows(facts.lines, t),
    ...OPEN_QUESTIONS.map((open): Row => ({ key: `open:${open.id}`, question: t(open.question), taps: open.taps ?? [], from: null, mark: open.mark, life: false, own: true })),
  ];
  return rows.filter((row) => !facts.gone.includes(row.key) && !(facts.answered[row.key] && facts.now - facts.answered[row.key] < WEEK));
}

/**
 * Up to `count` rows: ones that haven't been on Home before the ones that have, then Cobble's ideas, then their life, then
 * the open questions. One of them starts from their own life whenever Cobble knows something. No two ask the same.
 */
export function dealRows(facts: DealFacts, count = ROWS, beside: readonly Row[] = []): Row[] {
  const all = pool(facts);
  const rank = new Map(all.map((row, index) => [row.key, index]));
  // An open question counts as asked when an idea that is gone by now asked the same.
  const asked = new Map(all.map((row) => [row.key, Math.max(facts.shown[row.key] ?? 0, ...(row.idea ? [] : facts.ideas).map((idea) => (facts.shown[idea.id] && idea.ask && sameQuestion(idea.ask.question, row.question) ? facts.shown[idea.id] : 0)))]));
  const order = [...all].sort((a, b) => asked.get(a.key)! - asked.get(b.key)! || rank.get(a.key)! - rank.get(b.key)!);
  // One idea at least a time, however often the open ones were seen; two rows of Cobble's own about their life would be a lot.
  const taken: Row[] = [];
  const free = (row: Row) => ![...taken, ...beside].some((other) => other.key === row.key || sameQuestion(other.question, row.question));
  const take = (row: Row | undefined) => { if (row && taken.length < count && free(row)) taken.push(row); };
  take(order.find((row) => row.you));
  for (const row of order) if (row.idea) take(row);
  if (![...taken, ...beside].some((row) => row.life)) {
    const life = order.find((row) => row.life && !row.idea && free(row));
    if (life && taken.length >= count) taken.pop();
    take(life);
  }
  for (const row of order) if (!row.life && !row.you && !row.idea) take(row);
  for (const row of order) take(row);
  return taken;
}

const KEY = "cobble-rows";
interface Kept { gone: string[]; shown: Record<string, number>; answered: Record<string, number>; dealt: string[] }
const none = (): Kept => ({ gone: [], shown: {}, answered: {}, dealt: [] });
export function readRows(): Kept {
  try { return { ...none(), ...(JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null) }; } catch { return none(); }
}
function keep(change: (kept: Kept) => Partial<Kept>): void {
  const before = readRows();
  try { localStorage.setItem(KEY, JSON.stringify({ ...before, ...change(before) })); } catch { /* asked again next time */ }
}
export const noteDealt = (rows: readonly Row[]): void => keep(() => ({ dealt: rows.map((row) => row.key) }));
/** They were on Home and are making room. */
export const noteShown = (rows: readonly Row[], now = Date.now()): void => keep((kept) => ({ shown: { ...kept.shown, ...Object.fromEntries(rows.map((row) => [row.key, now])) } }));
export const noteAnswered = (row: Row, now = Date.now()): void => keep((kept) => ({ answered: { ...kept.answered, [row.key]: now } }));

interface RowRun {
  /** More are being thought of now. */
  thinking: boolean;
  /** Why the last try gave none, in plain words. */
  problem: string;
}
export const useRowRun = create<RowRun>(() => ({ thinking: false, problem: "" }));

export function forgetRows(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
  useRowRun.setState({ thinking: false, problem: "" });
}

/** ✕, “Not this one”: gone for good, and the next ideas are told. */
export function notThisOne(row: Row): void {
  keep((kept) => ({ gone: [...kept.gone, row.key].slice(-300) }));
  if (row.idea) notForMe(row.idea.id);
  if (row.you) void markOwn(row.you, false);
}

export async function settleYou(handle: string, yes: boolean): Promise<string> {
  await markOwn(handle, yes);
  if (yes) useInstagramStore.getState().setMyHandle(handle);
  return yes ? "Then those are your videos. I won't copy them." : "Okay, a creator you like.";
}

/** What Claude is told when they ask for new ones. Everything in it is a fact Cobble has, with its id; a creator's own words are not in it. */
export function rowsPrompt(lines: readonly KnownLine[], reels: readonly BuddyReel[], ideas: readonly Idea[], asked: readonly string[] = []): string {
  const said = lines.filter((line) => line.kind === "life").slice(0, 12);
  const likes = lines.filter((line) => line.kind === "preference" && !line.text.startsWith("Not for you:")).slice(0, 5);
  const videos = lines.filter((line) => line.kind === "video").slice(0, 5);
  const found = reels.filter((reel) => reel.opened).sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)).map((reel) => ({ reel, breakdown: inspirationOf(reel.code)?.breakdown })).filter((one) => one.breakdown || one.reel.questions.length).slice(0, 4);
  const words = (idea: Idea) => `“${idea.ask?.question ?? idea.idea}”`;
  const no = ideas.filter((idea) => idea.state === "dismissed").slice(-10).map(words);
  const had = ideas.filter((idea) => idea.state !== "dismissed").slice(-12).map(words);
  return [
    `Today is ${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date())}. They asked for new questions on Home. Give three.`,
    ["Everything you know about them:",
      ...said.map((line) => `- memory ${line.id}: ${line.question ? `asked “${line.question}”, they said “${line.said}”` : line.text}`),
      ...videos.map((line) => `- video ${line.id.replace(/^video:/, "")}: ${line.text.slice(0, 200)}`),
      ...likes.map((line) => `- how they like things, memory ${line.id}: ${line.text}`)].join("\n"),
    found.length ? ["Reels from creators they saved, for structure only:", ...found.map(({ reel, breakdown }) => {
      const better = compareWithUsual(reel, reels);
      return `- reel ${reel.code} by @${reel.handle}: ${breakdown ? `${breakdown.format}; opens: ${breakdown.hook}; ${breakdown.pace}` : "not read"}${better && better.times >= 1.2 ? `; ${Math.round(better.times)}× their usual ${better.metric}` : ""}${reel.questions.length ? `; viewers asked ${reel.questions.slice(0, 4).map((q) => `${q.id} “${q.text.slice(0, 120)}”`).join("; ")}` : ""}`;
    })].join("\n") : "",
    no.length ? `They said no to these, so nothing like: ${no.join("; ")}.` : "",
    had.length || asked.length ? `Already asked, so not again: ${[...had, ...asked.map((question) => `“${question}”`)].join("; ")}.` : "",
    ROW_RULE,
    "Call ideas with action add once, with all three. If one is refused, fix that one and add it once more. Don't call memory_read: this is all of it. Then end with “Done.”",
  ].filter(Boolean).join("\n\n");
}

/**
 * “New ones”: the ones that stood there make room at once for others Cobble has, and when it knows something to ask
 * about, the person's own Claude thinks of more. Those wait until the next time the rows are dealt.
 */
export async function moreRows(shown: readonly Row[]): Promise<void> {
  noteShown(shown);
  for (const row of shown) if (row.idea) laterIdea(row.idea.id);
  useRowRun.setState({ problem: "" });
  // Some they haven't seen are there already: those first.
  if (useRowRun.getState().thinking || canTalk() !== "ready" || waitingIdeas().length) return;
  useRowRun.setState({ thinking: true });
  try {
    const lines = await readKnown();
    const reels = creatorReels();
    if (!lines.some((line) => line.kind === "life" || line.kind === "video") && !reels.some((reel) => reel.opened)) return;
    const before = new Set(allIdeas().map((idea) => idea.id));
    const outcome = await talkRun(rowsPrompt(lines, reels, allIdeas(), shown.filter((row) => !row.idea).map((row) => row.question)));
    if (allIdeas().some((idea) => !before.has(idea.id)) || outcome.ok || outcome.stopped) return;
    useRowRun.setState({ problem: outcome.problem && outcome.problem.kind !== "unknown" ? problemWords(outcome.problem) : "I got stuck on that." });
  } finally {
    useRowRun.setState({ thinking: false });
  }
}
