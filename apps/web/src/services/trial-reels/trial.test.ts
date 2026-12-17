import { describe, expect, it } from "vitest";
import {
  addVerdict,
  buildMatrix,
  checkMatrix,
  describeMatrix,
  describePreference,
  differences,
  judge,
  parseInsights,
  suggestNext,
  trialFileName,
  trialSetCsv,
  type TrialFactor,
  type TrialResult,
} from "./trial";

const hooks: TrialFactor = { variable: "hook", levels: [{ label: "Question" }, { label: "Bold claim" }, { label: "Number" }] };
const lengths: TrialFactor = { variable: "length", levels: [{ label: "20 s" }, { label: "40 s" }] };

describe("test matrix", () => {
  it("3 hooks × 2 lengths gives 6 versions that differ only in the asked variables", () => {
    const cells = buildMatrix([hooks, lengths]);
    expect(cells).toHaveLength(6);
    expect(describeMatrix([hooks, lengths])).toBe("3 hooks × 2 lengths");
    expect(cells.map((cell) => cell.name)).toEqual([
      "Question · 20 s",
      "Question · 40 s",
      "Bold claim · 20 s",
      "Bold claim · 40 s",
      "Number · 20 s",
      "Number · 40 s",
    ]);
    for (const a of cells) {
      for (const b of cells) {
        if (a === b) continue;
        const diff = differences(a, b);
        expect(diff.length).toBeGreaterThan(0);
        expect(diff.every((variable) => variable === "hook" || variable === "length")).toBe(true);
      }
    }
    // Every combination appears once.
    expect(new Set(cells.map((cell) => cell.name)).size).toBe(6);
    expect(cells[0].spec).toBe("Hook: Question; Length: 20 s");
  });

  it("refuses what cannot be a fair test", () => {
    expect(checkMatrix([])).toMatch(/at least one/);
    expect(checkMatrix([{ variable: "hook", levels: [{ label: "Question" }] }])).toMatch(/two options/);
    expect(checkMatrix([hooks, hooks])).toMatch(/twice/);
    expect(checkMatrix([{ variable: "pace", levels: [{ label: "Fast" }, { label: "fast" }] }])).toMatch(/same name/);
    expect(checkMatrix([hooks, lengths, { variable: "overlay", levels: [{ label: "On" }, { label: "Off" }] }])).toMatch(/12 versions/);
  });

  it("names files clearly and safely", () => {
    const [first] = buildMatrix([hooks, lengths]);
    expect(trialFileName("Launch: week 1", first)).toBe("launch-week-1-01-question-20-s.mp4");
  });
});

describe("trial-set.csv", () => {
  it("lists each file, its version and what differs, quoting where needed", () => {
    const factors: TrialFactor[] = [{ variable: "opening", levels: [{ label: "Q", detail: 'Opens with: "Why, though?"' }, { label: "Claim" }] }];
    const cells = buildMatrix(factors).map((cell, i) => ({ ...cell, versionId: `v${i + 2}` }));
    expect(trialSetCsv({ name: "Set A", factors, cells })).toBe(
      "file,version,name,Opening line,what differs\r\n" +
        'set-a-01-q.mp4,v2,Q,Q,"Opening line: Opens with: ""Why, though?"""\r\n' +
        "set-a-02-claim.mp4,v3,Claim,Claim,Opening line: Claim\r\n",
    );
  });
});

