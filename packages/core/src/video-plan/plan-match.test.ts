import { describe, expect, it } from "vitest";
import { findAttempts } from "./plan-match-align";
import { expandWord, normaliseText, normaliseWords, type TimedWord } from "./plan-match-normalise";
import { judgeLine, pickAttempt, type Candidate } from "./plan-match-pick";
import { matchCounts, matchPlan, unusedMedia, type MatchClip } from "./plan-match";
import { makePlanLine } from "./plan-state";
import type { LineMatch, PlanLine } from "./plan-types";

/** Words of `text` from `start`, 0.35 s each; "|" is a 2 s pause, "/" a 0.8 s one. */
function say(text: string, start = 0): TimedWord[] {
  const out: TimedWord[] = [];
  let at = start;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (w === "|") {
      at += 2;
      continue;
    }
    if (w === "/") {
      at += 0.8;
      continue;
    }
    out.push({ text: w, start: at, end: at + 0.3 });
    at += 0.35;
  }
  return out;
}

const talking = (mediaId: string, text: string, order = 0, start = 0): MatchClip => ({
  mediaId,
  name: `${mediaId}.mov`,
  kind: "talking",
  duration: 120,
  order,
  words: say(text, start),
});

const line = (id: string, text: string, extra: Partial<PlanLine> = {}) => makePlanLine({ text, ...extra }, id);

describe("normalise", () => {
  it("lowercases and strips punctuation", () => {
    expect(normaliseText("Hello, World! It's done.")).toEqual(["hello", "world", "it", "is", "done"]);
  });

  it("makes numbers and number words the same", () => {
    expect(normaliseText("16 days")).toEqual(normaliseText("sixteen days"));
    expect(normaliseText("1,000 users")).toEqual(["1000", "users"]);
    expect(normaliseText("a thousand users")).toEqual(["1000", "users"]);
    expect(normaliseText("one thousand users")).toEqual(["1000", "users"]);
    expect(normaliseText("twenty-six")).toEqual(["26"]);
    expect(normaliseText("one hundred and five")).toEqual(["105"]);
    expect(normaliseText("2.5 million")).toEqual(["2500000"]);
    expect(normaliseText("$5")).toEqual(["5", "dollars"]);
    expect(normaliseText("50%")).toEqual(["50", "percent"]);
    expect(normaliseText("twenty twenty")).toEqual(["20", "20"]);
  });

  it("makes common contractions the same", () => {
    expect(normaliseText("that's it")).toEqual(normaliseText("that is it"));
    expect(normaliseText("don't")).toEqual(["do", "not"]);
    expect(normaliseText("can't")).toEqual(normaliseText("cannot"));
    expect(normaliseText("I'm, we're, they've, you'll, she'd")).toEqual(["i", "am", "we", "are", "they", "have", "you", "will", "she", "would"]);
    expect(normaliseText("gonna")).toEqual(["going", "to"]);
    expect(normaliseText("John’s laptop")).toEqual(["johns", "laptop"]);
    expect(expandWord("Let's")).toEqual(["let", "us"]);
  });

  it("drops fillers, and 'like' only when it opens an utterance", () => {
    expect(normaliseText("Um, uh, I built it")).toEqual(["i", "built", "it"]);
    expect(normaliseText("Like, I built it")).toEqual(["i", "built", "it"]);
    expect(normaliseText("I like it. Like I said")).toEqual(["i", "like", "it", "i", "said"]);
    // In a transcript, "like" after a pause opens an utterance.
    expect(normaliseWords([{ text: "so", start: 0, end: 0.3 }, { text: "like", start: 1, end: 1.2 }, { text: "this", start: 1.25, end: 1.5 }]).map((t) => t.norm)).toEqual(["so", "this"]);
  });

  it("keeps each token's source time, joined numbers spanning their words", () => {
    const tokens = normaliseWords([{ text: "a", start: 1, end: 1.1 }, { text: "thousand", start: 1.2, end: 1.6 }, { text: "users", start: 1.7, end: 2 }]);
    expect(tokens.map((t) => [t.norm, t.start, t.end])).toEqual([["1000", 1, 1.6], ["users", 1.7, 2]]);
  });
});

