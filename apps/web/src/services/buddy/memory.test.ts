// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { deleteLine, editLine, forgetMemory, memoryLines, noteVideo, saveLine, videoNotes, wasDeleted } from "./memory";
import { checkRemember } from "./remember";
import { askedToRemember, sensitiveKind } from "./sensitive";

const chat = { where: "chat" as const, projectId: "p1", project: "Carl" };
const save = (text: string, said = text, again = false) => saveLine({ kind: "life", text, said, from: chat }, { again });
beforeEach(() => localStorage.clear());

describe("the memory", () => {
  it("saves a line with its words, its chat and its date, and edits it", () => {
    const saved = saveLine({ kind: "life", text: "you left your job in March", said: "I left my job in March", from: chat }, { now: 1000 });
    expect(saved).toMatchObject({ line: { text: "You left your job in March", said: "I left my job in March", at: 1000, from: { project: "Carl" } } });
    const [line] = memoryLines();
    expect(editLine(line.id, "You left your job in April", 2000)).toBe(true);
    expect(memoryLines()[0]).toMatchObject({ text: "You left your job in April", said: "You left your job in April", editedAt: 2000 });
  });

  it("does not save the same thing twice", () => {
    save("You left your job in March");
    expect(save("You left your job in March.")).toMatchObject({ error: "known" });
    expect(memoryLines()).toHaveLength(1);
  });

  it("a deleted line never comes back, in the same words or near ones, and its words are not kept", () => {
    const saved = save("You left your job in March", "I left my job in March");
    if (!("line" in saved) || !saved.line) throw new Error("not saved");
    expect(deleteLine(saved.line.id)).toBe(true);
    expect(memoryLines()).toEqual([]);
    expect(localStorage.getItem("cobble-memory")).not.toMatch(/job|march/i);
    expect(save("You left your job in March")).toEqual({ error: "deleted" });
    expect(save("You left your job back in March this year", "I left my job back in March this year")).toEqual({ error: "deleted" });
    expect(save("You shipped the app on Friday")).toHaveProperty("line");
  });

  it("comes back only when they say so", () => {
    const saved = save("You left your job in March");
    if (saved.line) deleteLine(saved.line.id);
    expect(save("You left your job in March", undefined, true)).toHaveProperty("line");
    expect(wasDeleted("You left your job in March")).toBe(false);
  });

  it("forget everything: no line, no video, and none of it is learned again", () => {
    save("You left your job in March");
    save("Cheesy Carl keeps DMing you");
    noteVideo("v1", { text: "Carl, my words" });
    forgetMemory(["v2"]);
    expect(memoryLines()).toEqual([]);
    expect(videoNotes()).toEqual({ v1: { hidden: true }, v2: { hidden: true } });
    expect(save("Cheesy Carl keeps DMing you")).toEqual({ error: "deleted" });
    expect(localStorage.getItem("cobble-memory")).not.toMatch(/carl|job/i);
  });
});

const check = (said: string, line: string, messages: Array<string | { text: string; question?: string }> = [said], sensitive = false, kind: "life" | "preference" = "life") =>
  checkRemember({ said, line, kind, sensitive }, messages.map((message) => (typeof message === "string" ? { text: message } : message)));

describe("only what they said", () => {
  it("saves their words in the second person", () => {
    expect(check("I left my job in March", "you left your job in March")).toEqual({ ok: true, asked: false });
    expect(check("Cheesy Carl keeps DMing me", "Cheesy Carl keeps DMing you", ["So Cheesy Carl keeps DMing me and it's funny"])).toEqual({ ok: true, asked: false });
    expect(check("never use the word hustle", "Never use the word hustle", ["never use the word hustle"], false, "preference")).toMatchObject({ ok: true });
  });
  it("refuses words that are not theirs", () => {
    expect(check("I left my job in March", "you left your job in March", ["Make me a video"])).toMatchObject({ ok: false, why: "not-said" });
  });
  it("refuses a line that says more: a reason, a number, a feeling", () => {
    expect(check("I left my job in March", "you left your boring job in March")).toMatchObject({ ok: false, why: "added", words: "boring" });
    expect(check("I left my job", "you left your job in March")).toMatchObject({ ok: false, why: "added" });
    expect(check("I have users", "you have 200 users")).toMatchObject({ ok: false, why: "added" });
  });
  it("keeps how sure they were", () => {
    expect(check("I might leave my job", "you leave your job")).toMatchObject({ ok: false, why: "changed", words: "might" });
    expect(check("I didn't leave my job", "you leave your job")).toMatchObject({ ok: false, why: "changed", words: "not" });
    expect(check("I might leave my job", "you might leave your job")).toMatchObject({ ok: true });
  });
  it("reads an answer with its question, and never keeps a no", () => {
    expect(check("In March", "you left your job in March", [{ text: "In March", question: "When did you leave your job? You left it" }])).toMatchObject({ ok: true });
    expect(check("No", "you launched the app", [{ text: "No", question: "Have you launched the app?" }])).toMatchObject({ ok: false, why: "changed" });
  });
});

describe("sensitive things", () => {
  const cases: Array<[string, string, string]> = [
    ["I was diagnosed with ADHD last year", "you were diagnosed with ADHD last year", "health"],
    ["my therapist told me to post more", "your therapist told you to post more", "health"],
    ["I owe 4,000 dollars on my card", "you owe 4,000 dollars on your card", "money"],
    ["I'm nearly out of savings", "you're nearly out of savings", "money"],
    ["my wife hates my videos", "your wife hates your videos", "relationships"],
    ["we broke up in June", "you broke up in June", "relationships"],
    ["Carl Jensen keeps DMing me", "Carl Jensen keeps DMing you", "someone-else"],
    ["Carl got fired on Monday", "Carl got fired on Monday", "someone-else"],
  ];
  it.each(cases)("holds back “%s” until they say remember that", (said, line, kind) => {
    expect(check(said, line)).toMatchObject({ ok: false, why: "sensitive", kind });
    expect(check(said, line, [said, "remember that"])).toEqual({ ok: true, asked: true });
    expect(check(said, line, [`Remember that: ${said}`])).toEqual({ ok: true, asked: true });
  });
  it("the words count for what they were said about, not for everything before", () => {
    expect(check("my wife hates my videos", "your wife hates your videos", ["my wife hates my videos", "make it shorter", "remember that"])).toMatchObject({ ok: false, why: "sensitive" });
  });
  it("holds back what the agent marks as sensitive too", () => {
    expect(check("I cried on camera", "you cried on camera", ["I cried on camera"], true)).toMatchObject({ ok: false, why: "sensitive", kind: "marked" });
  });
  it("a first name or a nickname is fine", () => {
    for (const line of ["Cheesy Carl keeps DMing me", "Anna helped me fix the bug", "I left my job in March", "I posted on Hacker News"]) expect(sensitiveKind(line)).toBeNull();
  });
  it("knows when they ask to remember, and when they don't", () => {
    for (const yes of ["remember that", "Please remember this", "ok, remember that I hate jump cuts", "Can you remember that?", "I hate it. Remember that."]) expect(askedToRemember(yes), yes).toBe(true);
    for (const no of ["I can't remember that", "do you remember that time we shipped", "I don't remember this at all", "I'll always remember that day", "keep that line", "save it again"]) expect(askedToRemember(no), no).toBe(false);
  });
});
