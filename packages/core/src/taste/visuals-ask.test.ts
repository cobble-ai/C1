/** Prompt 31: what Claude is asked and what is taken from its answer, for the visual plan and for the easy shots. */
import { describe, expect, it } from "vitest";
import type { LineMatch, PlanLine } from "../video-plan/plan-types";
import { easyShotsKey, easyShotsList, easyShotsText, easyTick, readEasyShots } from "./easy-shots";
import { fitted, goodUntil, logText, momentAt, troubleOf, type ShotLog } from "./shot-log";
import { planText, problemsText, readVisuals, visualsAgain, visualsKey, visualsText, withVisualPictures, type AskFacts } from "./visuals-ask";

const say = (text: string, each = 0.35) => text.split(" ").map((word, i) => ({ text: word, start: 10 + i * each, end: 10 + (i + 1) * each - 0.03 }));
const line = (id: string, text: string, more: Partial<PlanLine> = {}): PlanLine => ({ id, role: "line", text, layout: "face-full", editedByPerson: false, ...more });
const log = (mediaId: string, shows: string, more: Partial<ShotLog["moments"][number]> = {}, rest: Partial<ShotLog> = {}): ShotLog =>
  ({ version: 1, mediaId, name: `${mediaId}.mov`, seconds: 20, width: 2160, height: 3840, looked: 1, described: true, moments: [{ start: 0, end: 20, shows, light: 0.4, shake: 0, ...more }], ...rest });
const lines = [line("line-a", "We plant tomatoes on the roof every single spring"), line("line-b", "The birds ate them last year", { shotNote: "an empty pot" })];
const facts = (more: Partial<AskFacts> = {}): AskFacts => ({
  lines, words: { "line-a": say(lines[0].text), "line-b": say(lines[1].text) }, talking: new Set(["media-cam"]),
  shots: { "media-cam": log("media-cam", "somebody at a table", { speaker: true }), "media-roof": log("media-roof", "a roof full of tomato plants", { words: "ROOF 4" }) }, ...more,
});
const answer = (pictures: unknown[], missing: unknown[] = []) => `Here it is: {"lines": [{"line": "l1", "pictures": ${JSON.stringify(pictures)}, "framing": "close", "push": true}], "missing": ${JSON.stringify(missing)}}`;

describe("asking what is seen", () => {
  it("gives the words with their seconds, the clips under short names, and what stands in each", () => {
    const text = visualsText(facts({ trouble: { "line-b": ["dark"] }, taste: "Little text.", suggested: { "line-b": "a bird on the wall" } }));
    expect(text).toMatch(/We@0 plant@0\.[34]/);
    expect(text).toContain("their note for the shot: an empty pot");
    expect(text).toContain("a bird on the wall");
    expect(text).toContain("TROUBLE: dark");
    expect(text).toContain("Little text.");
    expect(text).toContain("a roof full of tomato plants; reads “ROOF 4”");
    expect(text).not.toContain("line-a");
  });
  it("reads the answer back into real ids, and drops what isn't there", () => {
    const read = readVisuals(answer([{ words: "tomatoes on the roof", clip: "c2", at: 3, why: "it is the roof" }, { words: "every spring", clip: "c9", at: 0 }, { clip: "c2" }], [{ line: "l2", what: "a clip of the birds?", words: "The birds", kind: "clip" }, { line: "l7", what: "a car" }]), facts())!;
    expect(read.plan["line-a"]).toMatchObject({ by: "claude", framing: "close", push: true, pictures: [{ words: "tomatoes on the roof", mediaId: "media-roof", at: 3 }] });
    expect(read.missing).toEqual([{ lineId: "line-b", what: "a clip of the birds", kind: "clip", words: "The birds" }]);
    expect(readVisuals("I can't.", facts())).toBeNull();
  });
  it("shows it its own plan and what came out wrong in the same short names", () => {
    const { plan } = readVisuals(answer([{ words: "tomatoes", clip: "c2", at: 3 }]), facts())!;
    expect(JSON.parse(planText(plan, facts()))).toEqual({ lines: [{ line: "l1", pictures: [{ words: "tomatoes", clip: "c2", at: 3 }], framing: "close", push: true }] });
    expect(problemsText([{ lineId: "line-b", text: "The face is dark." }, { text: "Little B-roll." }], facts())).toBe("- l2: The face is dark.\n- Little B-roll.");
    expect(visualsAgain({ "line-a": { pictures: [{ words: "the green house", mediaId: "media-roof", at: 0 }] } }, facts())).toMatch(/^- l1: /);
  });
  it("pushes in at most twice", () => {
    const many = Array.from({ length: 4 }, (_, i) => line(`m${i}`, `line number ${i}`));
    const read = readVisuals(JSON.stringify({ lines: many.map((_, i) => ({ line: `l${i + 1}`, pictures: [], push: true })) }), { ...facts(), lines: many })!;
    expect(Object.values(read.plan).filter((item) => item.push)).toHaveLength(2);
  });
  it("is asked again for another script, other clips or another taste, and not otherwise", () => {
    const key = visualsKey(facts());
    expect(visualsKey(facts({ trouble: { "line-a": ["dark"] } }))).toBe(key);
    expect(visualsKey(facts({ lines: [lines[0]] }))).not.toBe(key);
    expect(visualsKey(facts({ shots: {} }))).not.toBe(key);
    expect(visualsKey(facts({ style: { noPush: true } }))).not.toBe(key);
  });
});