describe("alignment", () => {
  const lineTokens = normaliseText("The battery lasts for about nine hours");

  it("finds every attempt in one clip as its own span", () => {
    const tokens = normaliseWords(say("the battery lasts for | the battery lasts for about nine hours | the battery lasts for about 9 hours"));
    const attempts = findAttempts(lineTokens, tokens);
    expect(attempts.map((a) => a.complete)).toEqual([false, true, true]);
    expect(attempts[1].sourceIn).toBeGreaterThan(attempts[0].sourceOut);
    expect(attempts[2].coverage).toBe(1);
  });

  it("a span runs from the first matched word's start to the last one's end", () => {
    const words = say("um so the battery lasts for about nine hours you know");
    const [a] = findAttempts(lineTokens, normaliseWords(words));
    expect(a.sourceIn).toBe(words[2].start);
    expect(a.sourceOut).toBe(words[8].end);
  });

  it("counts a repeated word inside an attempt as a false start", () => {
    const [a] = findAttempts(lineTokens, normaliseWords(say("the battery lasts for, uh, for about nine hours")));
    expect(a.complete).toBe(true);
    expect(a.falseStarts).toBe(1);
    expect(a.score).toBeLessThan(1);
  });

  it("does not stitch two attempts across a long pause", () => {
    const tokens = normaliseWords(say("the battery lasts for | | | about nine hours"));
    const attempts = findAttempts(lineTokens, tokens);
    expect(attempts.every((a) => !a.complete || a.closeness < 1)).toBe(true);
  });

  it("matches near spellings and words split in two", () => {
    const [a] = findAttempts(normaliseText("I wrote the backend in Typescript"), normaliseWords(say("I wrote the back end in TypeScripts")));
    expect(a.complete).toBe(true);
  });

  it("a last word said unclearly still ends the span: the cut never stops one word short (prompt 29, a real clip)", () => {
    const planned = normaliseText("But my last startup failed, it got 23 users.");
    const words = say("But my last startup failed, it got 23 usups. | so anyway");
    const [a] = findAttempts(planned, normaliseWords(words));
    expect(a.sourceOut).toBe(words[8].end);
    expect(a.complete).toBe(true);
    // The first word the same way.
    const start = say("Bat my last startup failed, it got 23 users.");
    expect(findAttempts(planned, normaliseWords(start))[0].sourceIn).toBe(start[0].start);
  });

  it("does not take in the next sentence's word, a word after a breath, or a different number", () => {
    const planned = normaliseText("But my last startup failed, it got 23 users.");
    const end = (text: string) => {
      const words = say(text);
      return words.findIndex((w) => w.end === findAttempts(planned, normaliseWords(words))[0].sourceOut);
    };
    expect(end("But my last startup failed, it got 23 anyway let us go")).toBe(7);
    expect(end("But my last startup failed, it got 23 | usups")).toBe(7);
    expect(end("But my last startup failed, it got 24 usups")).toBe(6);
  });

  it("ignores noise: a two-word phrase is not an attempt at a long line", () => {
    expect(findAttempts(lineTokens, normaliseWords(say("about nine")))).toEqual([]);
  });
});

function cand(partial: Partial<Candidate>): Candidate {
  return {
    firstToken: 0,
    lastToken: 0,
    sourceIn: 0,
    sourceOut: 1,
    matched: 10,
    lineWords: 10,
    coverage: 1,
    order: 1,
    closeness: 1,
    score: 1,
    falseStarts: 0,
    extraWords: 0,
    complete: true,
    mediaId: "m",
    clipOrder: 0,
    ...partial,
  };
}

