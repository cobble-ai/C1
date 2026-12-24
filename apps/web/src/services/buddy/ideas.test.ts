// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { BuddyReel } from "@openreel/agent-bridge/buddy-types";
import { addIdeas, allIdeas, checkIdea, dismissIdea, dropIdeasFrom, laterIdea, waitingIdeas, LATER_MS, type Known } from "./ideas";
import { ideasDue, buddyPrompt } from "./buddy-run";
import { nudgeFor, type NudgeState } from "./nudge";
import { betterText, nudgeText, sourceText } from "./sources";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 25, 12).getTime();
const reel = (code: string, more: Partial<BuddyReel> = {}): BuddyReel => ({
  code, handle: "natgeo", url: `https://www.instagram.com/reel/${code}/`, postedAt: (NOW - 3 * DAY) / 1000, fresh: false, foundAt: NOW, opened: true,
  likes: 1000, comments: 10, views: null, caption: "", questions: [], commentsRead: 12, ...more,
});
const usual = Array.from({ length: 7 }, (_, i) => reel(`old${i}`));
const hit = reel("NEW1", { fresh: true, likes: 4000, comments: 200, caption: "The secret life of the snow leopard in winter", questions: [{ id: "q1", text: "How did you find it?" }, { id: "q2", text: "how long did this take" }] });
const known: Known = {
  memory: [
    { id: "m-1", kind: "life", text: "Cheesy Carl keeps DMing you", said: "Cheesy Carl keeps DMing me", at: NOW },
    { id: "m-2", kind: "preference", text: "Never use the word hustle", said: "never use the word hustle", at: NOW },
  ],
  videos: [{ id: "v-1", name: "I fixed 50 bugs live", text: "I fixed 50 bugs live · format: time-lapse" }],
  reels: [hit, ...usual],
  transcripts: { NEW1: "Nobody had filmed this animal in the wild before we did" },
  web: ["https://example.com/dm-study"],
  about: "build-in-public",
};
const good = { idea: "Read Cheesy Carl's DMs out loud, one card each", why: "He keeps DMing you, and lists are working.", sources: [{ kind: "memory", id: "m-1" }, { kind: "reel", id: "NEW1", take: "a list, one item every 3 seconds" }] };
const errorOf = (raw: object, existing = [] as Parameters<typeof checkIdea>[2]) => { const out = checkIdea(raw, known, existing, NOW); return "error" in out ? out.error : ""; };
beforeEach(() => localStorage.clear());

