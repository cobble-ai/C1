import { describe, expect, it } from "vitest";
import {
  checkScript, countWords, DEFAULT_SCRIPT_RULES, normalizeScriptRules, spokenNumbers, startingConnector,
} from "./plan-script-rules";
import {
  DEFAULT_WORDS_PER_SECOND, estimateLength, lengthWords, rateSample, rateSource, speakingRate, type TimedWord,
} from "./plan-script-length";
import { checklistText, groupByShot, shotKey } from "./plan-script-checklist";
import { overwriteConflicts, overwriteQuestion } from "./plan-script-guard";
import { makePlanLine } from "./plan-state";
import { assignRole, positionalRoles, structureProblem } from "./plan-script-structure";
import type { PlanLine } from "./plan-types";

const line = (text: string, extra: Partial<PlanLine> = {}, id?: string) => makePlanLine({ text, ...extra }, id ?? `l-${text.slice(0, 6)}-${Math.random()}`);

describe("script rule: lines move on with but or therefore", () => {
  it("warns on and then, and, also and plus at the start of a line", () => {
    for (const start of ["And then it broke.", "and the next day", "Also, it was slow.", "Plus there is a price.", "“And then” he left"]) {
      const w = checkScript({ lines: [line(start)] }).filter((x) => x.rule === "connector");
      expect(w, start).toHaveLength(1);
      expect(w[0].fixable).toBe(true);
    }
  });
  it("names and then before and", () => {
    expect(startingConnector("And then we left")).toBe("and then");
    expect(startingConnector("And we left")).toBe("and");
  });
  it("does not warn on words that merely start with those letters, or on a connector later in the line", () => {
    for (const ok of ["Android is fine.", "Anderson said so.", "Pluses and minuses.", "But then it broke and we left.", "Alsop wrote it.", "Andy did it"]) {
      expect(checkScript({ lines: [line(ok)] }).filter((x) => x.rule === "connector"), ok).toHaveLength(0);
    }
  });
  it("can be turned off", () => {
    const rules = { ...DEFAULT_SCRIPT_RULES, connector: { on: false, limit: 0 } };
    expect(checkScript({ lines: [line("And then it broke.")], rules })).toHaveLength(0);
  });
});

describe("script rule: the hook is at most 12 words", () => {
  const twelve = "one two three four five six seven eight nine ten eleven twelve";
  it("accepts 12 words and warns on 13", () => {
    expect(checkScript({ lines: [line(twelve, { role: "hook" })] }).filter((w) => w.rule === "hookWords")).toHaveLength(0);
    const warnings = checkScript({ lines: [line(`${twelve} thirteen`, { role: "hook" })] }).filter((w) => w.rule === "hookWords");
    expect(warnings).toHaveLength(1);
    expect(warnings[0].label).toBe("Hook");
    expect(warnings[0].message).toContain("13");
  });
  it("only applies to the hook", () => {
    expect(checkScript({ lines: [line(`${twelve} thirteen`)] }).filter((w) => w.rule === "hookWords")).toHaveLength(0);
  });
  it("takes the limit from the person's rules", () => {
    const rules = { ...DEFAULT_SCRIPT_RULES, hookWords: { on: true, limit: 5 } };
    expect(checkScript({ lines: [line("a b c d e f", { role: "hook" })], rules }).some((w) => w.rule === "hookWords")).toBe(true);
  });
});

describe("script rule: at most 2 spoken numbers", () => {
  it("counts digits and number words", () => {
    expect(spokenNumbers("I made 3 videos in two days")).toEqual(["3", "two"]);
    expect(spokenNumbers("10,000 views and 2.5 percent")).toEqual(["10000", "2.5"]);
  });
  it("counts a run of number words once", () => {
    expect(spokenNumbers("twenty one clips")).toEqual(["twenty one"]);
    expect(spokenNumbers("three hundred people")).toEqual(["three hundred"]);
    expect(spokenNumbers("a thousand tries")).toEqual(["thousand"]);
  });
  it("does not count the pronoun one or ordinals", () => {
    expect(spokenNumbers("No one knew. One of them left. The first one won.")).toEqual([]);
    expect(spokenNumbers("One thing is clear")).toEqual(["One"]);
  });
  it("is fine with two and warns on a third, naming the line of the third", () => {
    const lines = [line("I tried 3 tools.", {}, "a"), line("Two failed.", {}, "b")];
    expect(checkScript({ lines }).filter((w) => w.rule === "numbers")).toHaveLength(0);
    const w = checkScript({ lines: [...lines, line("The last cost 40 dollars.", {}, "c")] }).filter((x) => x.rule === "numbers");
    expect(w).toHaveLength(1);
    expect(w[0].lineId).toBe("c");
    expect(w[0].message).toContain("3 numbers");
  });
});

