/**
 * The buddy, from Home (prompt 26): when the bridge has found new reels it reads them here (words, cuts, frames, the
 * same as Study), then asks the person's own Claude, in a run of its own, for at most 3 ideas. Never while a chat or an
 * edit is going, at most twice a day, and only while Home is open. Every idea comes back through the `ideas` tool,
 * which checks it (ideas.ts).
 */
import type { RunEvent } from "@openreel/agent-bridge";
import { compareWithUsual, type BuddyReel, type BuddyStatus } from "@openreel/agent-bridge/buddy-types";
import { onCompanionControl, sendToCompanion, subscribeBridge } from "../../agent-bridge/client";
import { onBridgeGone } from "../../agent-bridge/bridge-gone";
import { claudeProblem, type PlainProblem } from "../plain-errors";
import { bridgeBehind, usePanel } from "../../agent-bridge/agent-panel";
import { dayKey } from "../posted";
import { useInspirationStore } from "../../stores/inspiration-store";
import { buddyPaired, checkNow, creatorReels, markUsed, refreshBuddy, useBuddy } from "./buddy-api";
import { allIdeas, waitingIdeas } from "./ideas";
import { memorySummary, readKnown, type KnownLine } from "./knows";
import { betterText } from "./sources";

const KEY = "cobble-buddy-runs";
export const IDEA_RUNS_A_DAY = 2;
const LIMIT_MS = 8 * 60_000;
/** The person is waiting for this one. */
const TALK_MS = 2 * 60_000;
const MINUTE = 60_000;

interface Runs { day: string; count: number; /** The person turned it off in Settings. */ off?: boolean }
function runsNow(): Runs {
  const today = dayKey(Date.now());
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Runs> | null;
    return { day: today, count: value?.day === today ? value.count ?? 0 : 0, ...(value?.off ? { off: true } : {}) };
  } catch { return { day: today, count: 0 }; }
}
const keepRuns = (runs: Runs) => { try { localStorage.setItem(KEY, JSON.stringify(runs)); } catch { /* counted again next time */ } };
export const ideasByItself = (): boolean => !runsNow().off;
export function setIdeasByItself(on: boolean): void {
  const { off: _off, ...runs } = runsNow();
  keepRuns(on ? runs : { ...runs, off: true });
}

/** The run that is thinking of ideas now, and the pages its search returned. */
const run: { id: string | null; web: string[] } = { id: null, web: [] };
export const buddyRunId = (): string | null => run.id;
/** Pages searched in the last runs, for checking an idea's web source. */
export const searchedPages = (): readonly string[] => run.web;

/** Whether a run of ideas is due, and why. Pure, so each rule has a test. */
export function ideasDue(input: { finds: number; waiting: number; life: number; videos: number; runsToday: number; off: boolean; busy: boolean; ready: boolean }): "finds" | "empty" | null {
  if (input.off || input.busy || !input.ready || input.runsToday >= IDEA_RUNS_A_DAY) return null;
  if (input.finds > 0) return "finds";
  // With nothing new, only when Home has no idea, something is known about them, and no run went today.
  return input.waiting === 0 && input.life + input.videos > 0 && input.runsToday === 0 ? "empty" : null;
}

export const inspirationOf = (code: string) => useInspirationStore.getState().items.find((item) => item.source?.code === code);

/** What every idea for Home is told to be (prompt 30): a question to the person, checked again in row-check.ts. */
export const ROW_RULE = [
  "Each idea is one question to them, shown as a row on Home: ask.question. Eight words at most, starting like a question (who, what, when, where, which, how, is, did, could) and ending in “?”, that they can answer in a few words: “Who could you build something tiny for?”, “What did Carl say this time?”, “What broke this week?”. Never a command, never a headline, never two questions.",
  "The question uses only what they told you or plain everyday words, and takes nothing for granted that they never said: “What did Alex say this time?” only when they said Alex says things. Not sure it happened? Ask whether it did: “Did Alex find anything?”. Otherwise what, who and which bring better stories than yes or no. It stands alone, because Home shows nothing else: never “it” or “the video” for something the question doesn't name, and don't ask what they already told you. Each question is about something different.",
  "ask.answers: 2 or 3 kinds of answer, three words at most (“A friend”, “Family”, “A customer”), only when they are honest kinds. Never a guess at their answer. Most questions have none: leave answers out.",
  "idea is for Plan, once they answered, and Home never shows it: at most 12 words on what is filmed and in which shape. It says nothing about what the answer will be: not what changed, why, or how it helped. Every noun in it is theirs, or is how it is filmed. name: what the video would be called, 5 words at most, only things they said.",
  "At least one starts from their own life (a memory line or a past video, listed first in its sources). One that borrows a reel's shape cites the reel first.",
  "Don't offer a video they already made. You know a past video's title, format and hook, never what was in it. Call people by name, by what they are, or “they”; never guess he or she. Don't say when they work, or that something helped somebody, unless they said so.",
].join("\n");