describe("their own taste in the asking", () => {
  it("asks for one long picture with them in it, or for many of things", () => {
    expect(visualsText(facts({ style: { broll: 0.15 } }))).toContain("with them in it");
    const many = visualsText(facts({ style: { broll: 0.6, stillShot: 3 } }));
    expect(many).toContain("Show things more than the speaker");
    expect(many).toContain("about every 2.1 seconds");
    expect(visualsText(facts())).not.toContain("What this person likes");
  });
  it("sends a slow plan back when they like it quick, and not otherwise", () => {
    const one = { "line-a": { pictures: [{ words: lines[0].text, mediaId: "media-roof", at: 0 }] } };
    const slow = { "line-a": say(lines[0].text, 0.6), "line-b": say(lines[1].text) };
    expect(visualsAgain(one, facts({ words: slow, style: { stillShot: 2.5 } }))).toContain("two or three different pictures");
    expect(visualsAgain(one, facts({ words: slow }))).not.toContain("two or three different pictures");
  });
});

describe("a line that shows a picture", () => {
  const match = (more: Partial<LineMatch> = {}): LineMatch => ({ lineId: "line-b", status: "missing", confidence: 0, candidates: [], pictureStatus: "needs-pick", ...more }) as LineMatch;
  const own = [line("line-b", "The birds ate them", { layout: "broll-over-voice" })];
  const plan = { "line-b": { pictures: [{ words: "birds", mediaId: "media-roof", at: 4 }] } };
  it("gets what the clip shows, which no matching of words could find", () => {
    expect(withVisualPictures([match()], own, plan, facts().shots)[0]).toMatchObject({ pictureStatus: "matched", status: "matched", picture: { mediaId: "media-roof", sourceIn: 4 } });
  });
  it("keeps the one the person picked, and leaves a line that shows the face", () => {
    const picked = match({ pictureChosenBy: "person" });
    expect(withVisualPictures([picked], own, plan, facts().shots)[0]).toBe(picked);
    const face = match();
    expect(withVisualPictures([face], [line("line-b", "The birds")], plan, facts().shots)[0]).toBe(face);
  });
});

