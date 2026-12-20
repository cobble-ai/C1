import { describe, expect, it } from "vitest";
import { fillGap, isGapToken, openGapCount, openGaps, spokenLine, spokenPlan, spokenText, gapListProblem } from "./plan-gaps";
import { matchPlan, type MatchClip } from "./plan-match";
import { estimateLength, speakingRate } from "./plan-script-length";
import { checkScript } from "./plan-script-rules";
import { makePlanLine, validateVideoPlan } from "./plan-state";
import { parsePlanText } from "./plan-parse";

const line = (text: string, gaps?: Parameters<typeof makePlanLine>[0]["gaps"]) => makePlanLine({ id: "L1", text, gaps });

describe("gaps: parse", () => {
  it("finds a bracketed question as a gap, with its question and answers from the line", () => {
    const l = line("I lost [how many?] users in a week", [{ id: "g1", label: "how many?", question: "How many people got lost there?", options: ["A few", "About half", "Most"] }]);
    const gaps = openGaps(l);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ id: "g1", label: "how many?", question: "How many people got lost there?", options: ["A few", "About half", "Most"] });
    expect(l.text.slice(gaps[0].start, gaps[0].end)).toBe("[how many?]");
  });
  it("a question mark alone makes a gap; a stage direction is not one", () => {
    expect(openGaps(line("It felt [how did it feel?] to quit")).map((g) => g.question)).toEqual(["How did it feel?"]);
    expect(openGaps(line("Then I paused [laughs] and went on"))).toEqual([]);
    expect(isGapToken("laughs", [{ id: "x", label: "laughs" }])).toBe(true);
  });
  it("counts the open gaps in a script", () => {
    expect(openGapCount([line("A [what?] and [when?]"), makePlanLine({ id: "L2", text: "No gap here" })])).toBe(2);
  });
  it("validates the gap list", () => {
    expect(gapListProblem(undefined)).toBeNull();
    expect(gapListProblem([{ id: "g", label: "how many?" }])).toBeNull();
    expect(gapListProblem("x")).toMatch(/list/);
    expect(gapListProblem([{ id: "", label: "x" }])).toMatch(/id/);
    const plan = { id: "p", version: 1, source: "agent", updatedAt: 1, lines: [makePlanLine({ text: "A [b?]", gaps: [{ id: "g", label: "b?" }] })] };
    expect(validateVideoPlan(plan)).toEqual([]);
    expect(validateVideoPlan({ ...plan, lines: [{ ...plan.lines[0], gaps: [{ label: "b?" }] }] })[0]).toMatch(/gap needs an id/);
  });
});

describe("gaps: fill", () => {
  it("puts the answer where the gap was and drops its entry", () => {
    const l = line("I lost [how many?] users in a week.", [{ id: "g1", label: "how many?", question: "How many?" }]);
    const filled = fillGap(l, "g1", "about half my");
    expect(filled.text).toBe("I lost about half my users in a week.");
    expect(filled.gaps).toBeUndefined();
    expect(openGaps(filled)).toEqual([]);
  });
  it("capitalises at the start of a sentence and tidies the punctuation", () => {
    expect(fillGap(line("[how did it feel?]. Then I left."), "how did it feel?", "scary.").text).toBe("Scary. Then I left.");
    expect(fillGap(line("It went [where?] , then home"), "where?", "badly").text).toBe("It went badly, then home");
  });
  it("leaves the line alone when the gap is not there", () => {
    const l = line("No gaps");
    expect(fillGap(l, "nope", "x")).toBe(l);
  });
});

describe("gaps: never spoken, matched or built", () => {
  it("spokenText takes every bracketed token out", () => {
    expect(spokenText("I lost [how many?] users [laughs] in a week.")).toBe("I lost users in a week.");
    expect(spokenText("Plain line.")).toBe("Plain line.");
  });
  it("spokenLine and spokenPlan drop the tokens and the gap list", () => {
    const l = line("I lost [how many?] users", [{ id: "g", label: "how many?" }]);
    expect(spokenLine(l)).toEqual({ ...l, text: "I lost users", gaps: undefined } as unknown as typeof l);
    expect("gaps" in spokenLine(l)).toBe(false);
    const plan = spokenPlan({ id: "p", version: 1, source: "agent", updatedAt: 1, lines: [l] });
    expect(plan.lines.map((l) => l.text).join(" ")).not.toContain("[");
    expect(JSON.stringify(plan)).not.toContain("how many");
  });
  it("the matcher reads the spoken words: a gap does not stop a line matching what was said", () => {
    const words = "I lost most of my users in a week".split(" ").map((text, i) => ({ text, start: i * 0.35, end: i * 0.35 + 0.3 }));
    const clips: MatchClip[] = [{ mediaId: "talk", name: "talk.mov", kind: "talking", duration: 60, order: 0, words }];
    const withGap = matchPlan({ lines: [makePlanLine({ id: "L1", role: "hook", text: "I lost [how many?] of my users in a week", gaps: [{ id: "g", label: "how many?" }] })], clips });
    const plain = matchPlan({ lines: [makePlanLine({ id: "L1", role: "hook", text: "I lost of my users in a week" })], clips });
    expect(withGap.matches[0].status).toBe(plain.matches[0].status);
    expect(withGap.matches[0].speech).toEqual(plain.matches[0].speech);
    expect(JSON.stringify(withGap)).not.toContain("how many");
  });
  it("the length and the script rules count spoken words only", () => {
    const lines = [line("I lost [how many?] users")];
    expect(estimateLength(lines, speakingRate([])).words).toBe(3);
    expect(checkScript({ lines: [makePlanLine({ role: "hook", text: "[when?] I quit" })] }).find((w) => w.rule === "connector")).toBeUndefined();
  });
  it("a pasted script with a bracketed gap parses without the brackets in the spoken line", () => {
    const parsed = parsePlanText("Hook: I lost [how many?] users\nEnd: Follow for more");
    const texts = parsed.plan.lines.map((l) => spokenText(l.text));
    expect(texts.join(" ")).not.toContain("[");
  });
});

describe("a chip answer in the middle of a sentence", () => {
  const line = { id: "l", text: "What changed it was [what?] and I spent [how many?] months", gaps: [] };
  it("reads naturally: lower case for plain words, as typed for names and I", () => {
    expect(fillGap(line, "what?", "Talking to users").text).toBe("What changed it was talking to users and I spent [how many?] months");
    expect(fillGap(line, "how many?", "Four").text).toBe("What changed it was [what?] and I spent four months");
    expect(fillGap(line, "what?", "Stripe").text).toContain("was Stripe and");
    expect(fillGap(line, "what?", "I quit").text).toContain("was I quit and");
    expect(fillGap(line, "what?", "MRR").text).toContain("was MRR and");
    expect(fillGap(line, "what?", "iPhone sales").text).toContain("was iPhone sales and");
  });
});