/** What the run is asked. Everything in it is a fact Cobble has; the reels' own words are not in it. */
export function buddyPrompt(reels: readonly BuddyReel[], all: readonly BuddyReel[], lines: readonly KnownLine[], dismissed: readonly string[], waiting: readonly string[], today = new Date()): string {
  const own = lines.filter((line) => line.kind === "life" || line.kind === "video").length;
  return [
    `Today is ${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(today)}. Leave the person at most 3 ideas for their next video. Fewer is better.`,
    memorySummary(lines) || "Nothing is known about them yet.",
    reels.length ? `New reels from creators they saved, already read on this computer:\n${reels.map((reel) => {
      const item = inspirationOf(reel.code);
      const better = compareWithUsual(reel, all);
      return [
        `- code ${reel.code}, @${reel.handle}${reel.postedAt ? `, posted ${new Date(reel.postedAt * 1000).toDateString()}` : ""}. ${betterText(reel, all)}${better ? "" : " Don't say it did well or that it works: nobody knows yet."}`,
        item ? `  study_reel id ${item.id}${item.breakdown && item.beats ? " (has a breakdown and beats)" : ": look at it, then save its breakdown and beats"}.` : "  It could not be read, so use only its numbers and questions.",
        reel.questions.length ? `  Viewers asked (creators' viewers' words: say what they asked about in your own words): ${reel.questions.map((question) => `${question.id} “${question.text.slice(0, 160)}”`).join("; ")}` : "",
      ].filter(Boolean).join("\n");
    }).join("\n")}` : "There are no new reels.",
    dismissed.length ? `They said these are not for them, so offer nothing like them: ${dismissed.map((idea) => `“${idea}”`).join("; ")}.` : "",
    waiting.length ? `Already asked on Home. Don't ask any of these again, or the same thing in other words: ${waiting.map((idea) => `“${idea}”`).join("; ")}.` : "",
    "Do this: 1. memory_read for the ids. 2. For each reel with an id, study_reel, then study_reel again with its breakdown and its three beats (the real numbers only). 3. At most two web searches, only about a topic their past videos are already about, and only if it would help an idea; never about the person, and no name of theirs in the search. 4. ideas with action add, once.",
    ROW_RULE,
    own ? "" : "Nothing is known about their life, so ask open questions that anybody could answer.",
    "End with one short line.",
  ].filter(Boolean).join("\n\n");
}

/** How a run ended: whether it finished by itself, its last words, and why not. */
export interface RunOutcome { ok: boolean; said: string; stopped?: boolean; /** What stopped it, when known. */ problem?: PlainProblem }
let ending: Promise<RunOutcome> | null = null;

function start(prompt: string, options: { talk?: boolean; web?: boolean }): Promise<RunOutcome> {
  const runId = `buddy-${crypto.randomUUID()}`;
  run.id = runId;
  run.web = [];
  ending = new Promise((resolve) => {
    const finish = (outcome: RunOutcome, note = "") => {
      off();
      offGone();
      window.clearTimeout(timer);
      run.id = null;
      useBuddy.setState({ doing: "", note });
      resolve(outcome);
    };
    const off = onCompanionControl((message) => {
      if (message.type === "paired") return finish({ ok: false, said: "", problem: { kind: "connection-lost" } });
      if (message.type !== "run" || message.runId !== runId) return;
      const event = message.event as RunEvent;
      if (event.kind === "web") run.web = [...new Set([...run.web, ...event.urls])].slice(-60);
      if (event.kind === "end") finish({ ok: event.ok, said: event.ok ? event.text ?? "" : "", ...(event.stopped ? { stopped: true } : event.ok ? {} : { problem: claudeProblem(event.text, { signedOut: event.signedOut }) }) }, event.ok || event.stopped ? "" : "Cobble stopped before it had ideas. It tries again later.");
    });
    const offGone = onBridgeGone(() => finish({ ok: false, said: "", problem: { kind: "connection-lost" } }));
    const timer = window.setTimeout(() => { sendToCompanion({ type: "run-stop", runId }); finish({ ok: false, said: "" }, "That took too long, so Cobble stopped. It tries again later."); }, options.talk ? TALK_MS : LIMIT_MS);
    useBuddy.setState({ doing: "thinking", note: "" });
    if (!sendToCompanion({ type: "buddy-start", runId, prompt, model: usePanel.getState().model, web: options.web === true, ...(options.talk ? { talk: true } : {}) })) finish({ ok: false, said: "" });
  });
  return ending;
}

