// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { BuddyReel } from "@openreel/agent-bridge/buddy-types";
import { addIdeas, allIdeas, checkIdea, wordsNobodySaid, takesForGranted, unsaid, dismissIdea, dropIdeasFrom, laterIdea, waitingIdeas, LATER_MS, type Known } from "./ideas";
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
const good = { idea: "Read Cheesy Carl's DMs out loud, one card each", sources: [{ kind: "memory", id: "m-1" }, { kind: "reel", id: "NEW1", take: "a list, one thing at a time" }] };
const errorOf = (raw: object, existing = [] as Parameters<typeof checkIdea>[2]) => { const out = checkIdea(raw, known, existing, NOW); return "error" in out ? out.error : ""; };
beforeEach(() => localStorage.clear());

describe("an idea always has a source", () => {
  it("keeps one that joins their life with what is working, and says where it came from from the facts", () => {
    const out = checkIdea(good, known, [], NOW);
    if ("error" in out) throw new Error(out.error);
    expect(sourceText({ kind: "memory", id: "m-1", text: "Her teacher wants it for the class", at: NOW }, undefined, NOW, "en")).toBe("You said her teacher wants it for the class");
    expect(out.idea.sources.map((source) => sourceText(source, undefined, NOW, "en"))).toEqual(["You said Cheesy Carl keeps DMing you", "@natgeo's reel from Tuesday did 4× their usual"]);
  });
  it("says of a reel only what was measured, never the shape somebody picked for it", () => {
    const out = checkIdea(good, { ...known, measured: { NEW1: { seconds: 48 } } }, [], NOW);
    expect("idea" in out ? sourceText(out.idea.sources[1], undefined, NOW, "en") : out.error).toBe("@natgeo's reel from Tuesday did 4× their usual. 48 seconds long.");
  });
  it("refuses none, a made-up id, and a page the search never returned", () => {
    expect(errorOf({ ...good, sources: [] })).toMatch(/No source, no idea/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-9" }] })).toMatch(/no memory line/);
    expect(errorOf({ ...good, sources: [{ kind: "reel", id: "FAKE", take: "a list, one thing at a time" }] })).toMatch(/No reel/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-1" }, { kind: "web", id: "https://made.up/x", take: "lists" }] })).toMatch(/did not come from your search/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-1" }, { kind: "questions", id: "NEW1", take: "how they found it", questionIds: ["nope"] }] })).toMatch(/None of those/);
  });
  it("takes a past video by the id memory_read shows", () => {
    expect(errorOf({ ...good, sources: [{ kind: "video", id: "video:v-1" }, { kind: "reel", id: "NEW1", take: "a list, one thing at a time" }] })).toBe("");
  });
  it("a stored card without a source is never shown", () => {
    localStorage.setItem("cobble-ideas", JSON.stringify([{ id: "x", idea: "Something", sources: [], at: NOW, state: "open" }]));
    expect(waitingIdeas()).toEqual([]);
  });
  it("with nothing from their life it needs a tiny question", () => {
    const fromReel = { idea: "Three small things from the week, one shot each", sources: [{ kind: "reel", id: "NEW1", take: "a list, one thing at a time" }] };
    expect(errorOf(fromReel)).toMatch(/Add ask/);
    expect(errorOf({ ...fromReel, sources: [{ kind: "memory", id: "m-2" }] })).toMatch(/Add ask/);
    expect(errorOf({ ...fromReel, ask: { question: "Anything surprise you this week?", answers: ["Yes, one thing", "Not really"] } })).toBe("");
  });
  it("counts the viewers who asked from the comments themselves", () => {
    const out = checkIdea({ ...good, sources: [{ kind: "memory", id: "m-1" }, { kind: "questions", id: "NEW1", take: "how it was made", questionIds: ["q1", "q2", "zz"] }] }, known, [], NOW);
    expect("idea" in out && sourceText(out.idea.sources[1])).toBe("2 viewers on @natgeo's reel asked about how it was made");
  });
});

describe("no made-up facts, no copied words", () => {
  it("refuses a claim about them that no source says", () => {
    expect(errorOf({ ...good, idea: "Why you quit after Cheesy Carl's DMs" })).toMatch(/“you quit”/);
    expect(errorOf({ ...good, idea: "Cheesy Carl keeps coming up, on camera" })).toMatch(/keeps coming/);
    expect(errorOf({ ...good, idea: "Cheesy Carl's DMs, read by your cofounder" })).toMatch(/“your cofounder”/);
    expect(errorOf({ ...good, idea: "Cheesy Carl sent 37 DMs, read them all" })).toMatch(/number 37/);
  });
  it("lets the sources' own facts and a video's shape through", () => {
    expect(errorOf({ ...good, idea: "Cheesy Carl's DMs in 5 shots" })).toBe("");
    expect(errorOf({ idea: "The one bug left from the 50 you fixed", sources: [{ kind: "video", id: "I fixed 50 bugs live" }] })).toBe("");
  });
  it("says something does well only when its numbers say so", () => {
    const quiet = [{ kind: "memory", id: "m-1" }, { kind: "reel", id: usual[0].code, take: "a list, one thing at a time" }];
    expect(errorOf({ ...good, sources: quiet, idea: "Cheesy Carl's DMs as a list that is working" })).toMatch(/no source's numbers say that/);
    expect(errorOf({ ...good, sources: quiet })).toBe("");
    expect(errorOf(good)).toBe("");
  });
  it("only the newest video is their last one", () => {
    const two = { ...known, videos: [{ id: "v-2", name: "The kettle", text: "The kettle" }, ...known.videos] };
    const last = (id: string) => { const out = checkIdea({ ...good, idea: "A follow-up to your last video, with Cheesy Carl", sources: [{ kind: "memory", id: "m-1" }, { kind: "video", id }] }, two, [], NOW); return "error" in out ? out.error : ""; };
    expect(last("v-1")).toMatch(/“The kettle” is their last video/);
    expect(last("v-2")).toBe("");
  });
  it("asks before it promises a how or steps they never told", () => {
    const how = { ...good, idea: "Answering Cheesy Carl, step by step" };
    expect(errorOf(how)).toMatch(/Add ask with one tiny question/);
    expect(errorOf({ ...how, ask: { question: "What do you do first?", answers: ["Read it twice", "Nothing yet"] } })).toBe("");
  });
  it("keeps an idea to one line", () => {
    expect(errorOf({ ...good, idea: "Read all of Cheesy Carl's DMs out loud to the camera one after another with one card for each and an answer" })).toMatch(/at most 12 words/);
  });
  it("refuses five words in a row from a creator, in the idea or in take", () => {
    expect(errorOf({ ...good, idea: "The secret life of the snow leopard, but it's Cheesy Carl" })).toMatch(/wording/);
    expect(errorOf({ ...good, sources: [{ kind: "memory", id: "m-1" }, { kind: "reel", id: "NEW1", take: "nobody had filmed this animal" }] })).toMatch(/one of/);
  });
});

describe("Home's cards", () => {
  const many = ["Read Cheesy Carl's DMs out loud", "Answer Cheesy Carl on camera", "Hold up a card for each of the three things"].map((idea) => ({ idea, sources: [{ kind: "memory", id: "m-1" }] }));
  it("at most 3, newest first", () => {
    addIdeas(many.slice(0, 2), known, NOW);
    addIdeas([many[2], { ...many[0], idea: "A one-minute tour of one day" }], known, NOW + DAY);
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
    expect(nudgeText(at(6).nudge!)).toBe("Fancy something quick this week?");
    expect(at(31).nudge).toBeNull();
    expect(nudgeFor({ now: NOW + DAY, reels: [], lastVideo: { id: "v", at: NOW - 6 * DAY }, state: at(6).state }).nudge).toBeNull();
  });
  it("nothing real, nothing said", () => {
    expect(nudgeFor({ now: NOW, reels: usual, state: empty }).nudge).toBeNull();
  });
});

/** Prompt 29: each of these was in a real run on five made-up founders, and nobody had said it. */
describe("what nobody told Cobble stays out", () => {
  const groomer: Known = { ...known, memory: [
    { id: "g-1", kind: "life", text: "A groomer in Leeds asked for text reminders, and you built them", said: "A groomer in Leeds emailed asking for text reminders so I built them.", at: NOW },
    { id: "g-2", kind: "life", text: "You both still have day jobs", said: "we both still have day jobs", at: NOW },
    { id: "g-3", kind: "life", text: "Your grandmother corrected the word for bread", said: "She corrected my word for bread.", at: NOW },
  ], videos: [{ id: "v-1", name: "One email became a feature", text: "One email became a feature · format: before and after" }] };
  const error = (raw: object) => { const out = checkIdea({ sources: [{ kind: "memory", id: "g-1" }], ...raw }, groomer, [], NOW); return "error" in out ? out.error : ""; };
  const ask = { question: "Did they tell you how it went?", answers: ["Yes", "Not yet"] };

  it("not what a past video held, left out or ended on", () => {
    for (const idea of ["The text reminders your last video only touched", "The groomer in Leeds, after the video ended", "The part of the text reminders that video didn't show"]) {
      expect(error({ idea, sources: [{ kind: "memory", id: "g-1" }, { kind: "video", id: "v-1" }], ask }), idea).toMatch(/past video/);
    }
  });
  it("not whether somebody is he or she, unless they said so", () => {
    expect(error({ idea: "The groomer in Leeds and the text reminders", ask: { ...ask, question: "Did she tell you how it went?" } })).toMatch(/“they”/);
    expect(error({ idea: "The groomer in Leeds and the text reminders", ask })).toBe("");
    expect(error({ idea: "The word for bread my grandmother corrected", sources: [{ kind: "memory", id: "g-3" }] })).toBe("");
  });
  it("not when they work, or that it helped", () => {
    expect(error({ idea: "A quiet look at the tool you build after work", sources: [{ kind: "memory", id: "g-2" }], ask })).toMatch(/after work/);
    expect(error({ idea: "What the text reminders did for the Leeds groomer", ask })).toMatch(/result/);
  });
  it("not a reel described in the agent's words: a shape from the list, or no reel", () => {
    const from = (take: string) => error({ idea: "The groomer in Leeds and the text reminders", sources: [{ kind: "memory", id: "g-1" }, { kind: "reel", id: "NEW1", take }], ask });
    for (const take of ["a question spoken early, one take, no cuts", "a short spoken line at each step", "captions one word at a time"]) expect(from(take), take).toMatch(/one of: “a list/);
    expect(from("Before and after")).toBe("");
  });
  it("not a thing or a place they never named, unless the question asks whether it is there", () => {
    const said = ["pedal", "guitar", "lunch", "box", "sold", "forty"];
    expect(wordsNobodySaid("Follow one of the forty pedals from bench to buyer", said)).toEqual(["bench", "buyer"]);
    expect(wordsNobodySaid("One pedal, start to finish, told in three shots on screen", said)).toEqual([]);
    expect(wordsNobodySaid("One pedal on the bench, hands close up", said, { question: "Is there a bench we can film?", answers: ["Yes", "No"] })).toEqual([]);
    expect(wordsNobodySaid("One pedal on the bench, hands close up", said, { question: "What is on the bench?", answers: ["A pedal", "Nothing"] })).toEqual(["bench"]);
    expect(error({ idea: "You and the groomer in Leeds at the front desk", ask })).toMatch(/“desk”: they never said that/);
  });
  it("not an answer they never gave: the line says what is filmed", () => {
    for (const idea of ["What changed in the text reminders after the groomer in Leeds", "Why the groomer in Leeds needed text reminders", "How the text reminders got to Leeds"]) expect(error({ idea, ask }), idea).toMatch(/promises an answer|result/);
    expect(error({ idea: "Text reminders nobody else has, for a groomer in Leeds", ask })).toMatch(/nobody measured/);
    expect(error({ idea: "The groomer in Leeds and the text reminders, told in three shots", ask })).toBe("");
  });
  it("“Not yet” is a plain no: they never said they would", () => {
    const answers = (given: string[]) => { const out = checkIdea({ ...good, ask: { question: "Did you read one out?", answers: given } }, known, [], NOW); return "error" in out ? out.error : out.idea.ask?.answers; };
    expect(answers(["Yes", "Not yet", "Partly"])).toEqual(["Yes", "No", "Partly"]);
    expect(answers(["Yes", "Not yet", "No"])).toEqual(["Yes", "Not yet", "No"]);
  });
  it("not a trip nobody said they made", () => {
    expect(unsaid("Taking wool to the Bristol shop, told in order", "", [], "A shop in Bristol sold out of it")).toMatch(/taking/);
    expect(unsaid("Carrying soil up the stairs, told in order", "", [], "You carried 40 bags of soil up the stairs")).toBeNull();
    expect(unsaid("Taking the boat to the lake", "", [], "I took the boat to the lake")).toBeNull();
    expect(unsaid("The wool in the Bristol shop, in one take", "", [], "A shop in Bristol sold out of it")).toBeNull();
    expect(unsaid("One slow shot, going back to the start", "", [], "I dye wool")).toBeNull();
  });
  it("not a question they are said to have", () => {
    expect(unsaid("You ask your plugin question to camera, in one take.", "", [], "I make a plugin for photographers")).toMatch(/a question about/);
    expect(unsaid("A question about your plugin, to camera", "", [], "I make a plugin for photographers")).toBeNull();
    expect(unsaid("Your question, read out", "", [], "I got a question about refunds")).toBeNull();
  });
  it("not a question that takes something for granted, unless an answer can say no", () => {
    const life = "I sell candles at a Saturday market";
    expect(takesForGranted("Where do you make your candles?", ["At home", "In a workshop", "Somewhere else"], life)).toMatch(/for granted/);
    expect(takesForGranted("Where do you make your candles?", ["At home", "I don't make them"], life)).toBeNull();
    expect(takesForGranted("Did you finish the studio's map?", ["Yes", "Still working", "Not yet"], "A game studio asked you for a map")).toMatch(/“finish”/);
    expect(takesForGranted("Did you finish the studio's map?", ["Yes", "I never started"], "A game studio asked you for a map")).toBeNull();
    expect(takesForGranted("Have you started printing the hotel's 300 tiles?", ["Not yet", "Still printing", "All done"], "A hotel asked for 300 tiles")).toMatch(/“started”/);
    expect(takesForGranted("Have you started on the tiles?", ["Not yet", "I'm not doing it"], "A hotel asked for 300 tiles")).toBeNull();
    expect(takesForGranted("Are you printing the hotel's tiles?", ["Yes", "No"], "A hotel asked for 300 tiles")).toBeNull();
    expect(takesForGranted("Did you make the studio's map?", ["Yes", "No"], "A game studio asked you for a map")).toBeNull();
    expect(takesForGranted("Did you finish it?", ["Yes", "No"], "I'm trying to finish my grandad's boat")).toBeNull();
    expect(takesForGranted("What does Alex bring you?", ["Bike parts", "Customers' bikes", "Something else"], "A courier called Alex comes every Friday")).toMatch(/for granted/);
    expect(takesForGranted("What does Alex bring you?", ["Bike parts", "Nothing"], "A courier called Alex comes every Friday")).toBeNull();
    expect(takesForGranted("Does Alex bring you anything?", ["Yes", "Sometimes"], "A courier called Alex comes every Friday")).toBeNull();
    expect(takesForGranted("Do you sew the bags by hand?", ["Yes, by hand", "On a machine", "Both"], "I make bags out of old sails")).toMatch(/“sew”/);
    expect(takesForGranted("Do you sew the bags by hand?", ["By hand", "I don't sew them"], "I make bags out of old sails")).toBeNull();
    expect(takesForGranted("Do you make the bags by hand?", ["By hand", "On a machine"], "I make bags out of old sails")).toBeNull();
    expect(takesForGranted("Where do you sell them?", ["The market", "Online"], life)).toBeNull();
    expect(takesForGranted("What do you want people to feel?", ["Calm", "Curious"], life)).toBeNull();
  });
});
