/**
 * The back and forth with Cobble on Home (prompt 28): one short thing at a time. `beatFor` decides what Cobble says
 * now, from facts; the actions are what a person can say back: more like that, not that, an answer, their own words,
 * plan it. Every idea still goes through checkIdea, and what Cobble says about them is checked here (`safeReply`).
 */
import { create } from "zustand";
import { compareWithUsual, type BuddyReel, type SavedCreator } from "@openreel/agent-bridge/buddy-types";
import { problemWords } from "../plain-errors";
import { dayKey } from "../posted";
import { useProfileStore } from "../../stores/profile-store";
import { useInstagramStore } from "../../stores/instagram-store";
import { creatorReels, isSaved, markOwn, saveCreator, useBuddy } from "./buddy-api";
import { canTalk, inspirationOf, talkRun } from "./buddy-run";
import { answerAsk, keepAnswer, notForMe, planIdea } from "./idea-actions";
import { allIdeas, claimsAbout, DOES_WELL, ideaById, laterIdea, SHAPE, skipIdeaAsk, waitingIdeas, type Idea } from "./ideas";
import { readKnown, type KnownLine } from "./knows";
import { saveLine } from "./memory";
import type { Nudge } from "./nudge";
import { sensitiveKind } from "./sensitive";
import { sourceText } from "./sources";
import { noteTheirWords } from "./their-words";
import { allWords, contentWords, fold, isNonAnswer, numbersIn } from "./words";

/** The most words in one message (docs/design V12). */
export const MESSAGE_WORDS = 20;

export interface Opener { id: string; question: string; answers: string[] }
/** With nothing known, Cobble opens with one of these: easy to answer in a tap, and every answer is a video. */
export const OPENERS: readonly Opener[] = [
  { id: "today", question: "What did you spend today on?", answers: ["Building it", "Talking to people", "Fixing something"] },
  { id: "wrong", question: "What went wrong this week?", answers: ["Something broke", "A bad call", "Nobody came"] },
  { id: "asked", question: "What do people keep asking you?", answers: ["How it works", "Why I'm doing it", "What it costs"] },
];

/** What Cobble says now: one thing. */
export type Beat =
  | { kind: "thinking" }
  | { kind: "is-you"; handle: string }
  | { kind: "ask"; question: string; answers: string[]; ideaId?: string; opener?: string }
  | { kind: "idea"; idea: Idea }
  | { kind: "nudge"; nudge: Nudge }
  | { kind: "connect" }
  | { kind: "again" }
  /** Nothing to say. `known`: there is something to make an idea from. */
  | { kind: "rest"; known: boolean };

export interface TalkFacts {
  thinking: boolean;
  creators: readonly SavedCreator[];
  name: string;
  myHandle: string;
  ideas: readonly Idea[];
  /** The idea whose tiny question is being asked, after "Plan it". */
  asking: string | null;
  /** How much is known about them: things they said and videos they made. */
  known: number;
  /** Openers answered, or skipped today. */
  opened: readonly string[];
  /** They asked for a question themselves. */
  askMe: boolean;
  nudge: Nudge | null;
  agent: "ready" | "busy" | "away";
  /** The last turn failed. */
  failed: boolean;
  /** "Not that" twice running: Cobble offers nothing more until it is asked. */
  enough?: boolean;
}

/** Their own account saved as a creator: the handle or its name holds their name. */
export function looksLikeThem(creator: Pick<SavedCreator, "handle" | "name">, name: string, myHandle = ""): boolean {
  if (myHandle && creator.handle === myHandle.toLowerCase()) return true;
  const mine = fold(name).split(" ").filter((part) => part.length >= 3);
  if (!mine.length) return false;
  const words = allWords(creator.name);
  return words.some((word) => mine.includes(word)) || mine.some((part) => creator.handle.replace(/[._\d]/g, "").startsWith(part) || (part.length >= 5 && creator.handle.includes(part)));
}

