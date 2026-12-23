import { describe, expect, it } from "vitest";
import { makePlanLine } from "./plan-state";
import { placeholderTimeline } from "./plan-preview";
import { clockTime, comparePacing, copiesWords, pacingProposals, reelBeats, timeInText } from "./plan-pacing";
import type { SpeakingRate } from "./plan-script-length";

const rate = { wordsPerSecond: 2.5, source: "default" } as unknown as SpeakingRate;
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const plan = {
  lines: [
    makePlanLine({ id: "h", role: "hook", text: words(10), layout: "face-close" }),
    makePlanLine({ id: "a", text: words(12), layout: "face-close" }),
    makePlanLine({ id: "b", text: words(14), layout: "face-close" }),
    makePlanLine({ id: "c", text: words(12), layout: "face-close" }),
    makePlanLine({ id: "e", role: "end", text: words(12), layout: "face-close" }),
  ],
} as never;
const reel = {
  id: "r1",
  name: "@someone · A reel",
  seconds: 30,
  cutTimes: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28],
  pieces: [],
  payoff: "Lands at 0:18 with the number.",
};

describe("pacing against a studied reel (prompt 23)", () => {
  it("reads times from a breakdown line and marks the reel's hook and payoff", () => {
    expect(timeInText("Lands at 0:26")).toBe(26);
    expect(timeInText("around 12 s in")).toBe(12);
    expect(timeInText("at the end")).toBeUndefined();
    const beats = reelBeats(reel);
    expect(beats).toHaveLength(15);
    expect(beats[0].kind).toBe("hook");
    expect(beats.find((b) => b.kind === "payoff")?.start).toBe(18);
    expect(clockTime(26)).toBe("0:26");
  });

  it("gives the numbers: cut every, hook end, payoff, and links matching beats", () => {
    const timeline = placeholderTimeline(plan, rate);
    const c = comparePacing(reel, timeline);
    expect(c.theirs.cutEvery).toBe(2);
    expect(c.yours.cutEvery).toBeCloseTo(timeline.seconds / 5, 1);
    expect(c.theirs.payoffAt).toBe(18);
    expect(c.yours.payoffAt).toBe(timeline.cards[4].start);
    expect(c.links[0]).toEqual({ theirs: 0, yours: 0, kind: "hook" });
    expect(c.links.at(-1)).toEqual({ theirs: 18, yours: timeline.cards[4].start, kind: "payoff" });
    expect(c.summary).toMatch(/^Theirs cuts every 2 s, yours every [\d.]+ s; .* their payoff lands at 0:18, yours at 0:\d\d\.$/);
  });

  it("proposes structure only: the payoff earlier and a B-roll cut, with the numbers", () => {
    const timeline = placeholderTimeline(plan, rate);
    const proposals = pacingProposals(comparePacing(reel, timeline), timeline);
    expect(proposals.map((p) => p.change.kind)).toEqual(["reorder", "layout"]);
    const reorder = proposals[0].change as { readonly lineIds: readonly string[] };
    expect(reorder.lineIds[0]).toBe("h");
    expect(reorder.lineIds.indexOf("e")).toBeLessThan(4);
    expect(proposals[0].why).toContain("0:18");
    expect(proposals[1].why).toMatch(/Theirs cuts every 2 s/);
  });

  it("refuses words copied from the reel", () => {
    const theirs = "Nobody tells you this but the first hire is the hardest one";
    expect(copiesWords("the first hire is the hardest thing I did", theirs)).toBe("the first hire is the");
    expect(copiesWords("My first hire took six months", theirs)).toBeNull();
  });
});