describe("script rule: length and long lines", () => {
  it("warns over 60 seconds, not at 60", () => {
    expect(checkScript({ lines: [], seconds: 60 }).filter((w) => w.rule === "length")).toHaveLength(0);
    const w = checkScript({ lines: [], seconds: 61 }).filter((x) => x.rule === "length");
    expect(w).toHaveLength(1);
    expect(w[0].lineId).toBeUndefined();
    expect(w[0].fixable).toBe(false);
  });
  it("skips the length rule when no estimate is given", () => {
    expect(checkScript({ lines: [] }).some((w) => w.rule === "length")).toBe(false);
  });
  it("warns on a line over 25 words and not on exactly 25", () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
    expect(checkScript({ lines: [line(words(25))] }).some((w) => w.rule === "lineWords")).toBe(false);
    const w = checkScript({ lines: [line(words(26), {}, "x")] }).filter((x) => x.rule === "lineWords");
    expect(w).toHaveLength(1);
    expect(w[0].lineId).toBe("x");
  });
  it("counts 2.5 and don't as one word each", () => {
    expect(countWords("It's 2.5 times, don't ask")).toBe(5);
  });
});

describe("script rules stored per person", () => {
  it("fills in what is missing and ignores nonsense", () => {
    expect(normalizeScriptRules(undefined)).toEqual(DEFAULT_SCRIPT_RULES);
    const rules = normalizeScriptRules({ hookWords: { on: false, limit: "x" }, numbers: { limit: 4 }, bogus: 1, length: 5 });
    expect(rules.hookWords).toEqual({ on: false, limit: 12 });
    expect(rules.numbers).toEqual({ on: true, limit: 4 });
    expect(rules.length).toEqual(DEFAULT_SCRIPT_RULES.length);
  });
});

describe("estimated length and the speaking rate", () => {
  const talk = (n: number, perWord: number, gap: number): TimedWord[] =>
    Array.from({ length: n }, (_, i) => ({ text: `w${i}`, start: i * (perWord + gap), end: i * (perWord + gap) + perWord }));

  it("uses 2.7 words a second when there is nothing to measure, and says so", () => {
    const rate = speakingRate([]);
    expect(rate).toMatchObject({ wordsPerSecond: DEFAULT_WORDS_PER_SECOND, source: "default", clips: 0 });
    expect(rateSource(rate)).toContain("the usual rate");
    const length = estimateLength([line("a b c d e f g h i j k l m n o p q r s t u v w x y z a b")], rate);
    expect(length.words).toBe(28);
    expect(length.seconds).toBeCloseTo(28 / 2.7, 5);
  });
  it("measures words over speaking time, counting a long pause as 0.35 s at most", () => {
    // 100 words, 0.2 s each, 0.1 s gaps: 99 gaps of 0.1 s plus 100 x 0.2 s.
    const steady = rateSample(talk(100, 0.2, 0.1));
    expect(steady.words).toBe(100);
    expect(steady.seconds).toBeCloseTo(100 * 0.2 + 99 * 0.1, 5);
    // The same words with 5 s gaps measure the same speed: pauses are capped.
    const paused = rateSample(talk(100, 0.2, 5));
    expect(paused.seconds).toBeCloseTo(100 * 0.2 + 99 * 0.35, 5);
    const rate = speakingRate([steady]);
    expect(rate.source).toBe("measured");
    expect(rate.wordsPerSecond).toBeCloseTo(100 / 29.9, 1);
    expect(rateSource(rate)).toContain("measured from 1 of your clips");
  });
  it("pools several clips and keeps the default when there are too few words", () => {
    expect(speakingRate([rateSample(talk(10, 0.3, 0.1))]).source).toBe("default");
    const pooled = speakingRate([rateSample(talk(30, 0.3, 0.1)), rateSample(talk(30, 0.3, 0.1))]);
    expect(pooled).toMatchObject({ source: "measured", clips: 2, words: 60 });
  });
  it("keeps a measured rate inside a believable range", () => {
    expect(speakingRate([{ words: 500, seconds: 10 }]).wordsPerSecond).toBe(5);
    expect(speakingRate([{ words: 500, seconds: 1000 }]).wordsPerSecond).toBe(1.2);
  });
  it("says the length in words", () => {
    expect(lengthWords(42.2)).toBe("42 s");
    expect(lengthWords(65)).toBe("1 min 5 s");
    expect(lengthWords(120)).toBe("2 min");
  });
});