export function beatFor(facts: TalkFacts): Beat {
  if (facts.thinking) return { kind: "thinking" };
  if (facts.failed) return { kind: "again" };
  const you = facts.creators.find((creator) => creator.own === undefined && looksLikeThem(creator, facts.name, facts.myHandle));
  if (you) return { kind: "is-you", handle: you.handle };
  const asking = facts.asking ? facts.ideas.find((idea) => idea.id === facts.asking) : undefined;
  if (asking?.ask && !asking.ask.answered && !asking.ask.skipped) return { kind: "ask", question: asking.ask.question, answers: asking.ask.answers, ideaId: asking.id };
  if (facts.enough && !facts.askMe) return { kind: "rest", known: true };
  const [idea] = facts.ideas;
  if (idea) return { kind: "idea", idea };
  const opener = OPENERS.find((one) => !facts.opened.includes(one.id));
  if (opener && (facts.askMe || (!facts.known && !facts.opened.length))) return { kind: "ask", question: opener.question, answers: opener.answers, opener: opener.id };
  if (facts.nudge) return { kind: "nudge", nudge: facts.nudge };
  if (facts.known && facts.agent === "away") return { kind: "connect" };
  return { kind: "rest", known: facts.known > 0 };
}

const KEY = "cobble-talk";
interface Kept { /** Openers answered: not asked again. */ answered: string[]; /** Skipped: not asked again that day. */ skipped: string[]; day: string }
function kept(): Kept {
  const day = dayKey(Date.now());
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    return { answered: value?.answered ?? [], skipped: value?.day === day ? value.skipped ?? [] : [], day };
  } catch { return { answered: [], skipped: [], day }; }
}
const keep = (value: Kept) => { try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* asked again next time */ } };

export interface Turn { who: "you" | "cobble"; text: string; at: number }

interface Talk {
  /** What was said since Home opened. Not kept: Home starts fresh. */
  turns: Turn[];
  /** Cobble's own few words about what they just said, above the beat. */
  reply: string;
  asking: string | null;
  askMe: boolean;
  opened: string[];
  thinking: boolean;
  failed: (() => Promise<void>) | null;
  /** Why it failed, in plain words; "" when there is nothing more to say than that it did. */
  why?: string;
  /** How many ideas in a row they said no to. */
  noes: number;
}
export const useTalk = create<Talk>(() => ({ turns: [], reply: "", asking: null, askMe: false, opened: [...kept().answered, ...kept().skipped], thinking: false, failed: null, noes: 0 }));

const say = (who: Turn["who"], text: string) => { if (text) useTalk.setState((state) => ({ turns: [...state.turns, { who, text, at: Date.now() }].slice(-40) })); };
const reply = (text: string) => { useTalk.setState({ reply: text }); say("cobble", text); };
/** Something they said ends what stood there. */
const heardThem = (text: string) => { useTalk.setState((state) => ({ reply: "", failed: null, noes: text === "Not that" ? state.noes + 1 : 0 })); say("you", text); };

export function forgetTalk(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
  useTalk.setState({ turns: [], reply: "", asking: null, askMe: false, opened: [], thinking: false, failed: null, noes: 0 });
}

/** What Cobble writes back, when it is short and says nothing about them that they didn't say. Otherwise nothing. */
export function safeReply(text: string, lines: readonly KnownLine[], said = ""): string {
  const first = text.replace(/\s+/g, " ").replace(/\s*[—–]\s*/g, ", ").replace(/!/g, ".").trim();
  const short = allWords(first).length <= MESSAGE_WORDS ? first : first.match(/^[^.?]+[.?]/)?.[0] ?? "";
  if (!short || allWords(short).length > MESSAGE_WORDS || /[{}<>_]|\bideas? tool\b|\bsource/i.test(short)) return "";
  const known = `${lines.map((line) => `${line.text} ${line.said ?? ""}`).join(" ")} ${said}`;
  const words = new Set(contentWords(known).concat(allWords(known)));
  if (claimsAbout(short).some((verb) => !words.has(verb))) return "";
  const numbers = new Set(numbersIn(known, true));
  if (numbersIn(short.replace(SHAPE, " ")).some((n) => !numbers.has(n))) return "";
  return DOES_WELL.test(fold(short)) ? "" : short;
}

type Ask =
  | { kind: "more"; idea: Idea }
  | { kind: "not"; idea: Idea }
  | { kind: "answer"; question: string; answer: string }
  | { kind: "typed"; text: string; about?: Idea }
  | { kind: "any"; reel?: BuddyReel };