describe("pick and status", () => {
  it("the last complete attempt wins when they are equal, and the line is matched", () => {
    const a = cand({ sourceIn: 1 });
    const b = cand({ sourceIn: 5 });
    expect(pickAttempt([a, b])).toBe(b);
    expect(judgeLine([a, b]).status).toBe("matched");
  });

  it("'last' runs across clips in import order", () => {
    const early = cand({ clipOrder: 0, sourceIn: 50 });
    const late = cand({ clipOrder: 1, sourceIn: 1 });
    expect(pickAttempt([late, early])).toBe(late);
  });

  it("a complete attempt beats a later partial one", () => {
    const full = cand({ sourceIn: 1 });
    const short = cand({ sourceIn: 5, complete: false, coverage: 0.6, score: 0.6 });
    expect(pickAttempt([full, short])).toBe(full);
    expect(judgeLine([full, short]).status).toBe("matched");
  });

  it("fewer false starts beats more; a later attempt with a stumble close behind asks the person", () => {
    const clean = cand({ sourceIn: 1 });
    const stumble = cand({ sourceIn: 5, falseStarts: 1, score: 0.91 });
    expect(pickAttempt([clean, stumble])).toBe(clean);
    const verdict = judgeLine([clean, stumble]);
    expect(verdict.status).toBe("choose");
    expect(verdict.ranked[0]).toBe(clean);
    expect(verdict.ranked[1]).toBe(stumble);
  });

  it("an earlier attempt with a stumble does not ask: the clean one is also the last", () => {
    const stumble = cand({ sourceIn: 1, falseStarts: 1, score: 0.89 });
    const clean = cand({ sourceIn: 5 });
    expect(judgeLine([stumble, clean]).status).toBe("matched");
  });

  it("a later attempt far behind does not ask", () => {
    const clean = cand({ sourceIn: 1 });
    const messy = cand({ sourceIn: 5, falseStarts: 3, score: 0.6 });
    expect(judgeLine([clean, messy]).status).toBe("matched");
  });

  it("only a partial attempt: offered as Pick one above the bar, otherwise Missing", () => {
    expect(judgeLine([cand({ complete: false, coverage: 0.7, score: 0.7 })]).status).toBe("choose");
    expect(judgeLine([cand({ complete: false, coverage: 0.5, score: 0.5 })]).status).toBe("missing");
    expect(judgeLine([]).status).toBe("missing");
  });
});

