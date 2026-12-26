import { describe, expect, it } from "vitest";
import { faceFaults, fewer, measureTaste, type TasteInput, type TasteShot, type TasteText, type TasteWord } from "./measure";
import { longestStill, stillFor, TASTE } from "./rules";

/** A made-up twelve-second talking video that keeps every rule: its face is well placed and a third is B-roll. */
const say = (text: string, from: number, each = 0.3): TasteWord[] => text.split(" ").map((word, i) => ({ text: word, start: from + i * each, end: from + (i + 1) * each - 0.02 }));
const FACE = { x: 0.32, y: 0.16, w: 0.36, h: 0.3 };
const CLOSER = { x: 0.28, y: 0.14, w: 0.44, h: 0.38 };
const talk = (start: number, end: number, more: Partial<TasteShot> = {}): TasteShot => ({ start, end, speaker: true, own: true, face: FACE, light: 0.4, faceLight: 0.45, enlarged: 1, source: "cam", ...more });
const broll = (start: number, end: number, more: Partial<TasteShot> = {}): TasteShot => ({ start, end, speaker: false, own: false, face: null, light: 0.4, enlarged: 1, source: `b${start}`, ...more });
const words = [...say("We plant tomatoes on the roof every spring", 0), ...say("Last year the birds ate them all", 3), ...say("so this year we built 40 cages", 6), ...say("Come and see them on Sunday", 9)];
const clean: TasteInput = {
  seconds: 12, frame: { width: 1080, height: 1920 }, words, hasBroll: true, texts: [],
  captions: words.map((word) => ({ start: word.start, end: word.end, text: word.text, box: { x: 0.2, y: 0.7, w: 0.6, h: 0.06 } })),
  shots: [talk(0, 3), broll(3, 5), talk(5, 7.5, { face: CLOSER }), broll(7.5, 9), talk(9, 12)],
};
const text = (more: Partial<TasteText>): TasteText => ({ id: "t", kind: "graphic", text: "40", start: 7.5, end: 9.9, arrive: 0.4, leave: 0.3, ...more });
const without = (from: number, to: number) => clean.captions.filter((cue) => cue.end <= from || cue.start >= to);
const kinds = (input: Partial<TasteInput>) => measureTaste({ ...clean, ...input }).findings.map((item) => item.kind.replace("taste-", ""));
const withShot = (i: number, more: Partial<TasteShot>) => ({ shots: clean.shots.map((shot, at) => (at === i ? { ...shot, ...more } : shot)) });

