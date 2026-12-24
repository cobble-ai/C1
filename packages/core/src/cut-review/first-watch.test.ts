/** Prompt 25: the first watch's answer, its honesty rules, and what a rerun counts. */
import { describe, expect, it } from "vitest";
import { readFirstWatch, viewerFindings, watchText, watchTimes } from "./first-watch";
import { keepIds, openFindings, rerunCounts } from "./rerun";
import { insideVideo, type Finding } from "./review-types";

const answer = (change: Record<string, unknown> = {}) => JSON.stringify({
  about: "Someone deleted most of their app to ship it fast.", opening: { keep: true, why: "The number makes me curious." },
  scroll: [{ at: 8, end: 10, kind: "slow", why: "Nothing happens while the voice stops." }], unclear: [{ at: 12, what: "I don't know what RLS means." }],
  payoff: { paid: true, at: 18, why: "It says how long it took." }, ...change,
});

describe("the first watch", () => {
  it("looks more often in the first 3 seconds, and never past the end", () => {
    const times = watchTimes(40);
    expect(times.filter((t) => t < 3)).toHaveLength(6);
    expect(times.length).toBeLessThanOrEqual(24);
    expect(Math.max(...times)).toBeLessThan(40);
    expect(watchTimes(2)).toEqual([0, 0.5, 1, 1.5, 1.9]);
  });
  it("gives the viewer the words, captions and sound, with times", () => {
    const text = watchText({ seconds: 5, frames: [0, 0.5], words: [{ text: "Hello", start: 0.1, end: 0.4 }, { text: "there.", start: 0.5, end: 0.9 }], captions: [{ start: 0, end: 1, text: "Hello there" }], sound: null });
    expect(text).toContain("0.1-0.9 s: Hello there.");
    expect(text).toContain("0-1 s: Hello there");
  });
  it("refuses a time outside the video", () => {
    const watch = readFirstWatch(answer({ scroll: [{ at: 25, kind: "slow", why: "Late." }, { at: -1, kind: "slow", why: "Early." }, { at: 3, kind: "slow", why: "Here." }], unclear: [{ at: 21, what: "What?" }] }), 20);
    expect(watch.scroll.map((s) => s.at)).toEqual([3]);
    expect(watch.unclear).toEqual([]);
    expect(watch.refused).toBe(3);
    for (const f of viewerFindings(watch, 20)) expect(insideVideo(f, 20)).toBe(true);
  });
  it("refuses percentages, retention and view counts", () => {
    for (const why of ["40% of people would leave here.", "Retention drops.", "This would get fewer views.", "It could reach 10k views."]) {
      const watch = readFirstWatch(answer({ scroll: [{ at: 3, kind: "slow", why }] }), 20);
      expect(watch.scroll).toEqual([]);
      expect(watch.refused).toBe(1);
    }
  });
  it("says in plain words when there is no answer to read", () => {
    expect(() => readFirstWatch("I watched it.", 20)).toThrow("Run it again");
  });
  it("puts a judged mismatch first, and says nothing when it matches or was not judged", () => {
    const watch = readFirstWatch(answer(), 20);
    const [top] = viewerFindings(watch, 20, { meant: "Cutting features is a skill", matches: false });
    expect(top).toMatchObject({ kind: "about", top: true, text: "You meant: Cutting features is a skill. A first-time viewer got: Someone deleted most of their app to ship it fast." });
    for (const matches of [true, null]) expect(viewerFindings(watch, 20, { meant: "x", matches }).some((f) => f.kind === "about")).toBe(false);
  });
  it("says a moment once when it is both a reason to scroll and not understood", () => {
    const watch = readFirstWatch(answer({ unclear: [{ at: 8.5, what: "What is on the screen." }, { at: 14, what: "What RLS means." }] }), 20);
    expect(viewerFindings(watch, 20).map((f) => f.id)).toEqual(["viewer:slow:8", "viewer:unclear:14"]);
  });
  it("a repeated point is cut on whole words; the rest is asked in the chat", () => {
    const words = [0, 1, 2, 3, 4, 5].map((i) => ({ text: `w${i}`, start: i, end: i + 0.8 }));
    const watch = readFirstWatch(answer({ scroll: [{ at: 2.1, end: 3.7, kind: "repeated", why: "Says it twice." }, { at: 5, kind: "slow", why: "Slow." }] }), 20);
    const [repeated, slow] = viewerFindings(watch, 20, { words });
    const fix = repeated.fix as { kind: string; start: number; end: number };
    expect(fix.kind).toBe("trim");
    expect(fix.start).toBeGreaterThanOrEqual(1.8);
    expect(fix.start).toBeLessThanOrEqual(2);
    expect(fix.end).toBeGreaterThanOrEqual(3.8);
    expect(fix.end).toBeLessThanOrEqual(4);
    expect(slow.fix!.kind).toBe("ask");
  });
});

describe("ignore and rerun", () => {
  const f = (id: string, at = 1, kind = "slow", lens: Finding["lens"] = "sound"): Finding => ({ id, at, kind, lens, text: id });
  it("3 fixed, 1 left: gone ones count as fixed, new and kept ones as left, ignored ones as neither", () => {
    const before = [f("a"), f("b"), f("c"), f("d"), f("e")];
    expect(rerunCounts(before, [f("d")], { e: true })).toEqual({ fixed: 3, left: 1 });
    expect(rerunCounts(before, [f("d"), f("e"), f("new")], { e: true })).toEqual({ fixed: 3, left: 2 });
    expect(openFindings(before, { a: 1 }).map((x) => x.id)).toEqual(["b", "c", "d", "e"]);
  });
  it("a new first watch keeps an earlier finding's id when it is the same kind of moment", () => {
    const after = keepIds([f("viewer:slow:8", 8, "slow", "viewer")], [f("viewer:slow:9", 9.4, "slow", "viewer"), f("viewer:slow:10", 10, "slow", "viewer"), f("viewer:confusing:8", 8, "confusing", "viewer")]);
    expect(after.map((x) => x.id)).toEqual(["viewer:slow:8", "viewer:slow:10", "viewer:confusing:8"]);
  });
});