/** What the turn is told. Everything in it is a fact Cobble has, with its id; a creator's own words are not in it. */
export function talkPrompt(ask: Ask, lines: readonly KnownLine[], reels: readonly BuddyReel[], ideas: readonly Idea[], turns: readonly Turn[] = []): string {
  const said = lines.filter((line) => line.kind === "life").slice(0, 12);
  const likes = lines.filter((line) => line.kind === "preference" && !line.text.startsWith("Not for you:")).slice(0, 5);
  const videos = lines.filter((line) => line.kind === "video").slice(0, 5);
  const found = reels.filter((reel) => reel.opened).sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)).map((reel) => ({ reel, breakdown: inspirationOf(reel.code)?.breakdown })).filter((one) => one.breakdown || one.reel.questions.length).slice(0, 4);
  const about = (idea: Idea) => `“${idea.idea}” (from: ${idea.sources.map((source) => `${source.kind} ${source.id}: ${sourceText(source)}`).join("; ")}${idea.ask?.answered ? `; they answered “${idea.ask.question}” with “${idea.ask.answered}”` : ""})`;
  const told: Record<Ask["kind"], () => string> = {
    more: () => `They like this idea and said “more like that”: ${about((ask as { idea: Idea }).idea)}. Give one more in the same spirit that is not the same video.`,
    not: () => `They said “not that” to: ${about((ask as { idea: Idea }).idea)}. Give one that goes a clearly different way.`,
    answer: () => `You asked “${(ask as { question: string }).question}” and they answered “${(ask as { answer: string }).answer}”. Give one idea that starts from that.`,
    typed: () => `They typed: “${(ask as { text: string }).text}”${(ask as { about?: Idea }).about ? `, about this idea: ${about((ask as { about: Idea }).about)}` : ""}. Answer that. If they asked something, or the idea needs one fact only they have, say one short line and add no idea. Otherwise give one idea that follows what they said.`,
    any: () => (ask as { reel?: BuddyReel }).reel ? `They want an idea from @${(ask as { reel: BuddyReel }).reel.handle}'s new reel (code ${(ask as { reel: BuddyReel }).reel.code}).` : "They asked for an idea.",
  };
  const no = ideas.filter((idea) => idea.state === "dismissed").slice(-8).map((idea) => `“${idea.idea}”`);
  const had = ideas.filter((idea) => idea.state !== "dismissed").slice(-8).map((idea) => `“${idea.idea}”`);
  return [
    `Today is ${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date())}.`,
    said.length || videos.length || likes.length ? ["Everything you know about them:",
      ...said.map((line) => `- memory ${line.id}: ${line.question ? `asked “${line.question}”, they said “${line.said}”` : line.text}`),
      ...videos.map((line) => `- video ${line.id.replace(/^video:/, "")}: ${line.text.slice(0, 200)}`),
      ...likes.map((line) => `- how they like things, memory ${line.id}: ${line.text}`)].join("\n") : "You know nothing about them yet.",
    found.length ? ["Reels from creators they saved, for structure only:", ...found.map(({ reel, breakdown }) => {
      const better = compareWithUsual(reel, reels);
      return `- reel ${reel.code} by @${reel.handle}: ${breakdown ? `${breakdown.format}; opens: ${breakdown.hook}; ${breakdown.pace}` : "not read"}${better && better.times >= 1.2 ? `; ${Math.round(better.times)}× their usual ${better.metric}` : ""}${reel.questions.length ? `; viewers asked ${reel.questions.slice(0, 4).map((q) => `${q.id} “${q.text.slice(0, 120)}”`).join("; ")}` : ""}`;
    })].join("\n") : "",
    no.length ? `Not for them, so nothing like: ${no.join("; ")}.` : "",
    had.length ? `Already offered, so not again: ${had.join("; ")}.` : "",
    turns.length ? `So far: ${turns.slice(-6).map((turn) => `${turn.who === "you" ? "they" : "you"}: “${turn.text}”`).join(" ")}` : "",
    told[ask.kind](),
    "One idea: call ideas with action add and exactly one idea, at most 12 words, with its sources by the ids above, the line it comes from first. Say “you”, never “me”. Only what they said happened: sixteen days is not a deadline, and nothing “nearly stopped you” unless they said so. It can be something to do now or show on screen, but not something they'd need to have kept or filmed. If you need to know more, that is what ask is for. If it needs something they haven't said, add ask with one tiny question (at most 12 words) and 2 or 3 short answers. Never ask for something listed above. Don't call memory_read: this is all of it.",
"Then end with one line to them of at most 12 words, the way a calm friend texts back: “Okay, no more invoices.” “Then answer them on camera.” “Drier, then.” It answers what they just said. Not what the idea is about (“This one is…”), no praise, no verdict on them or their week, and no question: a question goes in ask.",
  ].filter(Boolean).join("\n\n");
}