describe("the shot log", () => {
  it("says what nobody could see: dark, no face, cut off, shaky", () => {
    const head = { x: 0.3, y: 0.2, w: 0.3, h: 0.3 };
    expect(troubleOf({ light: 0.4, faceLight: 0.4, shake: 0, head }, true, 0.02)).toEqual([]);
    expect(troubleOf({ light: 0.02, shake: 0.05, head: undefined }, true, 0.02, 0.4)).toEqual(["dark", "no-face", "cut-off", "shaky"]);
    expect(troubleOf({ light: 0.4, faceLight: 0.05, shake: 0, head }, true, 0.02)).toEqual(["dark"]);
    expect(troubleOf({ light: 0.4, shake: 0 }, false, 0.02)).toEqual([]);
    // A desk under one lamp is not a dark picture; a face in the dark beside a lamp is.
    expect(troubleOf({ light: 0.06, lit: 0.3, shake: 0 }, false, 0.02)).toEqual([]);
    expect(troubleOf({ light: 0.06, lit: 0.12, shake: 0 }, false, 0.02)).toEqual(["dark"]);
    expect(troubleOf({ light: 0.06, lit: 0.3, shake: 0, head }, true, 0.02)).toEqual(["dark"]);
  });
  it("marks footage filmed the other way round, unless what it is about fits the slice", () => {
    const wide = { width: 3840, height: 2160 }, tall = { width: 1080, height: 1920 };
    expect(fitted(log("a", "a face", { part: 0.8 }, wide), tall).moments[0].trouble).toEqual(["sideways"]);
    expect(fitted(log("a", "a cup", { part: 0.2 }, wide), tall).moments[0].trouble).toBeUndefined();
    // Full HD the wrong way round is blown up almost twice.
    expect(fitted(log("a", "a phone", {}, { width: 1920, height: 1080 }), tall).moments[0].trouble).toEqual(["sideways"]);
    const same = log("a", "a face", { part: 0.8 });
    expect(fitted(same, tall)).toBe(same);
  });
  it("finds the moment at a second, and tells somebody talking as one shot", () => {
    const two: ShotLog = { ...log("a", "x"), moments: [{ start: 0, end: 5, shows: "a door", light: 0.4, shake: 0 }, { start: 5, end: 20, shows: "a cat", light: 0.4, shake: 0 }] };
    expect([momentAt(two, 2)?.shows, momentAt(two, 5.5)?.shows, momentAt(two, 40)?.shows, momentAt(undefined, 1)]).toEqual(["a door", "a cat", "a cat", undefined]);
    expect(momentAt(two, 5)?.shows).toBe("a cat");
    expect([goodUntil(two, 1), goodUntil({ ...two, moments: [two.moments[0], { ...two.moments[1], trouble: ["dark"] }] }, 1)]).toEqual([20, 5]);
    expect(logText(two).split("\n")).toHaveLength(3);
    expect(logText(two, "(talking to the camera)", true).split("\n")).toHaveLength(2);
    const heard = log("a", "a pool under a blue sky", { speaker: false, trouble: ["no-face"] });
    expect(logText(heard, "(talking to the camera)", true)).toMatch(/nobody is seen talking/);
    expect(logText(heard, "(talking to the camera)", true)).not.toContain("TROUBLE");
  });
});

describe("easy shots to film", () => {
  const script = [line("h", "I quit my job in March", { role: "hook" }), line("x", ""), line("a", "Every night I sew one bag", { shotNote: "the sewing machine" })];
  const raw = JSON.stringify({ shots: [{ line: "l1", shot: "Your office badge on the table.", kind: "clip" }, { line: "l2", shot: "Hands guiding cloth under the needle", kind: "screen" }, { line: "l5", shot: "A boat" }] });
  it("asks about the lines that are said, with what they already plan", () => {
    expect(easyShotsText(script)).toBe("The script:\nl1: I quit my job in March\nl2: Every night I sew one bag\n  they already plan to film: the sewing machine");
  });
  it("takes one for each line that exists, and nothing that runs on", () => {
    expect(readEasyShots(raw, script)).toEqual([{ lineId: "h", shot: "Your office badge on the table", kind: "clip" }, { lineId: "a", shot: "Hands guiding cloth under the needle", kind: "screen" }]);
    expect(readEasyShots(JSON.stringify({ shots: [{ line: "l1", shot: "word ".repeat(30) }] }), script)).toEqual([]);
    expect(readEasyShots("no", script)).toBeNull();
  });
  it("goes on the list to copy, ticked or not, and is thought of again for another script", () => {
    expect(easyShotsList(readEasyShots(raw, script)!, script, { [easyTick("h")]: true })).toBe("[x] Your office badge on the table (Hook)\n[ ] Hands guiding cloth under the needle (line 2)");
    expect(easyShotsKey(script)).not.toBe(easyShotsKey(script.slice(0, 2)));
  });
});