describe("the shot checklist", () => {
  const plan = [
    line("Hook words", { role: "hook", layout: "face-close" }, "h"),
    line("one", { layout: "screen-only", shotNote: "the editor timeline" }, "a"),
    line("two", { layout: "screen-only", shotNote: "The editor timeline" }, "b"),
    line("three", { layout: "broll-over-voice", shotNote: "laptop, typing" }, "c"),
    line("closing", { role: "end", layout: "face-close" }, "e"),
  ];
  it("groups lines by shot in the order each first appears", () => {
    const groups = groupByShot(plan);
    expect(groups.map((g) => [g.title, g.lines])).toEqual([
      ["Face, close-up", "Hook, End"],
      ["Screen recording: the editor timeline", "lines 1 and 2"],
      ["B-roll: laptop, typing", "line 3"],
    ]);
    expect(groups[0].lineIds).toEqual(["h", "e"]);
  });
  it("gives a different note its own shot and the same face layout one", () => {
    expect(shotKey({ layout: "face-close" })).toBe("face-close");
    expect(shotKey({ layout: "broll-over-voice", shotNote: "A" })).not.toBe(shotKey({ layout: "broll-over-voice", shotNote: "B" }));
    expect(shotKey({ layout: "screen-only", shotNote: " the  Editor " })).toBe(shotKey({ layout: "screen-only", shotNote: "The editor" }));
  });
  it("lists a face-on-top layout with its screen note", () => {
    const [g] = groupByShot([line("x", { layout: "face-top-screen-bottom", shotNote: "stripe dashboard" })]);
    expect(g.title).toBe("Face on top, screen below: stripe dashboard");
  });
  it("copies as text with the ticks", () => {
    const groups = groupByShot(plan);
    expect(checklistText(groups, { [groups[1].key]: true })).toBe(
      ["[ ] Face, close-up (Hook, End)", "[x] Screen recording: the editor timeline (lines 1 and 2)", "[ ] B-roll: laptop, typing (line 3)"].join("\n"),
    );
  });
  it("is empty for an empty plan", () => {
    expect(groupByShot([])).toEqual([]);
    expect(checklistText([])).toBe("");
  });
});

describe("never overwriting the person's own words", () => {
  const current = [
    line("Mine one", { role: "hook", editedByPerson: true }, "a"),
    line("Agent two", {}, "b"),
    line("Mine three", { editedByPerson: true }, "c"),
  ];
  it("finds nothing when the person's lines come back unchanged, in any place or layout", () => {
    const next = [{ id: "c", text: "Mine three " }, { id: "a", text: "Mine one" }, { id: "b", text: "Agent rewritten" }];
    expect(overwriteConflicts(current, next)).toEqual([]);
  });
  it("finds a reworded line and a dropped line, with their labels", () => {
    const conflicts = overwriteConflicts(current, [{ id: "a", text: "Something else" }, { id: "b", text: "x" }]);
    expect(conflicts.map((c) => [c.lineId, c.label])).toEqual([["a", "Hook"], ["c", "2"]]);
    expect(overwriteQuestion(conflicts[1])).toBe("Line 2 is yours (“Mine three”).");
    expect(overwriteQuestion(conflicts[0])).toBe("The hook is yours (“Mine one”).");
  });
  it("treats a new id with the same words as an overwrite (the agent must pass the id to keep a line)", () => {
    expect(overwriteConflicts(current, [{ id: "z", text: "Mine one" }, { id: "b", text: "x" }, { id: "c", text: "Mine three" }]).map((c) => c.lineId)).toEqual(["a"]);
  });
});

describe("the shape of a script", () => {
  const roles = (...r: Array<"hook" | "line" | "end">) => r.map((role) => ({ role }));
  it("accepts an optional hook first, an optional end last", () => {
    expect(structureProblem(roles("hook", "line", "end"))).toBeNull();
    expect(structureProblem(roles("line", "line"))).toBeNull();
    expect(structureProblem(roles())).toBeNull();
  });
  it("names the problem in plain words", () => {
    expect(structureProblem(roles("line", "hook"))).toBe("The hook must be the first line.");
    expect(structureProblem(roles("hook", "hook"))).toBe("There can be only one hook.");
    expect(structureProblem(roles("end", "line"))).toBe("The end line must be the last line.");
    expect(structureProblem(roles("line", "end", "end"))).toBe("There can be only one end line.");
  });
  it("keeps roles by position after a drag", () => {
    expect(positionalRoles(4, true, true)).toEqual(["hook", "line", "line", "end"]);
    expect(positionalRoles(3, false, true)).toEqual(["line", "line", "end"]);
    expect(positionalRoles(1, true, true)).toEqual(["hook"]);
    expect(positionalRoles(0, true, true)).toEqual([]);
  });
  it("makes a line the hook, moving it first and demoting the old hook", () => {
    const lines = [{ id: "a", role: "hook" as const }, { id: "b", role: "line" as const }, { id: "c", role: "end" as const }];
    const result = assignRole(lines, "b", "hook");
    expect(result).toEqual({ ids: ["b", "a", "c"], roles: { a: "line", b: "hook", c: "end" } });
    const end = assignRole(lines, "a", "end");
    expect(end).toEqual({ ids: ["b", "c", "a"], roles: { a: "end", b: "line", c: "line" } });
    expect(assignRole(lines, "c", "line")).toEqual({ ids: ["a", "b", "c"], roles: { a: "hook", b: "line", c: "line" } });
    expect("problem" in assignRole(lines, "zz", "hook")).toBe(true);
  });
});