/** One turn with the person's own Claude. The idea comes in by itself through the ideas tool; the words come here. */
async function turn(ask: Ask, waiting: string): Promise<void> {
  const state = canTalk();
  if (state === "busy") { reply("I'm busy with your edit. Ask me again in a moment."); return; }
  if (state === "away") return;
  reply(waiting);
  useTalk.setState({ thinking: true, failed: null });
  const before = new Set(allIdeas().map((idea) => idea.id));
  try {
    const lines = await readKnown();
    const outcome = await talkRun(talkPrompt(ask, lines, creatorReels(), allIdeas(), useTalk.getState().turns.slice(0, -2)));
    const fresh = allIdeas().filter((idea) => !before.has(idea.id));
    if (!outcome.ok && !fresh.length) {
      useTalk.setState(outcome.stopped ? { reply: "" } : { reply: "", failed: () => turn(ask, waiting), why: outcome.problem && outcome.problem.kind !== "unknown" ? problemWords(outcome.problem) : "" });
      return;
    }
    const words = safeReply(outcome.said, lines, ask.kind === "typed" ? ask.text : ask.kind === "answer" ? ask.answer : "");
    reply(words || (fresh.length ? "How about this?" : "I don't have a good one from that. Tell me a bit more?"));
    for (const idea of fresh.slice(0, 1)) say("cobble", idea.idea);
    // The one they liked is kept for tomorrow, so "Not that" to the new one doesn't bring it straight back.
    if (ask.kind === "more" && fresh.length) laterIdea(ask.idea.id);
  } finally {
    useTalk.setState({ thinking: false });
  }
}

/** "More like that": the idea stays, and the next one follows it. */
export async function moreLike(id: string): Promise<void> {
  const idea = ideaById(id);
  if (!idea) return;
  heardThem("More like that");
  await turn({ kind: "more", idea }, "More of that. One moment.");
}

/** Two noes in a row and Cobble stops offering: the next idea is theirs to ask for. */
export const ENOUGH = 2;

/** "Not that": gone for good, and the next one: a waiting one at once, else a new one. */
export async function notThat(id: string): Promise<void> {
  const idea = ideaById(id);
  if (!idea) return;
  notForMe(id);
  heardThem("Not that");
  if (useTalk.getState().noes >= ENOUGH) return reply("Okay, none of those. Say when you want one.");
  if (waitingIdeas().length) return reply("Okay, not that. This one?");
  if (canTalk() !== "ready") return reply("Okay, not that one.");
  await turn({ kind: "not", idea }, "Okay, not that. One moment.");
}

/** "Later": it comes back tomorrow. */
export function laterBeat(id: string): void {
  if (!ideaById(id)) return;
  heardThem("Later");
  laterIdea(id);
  reply(waitingIdeas().length ? "Tomorrow, then. This one?" : "Tomorrow, then.");
}

/** "Plan it": the idea's own tiny question first, when it has one; then the plan. */
export async function planBeat(id: string): Promise<boolean> {
  const idea = ideaById(id);
  if (!idea) return false;
  if (idea.ask && !idea.ask.answered && !idea.ask.skipped) {
    heardThem("Plan it");
    useTalk.setState({ asking: id, reply: "One quick thing first." });
    return true;
  }
  useTalk.setState({ asking: null });
  return planIdea(id);
}

