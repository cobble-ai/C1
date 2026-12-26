import "../../test/install-local-storage-mock";
import { beforeEach, describe, expect, it } from "vitest";
import type { Idea } from "./ideas";
import { beatFor, looksLikeThem, MESSAGE_WORDS, OPENERS, safeReply, skipBeat, talkPrompt, useTalk, answerBeat, forgetTalk, type TalkFacts } from "./talk";
import { memoryLines } from "./memory";
import type { KnownLine } from "./knows";
import { allWords } from "./words";

const idea = (id: string, extra: Partial<Idea> = {}): Idea => ({ id, idea: "Read Carl's bug reports out loud", why: "", sources: [], at: 1, state: "open", ...extra } as Idea);
const facts = (extra: Partial<TalkFacts> = {}): TalkFacts => ({ thinking: false, creators: [], name: "", myHandle: "", ideas: [], asking: null, known: 0, opened: [], askMe: false, nudge: null, agent: "ready", failed: false, ...extra });

beforeEach(() => { localStorage.clear(); forgetTalk(); });

describe("what Cobble says on Home: one thing", () => {
  it("nothing known: one good question to open with", () => {
    expect(beatFor(facts())).toMatchObject({ kind: "ask", opener: OPENERS[0].id });
    expect(OPENERS.every((one) => one.answers.length >= 2 && one.answers.length <= 3)).toBe(true);
  });
  it("an idea before a question, and one idea only", () => {
    expect(beatFor(facts({ ideas: [idea("a"), idea("b")], known: 3 }))).toMatchObject({ kind: "idea", idea: { id: "a" } });
  });
  it("a skipped or answered opener is not asked again by itself", () => {
    expect(beatFor(facts({ opened: ["today"] }))).toEqual({ kind: "rest", known: false });
    expect(beatFor(facts({ opened: ["today"], askMe: true }))).toMatchObject({ kind: "ask", opener: "wrong" });
  });
  it("their own account among the creators: asks once, before anything else", () => {
    const creators = [{ handle: "sam.builds", name: "Sam", savedAt: 1, checkedAt: 1 }] as unknown as TalkFacts["creators"];
    expect(beatFor(facts({ creators, name: "Sam Lee", ideas: [idea("a")] }))).toEqual({ kind: "is-you", handle: "sam.builds" });
    const answered = creators.map((creator) => ({ ...creator, own: false }));
    expect(beatFor(facts({ creators: answered, name: "Sam Lee", ideas: [idea("a")] })).kind).toBe("idea");
  });
  it("only a name of three letters or more counts as theirs", () => {
    const creator = { handle: "tidepooltess", name: "Tidepool Tess" };
    expect(looksLikeThem(creator, "Sam")).toBe(false);
    expect(looksLikeThem(creator, "Tess Reed")).toBe(true);
    expect(looksLikeThem(creator, "Al")).toBe(false);
    expect(looksLikeThem({ handle: "reefcity", name: "Reef City" }, "", "ReefCity")).toBe(true);
  });
  it("two noes in a row and it stops offering, until it is asked", () => {
    expect(beatFor(facts({ enough: true, known: 3, ideas: [idea("a")] }))).toEqual({ kind: "rest", known: true });
    expect(beatFor(facts({ enough: true, known: 3, ideas: [idea("a")], askMe: true })).kind).toBe("idea");
  });
  it("thinking and a failure come before the idea", () => {
    expect(beatFor(facts({ thinking: true, ideas: [idea("a")] })).kind).toBe("thinking");
    expect(beatFor(facts({ failed: true, ideas: [idea("a")] })).kind).toBe("again");
  });
});

describe("what is kept", () => {
  it("Skip, and an answer that is no answer, are never saved", async () => {
    const beat = beatFor(facts());
    if (beat.kind !== "ask") throw new Error("no question");
    await skipBeat(beat);
    expect(memoryLines()).toEqual([]);
    forgetTalk();
    for (const words of ["skip", "Not right now", "no"]) await answerBeat(beat, words);
    expect(memoryLines()).toEqual([]);
    expect(useTalk.getState().thinking).toBe(false);
  });
  it("a real answer is, in their words, and that question is not asked again", async () => {
    const beat = beatFor(facts());
    if (beat.kind !== "ask") throw new Error("no question");
    await answerBeat(beat, "I rebuilt the login page");
    expect(memoryLines().map((line) => line.said)).toEqual(["I rebuilt the login page"]);
    expect(useTalk.getState().opened).toContain(OPENERS[0].id);
  });
});

describe("what Cobble may say about them", () => {
  const lines = [{ id: "m-1", kind: "life", text: "you left your job in March", said: "I left my job in March" }] as unknown as KnownLine[];
  it("at most 20 words, no exclamation marks, no made-up numbers", () => {
    expect(safeReply("Closer to your week!", lines)).toBe("Closer to your week.");
    expect(safeReply(`${"word ".repeat(30)}.`, lines)).toBe("");
    expect(safeReply("You have 900 users now.", lines)).toBe("");
    expect(allWords(safeReply("Short first sentence. " + "and much more ".repeat(20), lines)).length).toBeLessThanOrEqual(MESSAGE_WORDS);
  });
  it("the prompt lists what is known, and what was refused, and asks for one idea", () => {
    const prompt = talkPrompt({ kind: "any" }, lines, [], [idea("x", { state: "dismissed" })]);
    expect(prompt).toContain("memory m-1: you left your job in March");
    expect(prompt).toContain("Not for them, so nothing like: “Read Carl's bug reports out loud”");
    expect(prompt).toContain("exactly one idea");
  });
});