describe("matchPlan", () => {
  const plan = [
    line("hook", "I built a habit tracker in sixteen days."),
    line("one", "Most habit apps ask for too much on day one."),
    line("two", "This line was never said by anyone."),
  ];

  it("one clip can hold several lines, and an unsaid line is Missing", () => {
    const clip = talking("a", "I built a habit tracker in 16 days | most habit apps ask for too much on day one");
    const { matches, unused } = matchPlan({ lines: plan, clips: [clip] });
    expect(matches.map((m) => m.status)).toEqual(["matched", "matched", "missing"]);
    expect(matches[0].speech!.sourceOut).toBeLessThan(matches[1].speech!.sourceIn);
    expect(matches[2].speech).toBeUndefined();
    expect(unused).toEqual([]);
    expect(matchCounts(matches)).toEqual({ matched: 2, needsYou: 0, missing: 1 });
  });

  it("never uses one span for two lines; the line that says more keeps it", () => {
    const lines = [line("short", "Mine asks one question each morning"), line("long", "Mine asks one question each morning and that's it")];
    const clip = talking("a", "mine asks one question each morning and that is it");
    const { matches } = matchPlan({ lines, clips: [clip] });
    expect(matches.find((m) => m.lineId === "long")!.status).toBe("matched");
    expect(matches.find((m) => m.lineId === "short")!.status).toBe("missing");
  });

  it("the last complete attempt across clips wins", () => {
    const first = talking("a", "I built a habit tracker in 16 days", 0);
    const second = talking("b", "I built a habit tracker in sixteen days", 1);
    const { matches, unused } = matchPlan({ lines: [plan[0]], clips: [first, second] });
    expect(matches[0].speech!.mediaId).toBe("b");
    expect(matches[0].candidates.map((c) => c.mediaId)).toEqual(["b", "a"]);
    expect(unused).toEqual(["a"]);
  });

  it("never moves what the person chose, and keeps its span theirs", () => {
    const clip = talking("a", "I built a habit tracker in 16 days | I built a habit tracker in 16 days");
    const first = matchPlan({ lines: [plan[0]], clips: [clip] }).matches[0];
    const earlier = first.candidates[1];
    const chosen: LineMatch = { ...first, speech: earlier, chosenBy: "person", status: "matched" };
    const again = matchPlan({ lines: [plan[0]], clips: [clip], previous: [chosen] }).matches[0];
    expect(again).toEqual(chosen);
  });

  it("re-matches only the lines asked for", () => {
    const clip = talking("a", "I built a habit tracker in 16 days | most habit apps ask for too much on day one");
    const before = matchPlan({ lines: plan, clips: [clip] }).matches;
    const edited = [plan[0], plan[1], { ...plan[2], text: "Most habit apps ask for too much" }];
    const sentinel: LineMatch = { ...before[0], confidence: 0.123 };
    const after = matchPlan({ lines: edited, clips: [clip], previous: [sentinel, before[1], before[2]], onlyLineIds: ["two"] }).matches;
    expect(after[0]).toEqual(sentinel);
    expect(after[1]).toEqual(before[1]);
    // Its words are inside line one's span, which stays line one's.
    expect(after[2].status).toBe("missing");
  });

  it("a line with no transcript yet is Missing; a clip with no words is unused", () => {
    const silent: MatchClip = { mediaId: "x", name: "x.mov", kind: "talking", duration: 10, order: 0 };
    const { matches, unused } = matchPlan({ lines: [plan[0]], clips: [silent] });
    expect(matches[0].status).toBe("missing");
    expect(unused).toEqual(["x"]);
  });

  it("pictures: the shot note matches a file name; a 9 s clip gives the line's length", () => {
    const lines = [line("screen", "Here is the app on my screen", { layout: "face-top-screen-bottom", shotNote: "the habit app" })];
    const clips: MatchClip[] = [
      talking("t", "here is the app on my screen", 0),
      { mediaId: "s1", name: "Screen Recording habit app.mov", kind: "screen", duration: 9, order: 1 },
      { mediaId: "s2", name: "Screen Recording settings.mov", kind: "screen", duration: 9, order: 2 },
    ];
    const [m] = matchPlan({ lines, clips }).matches;
    expect(m.pictureStatus).toBe("matched");
    expect(m.picture!.mediaId).toBe("s1");
    const speechLength = m.speech!.sourceOut - m.speech!.sourceIn;
    expect(m.picture!.sourceOut - m.picture!.sourceIn).toBeCloseTo(speechLength, 3);
  });

  it("pictures: one unused clip of the right kind is suggested; two with no clue need a pick", () => {
    const lines = [line("b", "Coffee first", { layout: "broll-over-voice" })];
    const one: MatchClip[] = [{ mediaId: "b1", name: "IMG_0042.mov", kind: "broll", duration: 9, order: 0 }];
    expect(matchPlan({ lines, clips: one }).matches[0].pictureStatus).toBe("suggested");
    const two: MatchClip[] = [...one, { mediaId: "b2", name: "IMG_0043.mov", kind: "broll", duration: 9, order: 1 }];
    const m = matchPlan({ lines, clips: two }).matches[0];
    expect(m.pictureStatus).toBe("needs-pick");
    expect(m.picture).toBeUndefined();
  });

  it("pictures: descriptions win over file names, and the person's pick is kept", () => {
    const lines = [line("b", "My desk in the morning", { layout: "broll-over-voice", shotNote: "coffee" })];
    const clips: MatchClip[] = [
      { mediaId: "b1", name: "coffee.mov", kind: "broll", duration: 9, order: 0, description: "A city street at night" },
      { mediaId: "b2", name: "IMG_1.mov", kind: "broll", duration: 9, order: 1, description: "A desk with a coffee cup in morning light" },
    ];
    expect(matchPlan({ lines, clips }).matches[0].picture!.mediaId).toBe("b2");
    const previous: LineMatch[] = [{ lineId: "b", status: "missing", candidates: [], confidence: 0, chosenBy: "cobble", picture: { mediaId: "b1", sourceIn: 2, sourceOut: 6 }, pictureStatus: "matched", pictureChosenBy: "person" }];
    const kept = matchPlan({ lines, clips, previous }).matches[0];
    expect(kept.picture).toEqual({ mediaId: "b1", sourceIn: 2, sourceOut: 6 });
    expect(kept.pictureChosenBy).toBe("person");
  });

  it("unusedMedia counts the two candidates a Pick one line shows as in use", () => {
    const m: LineMatch = { lineId: "l", status: "choose", candidates: [{ mediaId: "a", sourceIn: 0, sourceOut: 1 }, { mediaId: "b", sourceIn: 0, sourceOut: 1 }, { mediaId: "c", sourceIn: 0, sourceOut: 1 }], speech: { mediaId: "a", sourceIn: 0, sourceOut: 1 }, confidence: 0.5, chosenBy: "cobble" };
    expect(unusedMedia([m], ["a", "b", "c", "d"])).toEqual(["c", "d"]);
  });
});
