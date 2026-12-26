/** Prompt 25: the first watch's answer, its honesty rules, and what a rerun counts. */
import { describe, expect, it } from "vitest";
import { readFirstWatch, readTexts, seenShots, viewerFindings, watchText, watchTimes } from "./first-watch";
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
    expect(times.filter((t) => t < 3)).toHaveLength(12);
    expect(times[13] - times[12]).toBe(0.5);
    expect(times.length).toBeLessThanOrEqual(100);
    expect(watchTimes(600).length).toBeLessThanOrEqual(100);
    expect(Math.max(...times)).toBeLessThan(40);
    expect(watchTimes(1)).toEqual([0, 0.25, 0.5, 0.75, 0.9]);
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

describe("the judge", () => {
  const judged = (change: Record<string, unknown> = {}) => readFirstWatch(answer({
    shots: [{ at: 0, end: 4, shows: "a dark head by a window", speaker: true, head: "cut", fits: false }, { at: 4, end: 7, shows: "a chalkboard", speaker: false, head: "none", fits: true }],
    texts: [{ at: 0.2, end: 1.9, words: "My biggest secret", kind: "title" }, { at: 4, end: 7, words: "1000 users", kind: "scene" }, { at: 7, end: 9, words: "23 / 1,000", kind: "chart", values: 2 }],
    faults: [{ rule: "dark", at: 0, end: 4, why: "The face can't be seen." }, { rule: "still", at: 4, end: 6, why: "Two seconds of a door." }, { rule: "looks", at: 7, end: 9, why: "A dark box over the picture." }, { rule: "vibes", at: 7, why: "Bad vibes." }, { rule: "early", at: 40, why: "Late." }],
    post: "after-fixes", made: 2, ...change,
  }), 20);
  it("reads what it saw before what it thought, and refuses rules that aren't there and times that aren't in the video", () => {
    const watch = judged();
    expect(watch.shots).toHaveLength(2);
    expect(watch.faults!.map((fault) => fault.rule)).toEqual(["dark", "looks"]);
    expect([watch.post, watch.made]).toEqual(["after-fixes", 2]);
    expect(judged({ post: "maybe", made: 9 })).not.toHaveProperty("post");
  });
  it("doesn't say again what was measured", () => {
    const measured = [{ id: "viewer:taste-dark:0", lens: "viewer" as const, kind: "taste-dark", at: 0, end: 4, text: "Dark." }];
    const kinds = viewerFindings(judged(), 20, { measured }).map((finding) => finding.kind);
    expect(kinds).toContain("look-looks");
    expect(kinds).not.toContain("look-dark");
    expect(viewerFindings(judged(), 20).map((finding) => finding.kind)).toContain("look-dark");
  });
  it("gives the measurements the words in the picture, but not a sign on a wall or a title they know already", () => {
    expect(readTexts(judged(), [], []).texts.map((text) => [text.kind, text.text])).toEqual([["title", "My biggest secret"], ["chart", "23 / 1,000"]]);
    expect(readTexts(judged(), [{ id: "x", kind: "title", text: "My biggest secret", start: 0, end: 2 }], []).texts).toHaveLength(1);
  });
  it("takes its word for who talks inside a finished video, and only there", () => {
    const face = { x: 0.4, y: 0.1, w: 0.1, h: 0.05 };
    const shot = (start: number, end: number, inside = true) => ({ start, end, speaker: true, own: true, face, inside });
    const [dark, board, own] = seenShots([shot(0, 4), shot(4, 7), shot(4, 7, false)], judged());
    expect(dark.headCut).toBeGreaterThan(0.15);
    expect(board).toMatchObject({ speaker: false, own: false, face: null });
    expect(own).toEqual(shot(4, 7, false));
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
