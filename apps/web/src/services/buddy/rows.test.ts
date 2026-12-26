import "../../test/install-local-storage-mock";
import { beforeEach, describe, expect, it } from "vitest";
import type { Idea } from "./ideas";
import type { KnownLine } from "./knows";
import { OPEN_QUESTIONS } from "./open-questions";
import { rowProblem, sameQuestion, shapeProblem } from "./row-check";
import { dealRows, forgetRows, lifeRows, notThisOne, pool, readRows, rowsPrompt, type DealFacts } from "./rows";

const NOW = Date.UTC(2026, 11, 26);
const life = (id: string, text: string, said = text): KnownLine => ({ id, kind: "life", text, said, at: NOW - 1000 }) as KnownLine;
const CARL = life("m1", "a user called Carl keeps writing to you about bugs", "Carl keeps writing to me about bugs");
const idea = (id: string, question: string, more: Partial<Idea> = {}): Idea => ({
  id, idea: `Idea ${id}`, sources: [{ kind: "reel", id: "r", handle: "reefcity", url: "https://www.instagram.com/reel/r/", postedAt: null, likes: null, known: 0 }], ask: { question, answers: [] }, at: NOW, state: "open", ...more,
});
const facts = (over: Partial<DealFacts> = {}): DealFacts => ({ ideas: [], lines: [], creators: [], name: "", myHandle: "", gone: [], shown: {}, answered: {}, now: NOW, ...over });
const asked = (over?: Partial<DealFacts>) => dealRows(facts(over)).map((row) => row.question);

beforeEach(() => forgetRows());

describe("a row's shape", () => {
  it("every open question passes the rule, and no two ask the same", () => {
    for (const { question } of OPEN_QUESTIONS) expect(shapeProblem(question), question).toBeNull();
    for (const a of OPEN_QUESTIONS) for (const b of OPEN_QUESTIONS) if (a !== b) expect(sameQuestion(a.question, b.question), `${a.question} / ${b.question}`).toBe(false);
  });
  it("refuses commands, long ones, two in one, and ones that are no question", () => {
    expect(shapeProblem("Build something small to fix one person's everyday problem, then hand it over on camera")).toContain("words");
    expect(shapeProblem("Film your desk?")).toContain("doesn't start like a question");
    expect(shapeProblem("What broke this week")).toContain("not one question");
    expect(shapeProblem("What broke? Who fixed it?")).toContain("not one question");
  });
});

describe("a row from the agent", () => {
  const known = { memory: [CARL], videos: [], reels: [], about: "" } as never;
  it("may use their words and everyday ones, and nothing else", () => {
    expect(rowProblem({ question: "What did Carl say this time?" }, known)).toBeNull();
    expect(rowProblem({ question: "Who could you build something tiny for?", answers: ["A friend", "Family", "A customer"] }, known)).toBeNull();
    expect(rowProblem({ question: "What did your investor say?" }, known)).toContain("investor");
  });
  it("taps are kinds of answer, never a guess", () => {
    expect(rowProblem({ question: "What did Carl say this time?", answers: ["The login bug", "The logo"] }, known)).toContain("guesses their answer");
    expect(rowProblem({ question: "What did Carl say this time?", answers: ["3 bugs"] }, known)).toContain("too exact");
  });
  it("is not one they had, or said no to", () => {
    expect(rowProblem({ question: "What broke this week?" }, known, [idea("a", "What broke this week?")])).toContain("already asked");
    expect(rowProblem({ question: "What broke this week?" }, known, [idea("a", "What broke this week?", { state: "dismissed" })])).toContain("said no");
  });
});

describe("dealing", () => {
  it("nothing known: three open questions", () => {
    const rows = dealRows(facts());
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.key.startsWith("open:") && row.from === null)).toBe(true);
  });
  it("one row is from their life whenever something is known, even beside three ideas", () => {
    expect(asked({ lines: [CARL] })).toContain("What did Carl say this time?");
    const three = [idea("a", "What broke this week?"), idea("b", "Who helped you lately?"), idea("c", "What surprised you this week?")];
    const rows = dealRows(facts({ ideas: three, lines: [CARL] }));
    expect(rows).toHaveLength(3);
    expect(rows.filter((row) => row.life)).toHaveLength(1);
  });
  it("only asks what somebody said when they are known to say things", () => {
    expect(lifeRows([CARL]).map((row) => row.question)).toEqual(["What did Carl say this time?", "What would you show Carl first?"]);
    expect(lifeRows([life("m2", "you share a flat with Carl", "I share a flat with Carl")]).map((row) => row.question)).toEqual(["What's new with Carl?", "What would you show Carl first?"]);
  });
  it("asks after something they did, and leaves out what is too long or too private", () => {
    const row = (text: string) => lifeRows([life("m3", text)]).map((one) => one.question);
    expect(row("you left your job in March")).toEqual(["What changed after you left your job?"]);
    expect(row("you're building the app alone")).toEqual([]);
    expect(row("you left your husband in March")).toEqual([]);
    expect(row("you rewrote the whole onboarding flow three times and hate it")).toEqual([]);
    for (const text of ["you left your job in March", "you shipped the app"]) for (const one of row(text)) expect(shapeProblem(one), one).toBeNull();
  });
  it("never shows two that ask the same, a command, or one they said no to", () => {
    const rows = dealRows(facts({ ideas: [idea("a", "What broke this week?"), idea("b", "Film the 3 am email")] }));
    expect(rows.filter((row) => sameQuestion(row.question, "What broke this week?"))).toHaveLength(1);
    expect(rows.map((row) => row.question)).not.toContain("Film the 3 am email");
    expect(pool(facts({ gone: ["open:broke"] })).map((row) => row.key)).not.toContain("open:broke");
  });
  it("shows ones that have not been seen first", () => {
    const first = dealRows(facts());
    const next = dealRows(facts({ shown: Object.fromEntries(first.map((row) => [row.key, NOW])) }));
    expect(next.some((row) => first.some((other) => other.key === row.key))).toBe(false);
  });
  it("an open question counts as asked once an idea asked the same", () => {
    const asks = (shown: Record<string, number>) => dealRows(facts({ ideas: [idea("a", "Is there a part people keep asking about?", { state: "planned" })], shown }), 20).map((row) => row.key);
    expect(asks({}).indexOf("open:asked")).toBeLessThan(OPEN_QUESTIONS.length - 1);
    expect(asks({ a: NOW }).at(-1)).toBe("open:asked");
  });
  it("✕ is kept", () => {
    notThisOne(dealRows(facts())[0]);
    expect(readRows().gone).toEqual(["open:broke"]);
  });
  it("tells the agent what they know, never a creator's own words", () => {
    const prompt = rowsPrompt([CARL], [], [idea("a", "What broke this week?", { state: "dismissed" })], ["Who helped you lately?"]);
    expect(prompt).toContain("memory m1");
    expect(prompt).toContain("They said no to these, so nothing like: “What broke this week?”");
    expect(prompt).toContain("“Who helped you lately?”");
  });
});
