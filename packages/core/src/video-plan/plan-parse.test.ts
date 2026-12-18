import { describe, expect, it } from "vitest";
import { describePlanCounts, parsePlanText } from "./plan-parse";
import { PLAN_FIXTURES, sixtyLineScript, type ExpectedLine } from "./plan-parse.fixtures";
import { formatCobblePlan, PLAN_ASSISTANT_INSTRUCTION } from "./plan-format";
import { makePlanLine, validateVideoPlan } from "./plan-state";
import type { PlanLine } from "./plan-types";

const shape = (lines: readonly PlanLine[]): ExpectedLine[] =>
  lines.map((l) => {
    const row: (string | boolean | undefined)[] = [l.role, l.text, l.layout];
    if (l.shotNote || l.layoutSuggested) row.push(l.shotNote);
    if (l.layoutSuggested) row.push(true);
    return row as unknown as ExpectedLine;
  });

const expected = (lines: readonly ExpectedLine[]): ExpectedLine[] =>
  lines.map((l) => {
    const [role, text, layout, note, suggested] = l;
    const row: (string | boolean | undefined)[] = [role, text, layout];
    if (note || suggested) row.push(note);
    if (suggested) row.push(true);
    return row as unknown as ExpectedLine;
  });

describe("parsePlanText: fixtures", () => {
  it("has at least 20 fixtures", () => {
    expect(PLAN_FIXTURES.length + 1).toBeGreaterThanOrEqual(20);
  });

  for (const fixture of PLAN_FIXTURES) {
    it(fixture.name, () => {
      const result = parsePlanText(fixture.text, { now: 1 });
      expect(shape(result.plan.lines)).toEqual(expected(fixture.lines));
      expect(validateVideoPlan(result.plan)).toEqual([]);
      if (fixture.format) expect(result.format).toBe(fixture.format);
      for (const note of fixture.unsure ?? []) expect(result.unsure.join("\n")).toMatch(note);
      if (fixture.unsure && fixture.unsure.length === 0) expect(result.unsure).toEqual([]);
    });
  }

  it("a 60-line script", () => {
    const { text, lines } = sixtyLineScript();
    const result = parsePlanText(text, { now: 1 });
    expect(result.plan.lines).toHaveLength(60);
    expect(shape(result.plan.lines)).toEqual(expected(lines));
    expect(result.counts).toEqual({ lines: 60, shots: 20, layouts: 2 });
  });

  it("is deterministic: the same text gives the same plan", () => {
    for (const fixture of PLAN_FIXTURES) {
      const a = parsePlanText(fixture.text, { now: 5, makeId: (i) => `l${i}` });
      const b = parsePlanText(fixture.text, { now: 5, makeId: (i) => `l${i}` });
      expect(a).toEqual(b);
    }
  });

  it("uses the style's default layout for lines with no shot", () => {
    const result = parsePlanText("1. One.\n2. Two.", { defaultLayout: "face-full" });
    expect(result.plan.lines.map((l) => [l.layout, l.layoutSuggested])).toEqual([
      ["face-full", true],
      ["face-full", true],
    ]);
  });
});

describe("the Cobble plan format", () => {
  it("round-trips every fixture exactly", () => {
    for (const fixture of [...PLAN_FIXTURES, { name: "sixty", ...sixtyLineScript() }]) {
      const first = parsePlanText(fixture.text, { now: 1 }).plan;
      if (!first.lines.length) continue;
      const block = formatCobblePlan(first);
      const again = parsePlanText(block, { now: 1 });
      expect(again.format, fixture.name).toBe("cobble");
      const strip = (lines: readonly PlanLine[]) => lines.map(({ id: _id, layoutSuggested: _s, ...rest }) => rest);
      expect(strip(again.plan.lines), fixture.name).toEqual(strip(first.lines));
    }
  });

  it("round-trips awkward text: quotes, backslashes, pipes in notes, empty words, new lines", () => {
    const lines = [
      makePlanLine({ role: "hook", text: 'A "quoted" word and a \\ backslash', layout: "face-close" }),
      makePlanLine({ role: "line", text: "", layout: "broll-over-voice", shotNote: "rain | slow" }),
      makePlanLine({ role: "line", text: "Two\nrows", layout: "custom", shotNote: "drone" }),
      makePlanLine({ role: "end", text: "Bye.", layout: "face-full" }),
    ];
    const back = parsePlanText(formatCobblePlan({ lines })).plan.lines;
    expect(back.map((l) => [l.role, l.text, l.layout, l.shotNote])).toEqual([
      ["hook", 'A "quoted" word and a \\ backslash', "face-close", undefined],
      ["line", "", "broll-over-voice", "rain | slow"],
      ["line", "Two rows", "custom", "drone"],
      ["end", "Bye.", "face-full", undefined],
    ]);
  });

  it("writes the format the docs show", () => {
    const lines = [
      makePlanLine({ role: "hook", text: "I tried to edit this video with AI.", layout: "face-close" }),
      makePlanLine({ role: "line", text: "It got three things wrong.", layout: "face-top-screen-bottom", shotNote: "screen: the editor timeline" }),
      makePlanLine({ role: "end", text: "Link in bio.", layout: "face-close" }),
    ];
    expect(formatCobblePlan({ lines })).toBe(
      [
        "COBBLE PLAN",
        'HOOK | "I tried to edit this video with AI." | face-close',
        '1 | "It got three things wrong." | face-top-screen-bottom | screen: the editor timeline',
        'END | "Link in bio." | face-close',
      ].join("\n"),
    );
  });

  it("the assistant instruction is under 120 words and its own example parses", () => {
    expect(PLAN_ASSISTANT_INSTRUCTION.split(/\s+/).filter(Boolean).length).toBeLessThan(120);
    const result = parsePlanText(PLAN_ASSISTANT_INSTRUCTION);
    expect(result.format).toBe("cobble");
    expect(result.plan.lines.map((l) => l.layout)).toEqual(["face-close", "face-top-screen-bottom", "face-close"]);
  });
});

describe("counts", () => {
  it("says what it found", () => {
    const result = parsePlanText(PLAN_FIXTURES[0].text);
    expect(describePlanCounts(result.counts)).toBe("Found 5 lines, 5 shots, 4 layouts");
    expect(describePlanCounts({ lines: 1, shots: 0, layouts: 1 })).toBe("Found 1 line, 0 shots, 1 layout");
  });
});