describe("results", () => {
  it("reads numbers pasted from the insights screen, on the same line or the next", () => {
    const pasted = `Overview\nViews\n12.4K\nAccounts reached 9,812\nAverage watch time\n6 sec\nInteractions\nLikes 402\nShares 31\nSaves\n1,204`;
    expect(parseInsights(pasted)).toEqual({ views: 12_400, avgWatchSeconds: 6, shares: 31, saves: 1204 });
    expect(parseInsights("Plays: 980\nAvg watch time: 1m 4s\nSends 3\nSaves 0")).toEqual({ views: 980, avgWatchSeconds: 64, shares: 3, saves: 0 });
  });

  const results = (rows: Record<number, [number, number, number, number]>) =>
    Object.fromEntries(Object.entries(rows).map(([k, [views, avgWatchSeconds, shares, saves]]) => [k, { views, avgWatchSeconds, shares, saves } as TrialResult]));

  it("names the winning hook in plain words", () => {
    const cells = buildMatrix([hooks, lengths]);
    const verdicts = judge([hooks, lengths], cells, results({
      1: [5000, 7.2, 40, 60], 2: [4800, 6.9, 35, 55],
      3: [5100, 4.1, 20, 30], 4: [4900, 4.4, 22, 28],
      5: [5200, 5.0, 25, 35], 6: [5000, 5.2, 26, 31],
    }));
    const hook = verdicts.find((verdict) => verdict.variable === "hook")!;
    expect(hook.winner).toBe("Question");
    expect(hook.runnerUp).toBe("Number");
    expect(hook.sentence).toMatch(/^Question won on hook: 7\.1 s average watch time against 5\.1 s for Number/);
    expect(hook.warning).toBeNull();
    expect(hook.conclusive).toBe(true);
  });

  it("warns when the numbers are too small to mean anything, and does not save that", () => {
    const factors = [{ variable: "hook", levels: [{ label: "Question" }, { label: "Bold claim" }] }] satisfies TrialFactor[];
    const cells = buildMatrix(factors);
    const [verdict] = judge(factors, cells, results({ 1: [240, 6, 2, 1], 2: [310, 4, 1, 1] }));
    expect(verdict.winner).toBe("Question");
    expect(verdict.warning).toMatch(/Too few views to trust: Question has 240, Bold claim has 310/);
    expect(verdict.conclusive).toBe(false);
    expect(addVerdict([], verdict)).toEqual([]);
  });

  it("calls a near tie too close", () => {
    const factors = [{ variable: "pace", levels: [{ label: "1.0×" }, { label: "1.15×" }] }] satisfies TrialFactor[];
    const [verdict] = judge(factors, buildMatrix(factors), results({ 1: [5000, 5.0, 30, 30], 2: [5000, 5.1, 31, 30] }));
    expect(verdict.warning).toMatch(/too close to call/);
    expect(verdict.conclusive).toBe(false);
  });

  it("says when a version has no results yet", () => {
    const [verdict] = judge([lengths], buildMatrix([lengths]), results({ 1: [5000, 5, 1, 1] }));
    expect(verdict.winner).toBeNull();
    expect(verdict.sentence).toMatch(/no results for 40 s/);
  });
});

describe("preferences", () => {
  it("keeps a tally, and the leader is always first", () => {
    const factors = [{ variable: "hook", levels: [{ label: "Question" }, { label: "Bold claim" }] }] satisfies TrialFactor[];
    const cells = buildMatrix(factors);
    const win = (a: number, b: number) =>
      judge(factors, cells, { 1: { views: 4000, avgWatchSeconds: a, shares: 10, saves: 10 }, 2: { views: 4000, avgWatchSeconds: b, shares: 10, saves: 10 } })[0];
    let prefs = addVerdict([], win(6, 4), 1);
    prefs = addVerdict(prefs, win(6.5, 4), 2);
    prefs = addVerdict(prefs, win(7, 5), 3);
    expect(prefs).toHaveLength(1);
    expect(describePreference(prefs[0])).toBe("Hook: Question beat Bold claim, 3 of 3 tests.");
    prefs = addVerdict(prefs, win(3, 6), 4);
    prefs = addVerdict(prefs, win(3, 6), 5);
    prefs = addVerdict(prefs, win(3, 6), 6);
    prefs = addVerdict(prefs, win(3, 6), 7);
    expect(describePreference(prefs[0])).toBe("Hook: Bold claim beat Question, 4 of 7 tests.");
  });

  it("suggests what to test next", () => {
    expect(suggestNext([], []).variable).toBe("hook");
    const past = [{ factors: [hooks], verdicts: [] }];
    expect(suggestNext(past, [])).toEqual({ variable: "length", reason: "Length has not been tested yet." });
    const unsure = { variable: "hook" as const, levels: [], winner: "Question", runnerUp: "Number", sentence: "", warning: "Too few views to trust.", conclusive: false };
    expect(suggestNext([{ factors: [hooks], verdicts: [unsure] }], []).reason).toMatch(/^Run hook again: last time too few views/);
  });
});
