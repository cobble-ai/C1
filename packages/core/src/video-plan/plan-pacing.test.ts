import { describe, expect, it } from "vitest";
import { makePlanLine } from "./plan-state";
import { placeholderTimeline } from "./plan-preview";
import { clockTime, comparePacing, copiesWords, pacingProposals, quotedEstimate, reelBeats, timeInText } from "./plan-pacing";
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

  it("catches an old estimate quoted for a line that was read out since (prompt 25)", () => {
    const estimated = placeholderTimeline(plan, rate);
    const text = (id: string) => (plan as unknown as { lines: Array<{ id: string; text: string }> }).lines.find((l) => l.id === id)!.text;
    const say = (id: string, seconds: number) => ({ seconds, by: "voice" as const, forText: text(id), at: 1 });
    const spoken = placeholderTimeline(plan, rate, { h: say("h", 3.4), a: say("a", 4.1), b: say("b", 4.9), c: say("c", 3.9), e: say("e", 4.4) });
    const c = comparePacing(reel, spoken);
    // The hook is 3.7 s as spoken; the estimate was something else.
    const guess = Math.round(estimated.cards[0].seconds * 10) / 10;
    expect(guess).not.toBe(3.7);
    const old = quotedEstimate(`Their first cut lands at 2 s; your hook runs about ${guess} s with no cut inside it.`, c, spoken, estimated);
    expect(old).toMatchObject({ line: "the hook", now: "3.7 s" });
    // Real numbers, the reel's numbers and new ones (a saving, say) are fine.
    expect(quotedEstimate("Their first cut lands at 2 s; your hook runs about 3.7 s.", c, spoken, estimated)).toBeNull();
    expect(quotedEstimate("That would save 0.9 seconds.", c, spoken, estimated)).toBeNull();
    // Before anything is read out, the estimate is all there is.
    expect(quotedEstimate(`Your hook runs ${guess} s.`, comparePacing(reel, estimated), estimated, estimated)).toBeNull();
  });

  it("proposes structure only: the payoff earlier and a B-roll cut, with the numbers", () => {
    const timeline = placeholderTimeline(plan, rate);
    const proposals = pacingProposals(comparePacing(reel, timeline), timeline);
    expect(proposals.map((p) => p.change.kind)).toEqual(["reorder", "layout"]);
    const reorder = proposals[0].change as { readonly lineIds: readonly string[] };
    expect(reorder.lineIds[0]).toBe("h");
    expect(reorder.lineIds.indexOf("e")).toBeLessThan(4);
    expect(proposals[0].why).toContain("0:18");
    expect(proposals[1].why).toMatch(/theirs cuts every 2 s/i);
  });

  it("refuses words copied from the reel", () => {
    const theirs = "Nobody tells you this but the first hire is the hardest one";
    expect(copiesWords("the first hire is the hardest thing I did", theirs)).toBe("the first hire is the");
    expect(copiesWords("My first hire took six months", theirs)).toBeNull();
  });
});