describe("the measured judge", () => {
  it("finds nothing in a cut that keeps the rules, a number on its word included", () => {
    expect(kinds({})).toEqual([]);
    expect(kinds({ texts: [text({})], captions: without(7.5, 9.9) })).toEqual([]);
  });

  const quiet = without(7.5, 9.9);
  it.each<[string, Partial<TasteInput>]>([
    ["short", { texts: [text({ end: 8.6 })], captions: quiet }],
    ["captions-under", { texts: [text({})] }],
    ["graphic-words", { texts: [text({ text: "40 cages on our own roof", end: 11.5 })], captions: [] }],
    ["chart", { texts: [text({ kind: "chart", values: 2 })], captions: quiet }],
    ["early", { texts: [text({ start: 5.5, end: 9.9 })], captions: [] }],
    ["title-differs", { texts: [text({ kind: "title", text: "My biggest secret", start: 0, end: 3.5 })], captions: [] }],
    ["two-texts", { texts: [text({}), text({ id: "u", text: "cages", start: 7.8, end: 10.5 })], captions: [] }],
    ["still-shot", { shots: [talk(0, 5), broll(5, 7.5), talk(7.5, 9.5, { face: CLOSER }), broll(9.5, 12)] }],
    ["broll-short", { shots: [talk(0, 3), broll(3, 5.5), talk(5.5, 8, { face: CLOSER }), broll(8, 8.8), talk(8.8, 12)] }],
    ["talking-under", withShot(1, { speaker: true, face: FACE })],
    ["picture-early", withShot(1, { wordAt: 4 })],
    ["face-low", withShot(0, { face: { ...FACE, y: 0.45 } })],
    ["face-small", withShot(0, { face: { x: 0.45, y: 0.25, w: 0.1, h: 0.12 } })],
    ["face-large", withShot(0, { face: { x: 0.1, y: 0.06, w: 0.8, h: 0.6 } })],
    ["face-cut", withShot(0, { face: { ...FACE, y: -0.08 }, headCut: 0.3 })],
    ["face-high", withShot(0, { face: { x: 0.4, y: 0.03, w: 0.2, h: 0.2 } })],
    ["face-side", withShot(0, { face: { ...FACE, x: -0.05 } })],
    ["dark", withShot(0, { faceLight: 0.08 })],
    ["dark", withShot(1, { light: 0.05 })],
    ["enlarged", withShot(1, { enlarged: 1.6 })],
    ["alike", { shots: [talk(0, 3), talk(3, 5), broll(5, 9), talk(9, 12)] }],
    ["broll-little", { shots: [talk(0, 3), talk(3, 6, { face: CLOSER }), talk(6, 9), talk(9, 12, { face: CLOSER })] }],
    ["broll-much", { shots: [talk(0, 3), broll(3, 6), broll(6, 9), broll(9, 12)] }],
    ["unsafe", { captions: [{ start: 1, end: 2, text: "roof", box: { x: 0.2, y: 0.92, w: 0.6, h: 0.06 } }] }],
  ])("finds %s, and only that", (kind, planted) => {
    expect([...new Set(kinds(planted))]).toEqual([kind]);
  });

  it("lets a dark room be dark where a lamp shines on what matters, but not a dark face", () => {
    expect(kinds(withShot(1, { light: 0.05, lit: 0.3 }))).toEqual([]);
    expect(kinds(withShot(1, { light: 0.05, lit: 0.12 }))).toEqual(["dark"]);
    expect(kinds(withShot(0, { light: 0.05, lit: 0.3 }))).toEqual(["dark"]);
  });
  it("holds its tongue about what the person asked for, but not about what nobody can read", () => {
    expect(kinds({ texts: [text({ kind: "chart", values: 2, start: 5.5, end: 9.9, asked: true })], captions: [] })).toEqual([]);
    expect(kinds({ texts: [text({ end: 8.2, asked: true })], captions: [] })).toEqual(["short"]);
  });
  it("lets a moment be held, a push move a long shot, and a style or a reel set its own numbers", () => {
    const long = { shots: [talk(0, 6), broll(6, 10), talk(10, 12, { face: CLOSER })] };
    expect(kinds(long)).toEqual(["still-shot"]);
    expect(kinds({ shots: long.shots.map((shot, i) => (i ? shot : { ...shot, held: true })) })).toEqual([]);
    expect(kinds({ shots: long.shots.map((shot, i) => (i ? shot : { ...shot, moves: true })) })).toEqual([]);
    expect(kinds({ ...long, style: { stillShot: 7 } })).toEqual([]);
    expect(kinds({ shots: [talk(0, 3), talk(3, 6, { face: CLOSER }), talk(6, 9), talk(9, 12, { face: CLOSER })], style: { noBroll: true } })).toEqual([]);
  });
  it("asks for no B-roll when there is none to use", () => {
    expect(kinds({ hasBroll: false, shots: [talk(0, 3), talk(3, 6, { face: CLOSER }), talk(6, 9), talk(9, 12, { face: CLOSER })] })).toEqual([]);
  });
  it("minds the speaker being hidden, and not a shot nobody could see anyway", () => {
    const hidden = (better: boolean) => kinds({ shots: [talk(0, 3), ...[3, 5, 7, 9].map((at) => ({ ...broll(at, at + 2), better })), talk(11, 12, { face: CLOSER })] });
    expect(hidden(false)).toEqual(["broll-much"]);
    expect(hidden(true)).toEqual([]);
  });
  it("counts what the report needs", () => {
    expect(measureTaste(clean).numbers).toEqual({ longestStill: 3, broll: 0.29, mostWords: 1, shots: 5, faces: { good: 3, of: 3 } });
  });
  it("puts a time on every finding, and a request Cobble can act on", () => {
    for (const item of measureTaste({ ...clean, texts: [text({ start: 5.5 })] }).findings) {
      expect(item.at).toBeGreaterThanOrEqual(0);
      expect(item.fix).toMatchObject({ kind: "ask" });
    }
  });
});

describe("the numbers", () => {
  it("gives words time to be read, longer when somebody asked for slower", () => {
    expect(stillFor(1)).toBe(1.5);
    expect(stillFor(6)).toBeCloseTo(2.4);
    expect(stillFor(2, 1.5)).toBeCloseTo(2.25);
    expect(longestStill()).toBe(TASTE.stillShot);
    expect(longestStill({ stillShot: 7 })).toBe(7);
  });
  it("allows a larger face in a wide frame", () => {
    const face = { x: 0.35, y: 0.1, w: 0.3, h: 0.55 };
    expect(faceFaults(face, { width: 1080, height: 1920 })).toContain("large");
    expect(faceFaults(face, { width: 1920, height: 1080 })).toEqual([]);
  });
  it("says a fault that keeps coming back once, with how often", () => {
    const one = measureTaste({ ...clean, ...withShot(0, { face: { ...FACE, y: 0.6 } }) }).findings[0];
    const many = fewer([1, 2, 3, 4, 5].map((at) => ({ ...one, at })));
    expect(many).toHaveLength(1);
    expect(many[0].text).toContain("4 more times");
    expect(fewer([one, { ...one, at: 5 }])).toHaveLength(2);
  });
});