export async function answerBeat(beat: Extract<Beat, { kind: "ask" }>, words: string): Promise<void> {
  const answer = words.trim();
  if (!answer || isNonAnswer(answer)) return skipBeat(beat);
  heardThem(answer);
  if (beat.ideaId) {
    answerAsk(beat.ideaId, answer);
    useTalk.setState({ asking: null });
    await planIdea(beat.ideaId);
    return;
  }
  const saved = keepAnswer(beat.question, answer);
  if (beat.opener) {
    const now = kept();
    keep({ ...now, answered: [...now.answered, beat.opener] });
    useTalk.setState((state) => ({ opened: [...state.opened, beat.opener!], askMe: false }));
  }
  if (canTalk() === "away") return reply(saved ? "Got it. I'll remember that." : "Got it.");
  await turn({ kind: "answer", question: beat.question, answer }, "Got it. One moment.");
}

/** "Skip": nothing is saved, and it isn't asked again today. */
export async function skipBeat(beat: Beat): Promise<void> {
  if (beat.kind === "ask" && beat.ideaId) {
    heardThem("Skip");
    skipIdeaAsk(beat.ideaId);
    useTalk.setState({ asking: null });
    await planIdea(beat.ideaId);
    return;
  }
  heardThem("Skip");
  if (beat.kind === "ask" && beat.opener) {
    const now = kept();
    keep({ ...now, skipped: [...now.skipped, beat.opener] });
    useTalk.setState((state) => ({ opened: [...state.opened, beat.opener!], askMe: false }));
  }
  if (beat.kind === "is-you") return void markOwn(beat.handle, false);
  reply("No problem.");
}

export async function isYou(handle: string, yes: boolean): Promise<void> {
  heardThem(yes ? "Yes" : "No");
  await markOwn(handle, yes);
  if (yes) useInstagramStore.getState().setMyHandle(handle);
  reply(yes ? "Then those are your videos. I won't copy them." : "Okay, a creator you like.");
}

export async function askIdea(reel?: BuddyReel): Promise<void> {
  const stopped = useTalk.getState().noes >= ENOUGH;
  heardThem(reel ? "An idea from it" : "Give me an idea");
  // It had more and was told to stop: that one comes back at once.
  if (stopped && !reel && waitingIdeas().length) return reply("How about this?");
  await turn({ kind: "any", ...(reel ? { reel } : {}) }, "One moment.");
}
export function askMeSomething(): void {
  heardThem("Ask me something");
  const next = OPENERS.some((one) => !useTalk.getState().opened.includes(one.id));
  useTalk.setState((state) => ({ askMe: true, opened: next ? state.opened : [] }));
}

/** Their own words, typed. A question gets its answer; a statement about themselves is remembered, as they said it. */
export async function typedToCobble(text: string, beat: Beat): Promise<void> {
  const words = text.trim();
  if (!words) return;
  if (beat.kind === "ask") return answerBeat(beat, words);
  if (beat.kind === "is-you") return isYou(beat.handle, /^(y|yes|yeah|yep|it is|that's me|me)\b/i.test(words));
  if (beat.kind === "idea" && /^(later|not now|tomorrow|maybe later)\W*$/i.test(words)) return laterBeat(beat.idea.id);
  heardThem(words);
  if (/^@[\w.]+$/.test(words) || /^(https?:\/\/)?(www\.)?instagram\.com\/[\w.]+\/?(\?\S*)?$/i.test(words)) {
    const problem = isSaved(words.replace(/^@/, "")) ? null : await saveCreator(words.startsWith("@") || /^https?:/i.test(words) ? words : `https://${words}`);
    return reply(problem ?? "Saved. I'll look for their new reels.");
  }
  noteTheirWords(words);
  if (/\b(i|i'm|i've|my|we|we've|our)\b/i.test(words) && !/\?\s*$/.test(words) && !isNonAnswer(words) && !/^(i )?(don't|do not|not|no)\b/i.test(words) && !sensitiveKind(words)) saveLine({ kind: "life", text: words, said: words, from: { where: "answer" } });
  if (canTalk() === "away") return reply("Connect Claude and I can answer that.");
  await turn({ kind: "typed", text: words, ...(beat.kind === "idea" ? { about: beat.idea } : {}) }, "One moment.");
}

export const talkFacts = (): Pick<TalkFacts, "name" | "myHandle" | "creators"> => ({ name: useProfileStore.getState().name, myHandle: useInstagramStore.getState().myHandle, creators: useBuddy.getState().creators });