describe("an idea always has a source", () => {
  it("keeps one that joins their life with what is working, and says where it came from from the facts", () => {
    const out = checkIdea(good, known, [], NOW);
    if ("error" in out) throw new Error(out.error);
    expect(out.idea.sources.map((source) => sourceText(source, undefined, NOW, "en"))).toEqual(["You said Cheesy Carl keeps DMing you", "@natgeo's reel from Tuesday did 4× their usual. The structure: a list, one item every 3 seconds"]);
  });
  it("refuses none, a made-up id, and a page the search never returned", () => {
    expect(errorOf({ ...good, sources: [] })).toMatch(/No source, no idea/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-9" }] })).toMatch(/no memory line/);
    expect(errorOf({ ...good, sources: [{ kind: "reel", id: "FAKE", take: "a list" }] })).toMatch(/No reel/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-1" }, { kind: "web", id: "https://made.up/x", take: "lists" }] })).toMatch(/did not come from your search/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-1" }, { kind: "questions", id: "NEW1", take: "how they found it", questionIds: ["nope"] }] })).toMatch(/None of those/);
  });
  it("takes a past video by the id memory_read shows", () => {
    expect(errorOf({ ...good, why: "Lists are working.", sources: [{ kind: "video", id: "video:v-1" }, { kind: "reel", id: "NEW1", take: "a list" }] })).toBe("");
  });
  it("a stored card without a source is never shown", () => {
    localStorage.setItem("cobble-ideas", JSON.stringify([{ id: "x", idea: "Something", why: "x", sources: [], at: NOW, state: "open" }]));
    expect(waitingIdeas()).toEqual([]);
  });
  it("with nothing from their life it needs a tiny question", () => {
    const fromReel = { idea: "Three small things from the week, one shot each", why: "Lists are working.", sources: [{ kind: "reel", id: "NEW1", take: "a list" }] };
    expect(errorOf(fromReel)).toMatch(/Add ask/);
    expect(errorOf({ ...fromReel, sources: [{ kind: "memory", id: "m-2" }] })).toMatch(/Add ask/);
    expect(errorOf({ ...fromReel, ask: { question: "Anything surprise you this week?", answers: ["Yes, one thing", "Not really"] } })).toBe("");
  });
  it("counts the viewers who asked from the comments themselves", () => {
    const out = checkIdea({ ...good, why: "He keeps DMing you.", sources: [{ kind: "memory", id: "m-1" }, { kind: "questions", id: "NEW1", take: "how it was made", questionIds: ["q1", "q2", "zz"] }] }, known, [], NOW);
    expect("idea" in out && sourceText(out.idea.sources[1])).toBe("2 viewers on @natgeo's reel asked about how it was made");
  });
});

describe("no made-up facts, no copied words", () => {
  it("refuses a claim about them that no source says", () => {
    expect(errorOf({ ...good, idea: "Why you quit after Cheesy Carl's DMs" })).toMatch(/“you quit”/);
    expect(errorOf({ ...good, why: "Carl keeps coming up." })).toMatch(/keeps coming/);
    expect(errorOf({ ...good, why: "Your cofounder would love it." })).toMatch(/“your cofounder”/);
    expect(errorOf({ ...good, idea: "Cheesy Carl sent 37 DMs, read them all" })).toMatch(/number 37/);
  });
  it("lets the sources' own facts and a video's shape through", () => {
    expect(errorOf({ ...good, idea: "Cheesy Carl's DMs in 5 shots" })).toBe("");
    expect(errorOf({ idea: "The one bug left from the 50 you fixed", why: "It carries on from your last video.", sources: [{ kind: "video", id: "I fixed 50 bugs live" }] })).toBe("");
  });
  it("says something does well only when its numbers say so", () => {
    const quiet = [{ kind: "memory", id: "m-1" }, { kind: "reel", id: usual[0].code, take: "a list" }];
    expect(errorOf({ ...good, sources: quiet, why: "A list is a structure that is working for a creator you saved." })).toMatch(/no source's numbers say that/);
    expect(errorOf({ ...good, sources: quiet, why: "A list keeps his DMs quick to follow." })).toBe("");
    expect(errorOf(good)).toBe("");
  });
  it("only the newest video is their last one", () => {
    const two = { ...known, videos: [{ id: "v-2", name: "The kettle", text: "The kettle" }, ...known.videos] };
    const last = (id: string) => { const out = checkIdea({ ...good, why: "Your last video fits this too.", sources: [{ kind: "memory", id: "m-1" }, { kind: "video", id }] }, two, [], NOW); return "error" in out ? out.error : ""; };
    expect(last("v-1")).toMatch(/“The kettle” is their last video/);
    expect(last("v-2")).toBe("");
  });
  it("asks before it promises a how or steps they never told", () => {
    const how = { ...good, idea: "How you answer Cheesy Carl, step by step" };
    expect(errorOf(how)).toMatch(/Add ask with one tiny question/);
    expect(errorOf({ ...how, ask: { question: "What do you do first?", answers: ["Read it twice", "Laugh"] } })).toBe("");
  });
  it("keeps an idea to one line", () => {
    expect(errorOf({ ...good, idea: "Read all of Cheesy Carl's DMs out loud to the camera one after another with one card for each and an answer" })).toMatch(/at most 14 words/);
  });
  it("refuses five words in a row from a creator, in the idea or in take", () => {
    expect(errorOf({ ...good, idea: "The secret life of the snow leopard, but it's Cheesy Carl" })).toMatch(/wording/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-1" }, { kind: "reel", id: "NEW1", take: "nobody had filmed this animal" }] })).toMatch(/wording/);
  });
});

describe("Home's cards", () => {
  const many = ["Read Cheesy Carl's DMs out loud", "Answer Cheesy Carl on camera", "Film a bad pitch reply with props"].map((idea) => ({ idea, why: "He keeps DMing you.", sources: [{ kind: "memory", id: "m-1" }] }));
  it("at most 3, newest first", () => {
    addIdeas(many.slice(0, 2), known, NOW);
    addIdeas([many[2], { ...many[0], idea: "A one-minute tour of the inbox" }], known, NOW + DAY);
    const shown = waitingIdeas(allIdeas(), NOW + DAY);
    expect(shown).toHaveLength(3);
    expect(shown.map((idea) => idea.at)).toEqual([...shown.map((idea) => idea.at)].sort((a, b) => b - a));
    expect(shown[0].idea).toBe(many[2].idea);
  });
  it("Later hides it for about a day", () => {
    const { added: [idea] } = addIdeas(many.slice(0, 1), known, NOW);
    laterIdea(idea.id, NOW);
    expect(waitingIdeas(allIdeas(), NOW + 1000)).toEqual([]);
    expect(waitingIdeas(allIdeas(), NOW + LATER_MS + 1)).toHaveLength(1);
  });
  it("Not for me changes the next ideas: nothing close to it is kept, and the next run is told", () => {
    const { added: [idea] } = addIdeas(many.slice(0, 1), known, NOW);
    dismissIdea(idea.id);
    const again = addIdeas([{ ...many[0], idea: "Read Carl's cheesy DMs out loud again" }, many[2]], known, NOW + DAY);
    expect(again.refused[0].error).toMatch(/isn't for them/);
    expect(again.added.map((item) => item.idea)).toEqual([many[2].idea]);
    expect(buddyPrompt([], [], [], [idea.idea], [])).toContain(`not for them, so offer nothing like them: “${idea.idea}”`);
  });
  it("an idea goes when the line it stood on is deleted", () => {
    addIdeas(many.slice(0, 1), known, NOW);
    dropIdeasFrom("memory", "m-1");
    expect(allIdeas()).toEqual([]);
  });
});

describe("when Claude is asked", () => {
  const base = { finds: 0, waiting: 0, life: 1, videos: 0, runsToday: 0, off: false, busy: false, ready: true };
  it("for new reels, or once a day for an empty Home; never during a run, over the limit, or when off", () => {
    expect(ideasDue({ ...base, finds: 2, waiting: 3, runsToday: 1 })).toBe("finds");
    expect(ideasDue(base)).toBe("empty");
    expect(ideasDue({ ...base, runsToday: 1 })).toBeNull();
    expect(ideasDue({ ...base, life: 0 })).toBeNull();
    for (const stop of [{ busy: true }, { off: true }, { ready: false }, { runsToday: 2 }]) expect(ideasDue({ ...base, finds: 2, ...stop })).toBeNull();
  });
});

describe("why did this one do better", () => {
  it("gives the numbers and one measured reason", () => {
    expect(betterText(hit, known.reels)).toBe("4K likes so far, 4× the 1K average of their last 7. People talk about it more: 50 comments per 1,000 likes, usually 10.");
    expect(betterText({ ...hit, comments: 40 }, [{ ...hit, comments: 40 }, ...usual])).toContain("can't say why");
  });
  it("says so with too few numbers", () => {
    expect(betterText(hit, [hit, ...usual.slice(0, 2)])).toBe("4K likes. Too few numbers to compare yet: 2 of the 6 other reels it needs.");
  });
});

describe("the nudge", () => {
  const empty: NudgeState = { reels: [], videos: [] };
  it("says what is new, once a day, once per reel", () => {
    const first = nudgeFor({ now: NOW, reels: known.reels, state: empty });
    expect(nudgeText(first.nudge!)).toBe("New reel from @natgeo. It's doing 4× their usual.");
    expect(nudgeFor({ now: NOW + 1000, reels: known.reels, state: first.state }).nudge).toEqual(first.nudge);
    expect(nudgeFor({ now: NOW + DAY, reels: known.reels, state: first.state }).nudge).toBeNull();
    expect(nudgeFor({ now: NOW + 1000, reels: known.reels, state: { ...first.state, closed: true } }).nudge).toBeNull();
  });
  it("after 5 days, once for each video, and quiet after 30", () => {
    const at = (days: number) => nudgeFor({ now: NOW, reels: [], lastVideo: { id: "v", at: NOW - days * DAY }, state: empty });
    expect(at(4).nudge).toBeNull();
    expect(nudgeText(at(6).nudge!)).toBe("It's been 6 days since your last video. Want something quick?");
    expect(at(31).nudge).toBeNull();
    expect(nudgeFor({ now: NOW + DAY, reels: [], lastVideo: { id: "v", at: NOW - 6 * DAY }, state: at(6).state }).nudge).toBeNull();
  });
  it("nothing real, nothing said", () => {
    expect(nudgeFor({ now: NOW, reels: usual, state: empty }).nudge).toBeNull();
  });
});