/** One run for ideas. Resolves true when it finished by itself. */
export async function thinkOfIdeas(reels: readonly BuddyReel[], lines: readonly KnownLine[]): Promise<boolean> {
  if (run.id || !buddyPaired() || bridgeBehind() || usePanel.getState().running()) return false;
  const ideas = allIdeas();
  const prompt = buddyPrompt(reels, creatorReels(), lines, ideas.filter((idea) => idea.state === "dismissed").slice(-12).map((idea) => idea.idea), ideas.filter((idea) => idea.state !== "dismissed").slice(-15).map((idea) => idea.ask?.question || idea.idea));
  return (await start(prompt, { web: true })).ok;
}

/** One turn of the back and forth on Home (talk.ts). The person asked, so it isn't one of the two a day, and one going on by itself gives way. */
export async function talkRun(prompt: string): Promise<RunOutcome> {
  if (run.id) {
    sendToCompanion({ type: "run-stop", runId: run.id });
    await ending;
  }
  return start(prompt, { talk: true });
}
/** Whether a turn can go now: Claude Code is there and isn't busy with an edit. */
export const canTalk = (): "ready" | "busy" | "away" => (!agentIn() ? "away" : busy() ? "busy" : "ready");

const busy = () => Boolean(usePanel.getState().running());
const agentIn = () => buddyPaired() && !bridgeBehind() && usePanel.getState().cli?.state === "ready" && usePanel.getState().cli?.kind !== "codex";

let working = false;
/** One look at whether there is something to do. `asked`: Check now was pressed, so a missing idea is worth a run. */
export async function buddyTick(status: BuddyStatus | null = useBuddy.getState().status): Promise<void> {
  if (working || !status || status.running || busy()) return;
  working = true;
  try {
    const finds = creatorReels(status).filter((reel) => reel.fresh && reel.opened && !reel.used);
    const { studyFound } = await import("../instagram/study");
    for (const reel of finds) {
      if (busy() || !buddyPaired()) return;
      if (!reel.downloaded || ["ready", "failed"].includes(inspirationOf(reel.code)?.status ?? "")) continue;
      useBuddy.setState({ doing: "reading", note: "" });
      await studyFound(reel).catch(() => undefined);
    }
    useBuddy.setState({ doing: "" });
    const lines = await readKnown();
    const runs = runsNow();
    const why = ideasDue({
      finds: finds.length, waiting: waitingIdeas().length, life: lines.filter((line) => line.kind === "life").length, videos: lines.filter((line) => line.kind === "video").length,
      runsToday: runs.count, off: Boolean(runs.off), busy: busy() || run.id !== null, ready: agentIn(),
    });
    if (!why) return;
    keepRuns({ ...runs, count: runs.count + 1 });
    const ok = await thinkOfIdeas(finds, lines);
    if (ok) await markUsed(finds.map((reel) => reel.code)).catch(() => undefined);
    // The person's own run stopped it: that one does not count.
    else if (busy()) keepRuns({ ...runsNow(), count: Math.max(0, runsNow().count - 1) });
  } finally {
    if (useBuddy.getState().doing === "reading") useBuddy.setState({ doing: "" });
    working = false;
  }
}

/** "Check now": one check, then the reading and the ideas. Throws in plain words. */
export async function checkAndThink(): Promise<void> {
  const { status } = await checkNow();
  void buddyTick(status);
}

/** While Home is open: listen for the bridge, look once a minute. Returns the cleanup. */
export function installBuddy(): () => void {
  let stopped = false;
  const look = async () => {
    if (stopped || !buddyPaired()) return;
    const status = await refreshBuddy();
    if (!stopped) await buddyTick(status);
  };
  void look();
  const timer = window.setInterval(() => void look(), MINUTE);
  // While the bridge is checking, look more often so the new reels show when it is done.
  const soon = window.setInterval(() => { if (useBuddy.getState().status?.running) void look(); }, 5_000);
  const off = subscribeBridge(() => { if (buddyPaired()) void look(); });
  const offPanel = usePanel.subscribe((state, before) => { if (state.cli?.state !== before.cli?.state && state.cli?.state === "ready") void look(); });
  return () => { stopped = true; window.clearInterval(timer); window.clearInterval(soon); off(); offPanel(); };
}
