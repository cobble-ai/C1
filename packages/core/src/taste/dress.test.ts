import { describe, expect, it } from "vitest";
import type { Clip } from "../types/timeline";
import { DEFAULT_LAYOUT_TRANSFORM } from "../video-plan/plan-layouts";
import { dressLines, pictureWindows, readsItself, unseen, type DressFacts, type DressLine, type SeenHead } from "./dress";
import type { ShotLog } from "./shot-log";
import type { PlanLine } from "../video-plan/plan-types";
import { longestStill, TASTE } from "./rules";
import { checkVisuals, coverUnseen, findPhrase, type VisualPlan } from "./visuals";

const say = (text: string, from: number, each = 0.35) => text.split(" ").map((word, i) => ({ text: word, start: from + i * each, end: from + (i + 1) * each - 0.03 }));
const clip = (id: string, mediaId: string, startTime: number, duration: number, inPoint = 0): Clip => ({
  id, mediaId, trackId: "main", startTime, duration, inPoint, outPoint: inPoint + duration, effects: [], audioEffects: [], transform: DEFAULT_LAYOUT_TRANSFORM, volume: 1, keyframes: [], metadata: { planPart: "speech", planLineId: id },
}) as unknown as Clip;
const log = (mediaId: string, more: Partial<ShotLog["moments"][number]> = {}, seconds = 20): ShotLog => ({ version: 1, mediaId, name: `${mediaId}.mov`, seconds, width: 2160, height: 3840, looked: 1, described: true, moments: [{ start: 0, end: seconds, shows: "a roof full of tomato plants", light: 0.4, shake: 0, ...more }] });
const HEAD: SeenHead = { head: { x: 0.35, y: 0.5, w: 0.25, h: 0.2 }, light: 0.4, faceLight: 0.4 };
let n = 0;
const facts = (more: Partial<DressFacts> = {}): DressFacts => ({
  canvas: { width: 1080, height: 1920 }, sizes: { cam: { width: 2160, height: 3840, seconds: 60 }, roof: { width: 2160, height: 3840, seconds: 20 }, photo: { width: 3000, height: 4000, still: true } },
  shots: { roof: log("roof"), photo: { ...log("photo"), still: true } }, seen: () => HEAD, pictureTrackId: "broll", newId: (hint) => `${hint}-${(n += 1)}`, ...more,
});
const line = (id: string, text: string, start: number, seconds: number): DressLine => ({ lineId: id, layout: "face-full", start, end: start + seconds, clips: [clip(id, "cam", start, seconds, start)], words: say(text, start + 0.05) });
const FIRST = line("a", "We plant tomatoes on the roof every single spring", 0, 3.4);
const plan = (words: string, mediaId = "roof", more = {}): VisualPlan => ({ a: { pictures: [{ words, mediaId, at: 2, ...more }] } });

describe("dressing the cut", () => {
  it("puts a picture on its words, muted and over the speaker, whose voice goes on", () => {
    const { lines, added } = dressLines([FIRST], plan("tomatoes on the roof"), facts());
    const picture = lines[0].clips.find((item) => item.metadata?.planPart === "visual")!;
    expect(picture.volume).toBe(0);
    expect(picture.startTime).toBeCloseTo(FIRST.words[2].start - 0.08, 2);
    expect(picture.startTime + picture.duration).toBeGreaterThanOrEqual(FIRST.words[5].end);
    expect(picture.inPoint).toBe(2);
    expect(added).toHaveLength(1);
    const speech = lines[0].clips.filter((item) => item.metadata?.planPart === "speech");
    expect(speech.reduce((sum, item) => sum + item.duration, 0)).toBeCloseTo(3.4);
    speech.forEach((item, i) => i && expect(item.inPoint).toBeCloseTo(speech[i - 1].outPoint));
  });
  it("never shows a flash of a picture, or of the speaker between two", () => {
    const windows = pictureWindows(FIRST, { pictures: [{ words: "tomatoes", mediaId: "roof", at: 0 }, { words: "every single spring", mediaId: "photo", at: 0 }] });
    expect(windows).toHaveLength(2);
    for (const window of windows) expect(window.end - window.start).toBeGreaterThanOrEqual(TASTE.brollSeconds - 0.11);
    expect(windows[1].start - windows[0].end === 0 || windows[1].start - windows[0].end >= 0.8).toBe(true);
    for (const window of windows) expect(window.wordAt - window.start).toBeLessThanOrEqual(0.35);
  });
  it("frames the speaker on their face, and the next line another size", () => {
    const { lines } = dressLines([FIRST, line("b", "Last year the birds ate them", 3.4, 2.4)], {}, facts());
    const [a, b] = lines.map((item) => item.clips[0]);
    expect(a.metadata?.planFramed).toBe(true);
    expect(a.transform.crop!.height).toBeLessThan(0.8);
    expect(Math.abs(a.transform.crop!.height - b.transform.crop!.height) / a.transform.crop!.height).toBeGreaterThan(TASTE.differ);
  });
  it("lets no shot stand still too long: a push, or two framings when they want no zooms", () => {
    const long = line("a", "We plant tomatoes on the roof every single spring, and then we wait for them to come up", 0, 6);
    expect(dressLines([long], {}, facts()).lines[0].clips[0].keyframes.length).toBeGreaterThan(0);
    const cut = dressLines([long], {}, facts({ style: { noPush: true } })).lines[0].clips;
    expect(cut.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...cut.map((item) => item.duration))).toBeLessThanOrEqual(longestStill({ noPush: true }) + 0.25);
    expect(cut.every((item) => !item.keyframes.length)).toBe(true);
    expect(cut[0].transform.crop).not.toEqual(cut[1].transform.crop);
    const held = dressLines([long], { a: { pictures: [], held: true } }, facts()).lines[0].clips;
    expect(held).toHaveLength(1);
    expect(held[0].keyframes).toEqual([]);
  });
  it("leaves a face filmed so low that the pixels can't bring it up as it was filmed, not softened for nothing", () => {
    const low = { cam: { width: 720, height: 1280, seconds: 60 } };
    const at = (y: number) => dressLines([FIRST], {}, facts({ sizes: low, canvas: { width: 720, height: 1280 }, seen: () => ({ ...HEAD, head: { x: 0.25, y, w: 0.5, h: 0.3 } }) })).lines[0].clips[0].transform.crop;
    expect(at(0.55)?.height ?? 1).toBeCloseTo(1, 2);
    expect(at(0.35)!.height).toBeLessThan(0.95);
  });
  it("leaves a clip without a face as it was filmed, and one that is dark gets its shadows lifted", () => {
    expect(dressLines([FIRST], {}, facts({ seen: () => ({ head: null }) })).lines[0].clips[0].transform).toEqual(DEFAULT_LAYOUT_TRANSFORM);
    expect(dressLines([FIRST], {}, facts({ seen: () => ({ ...HEAD, faceLight: 0.07 }) })).lines[0].clips[0].colorGrading).toBeTruthy();
    expect(dressLines([FIRST], {}, facts()).lines[0].clips[0].colorGrading).toBeUndefined();
  });
  it("lifts a dim picture a little, and leaves a dark face in good light alone", () => {
    const grade = (seen: Partial<SeenHead>) => dressLines([FIRST], {}, facts({ seen: () => ({ ...HEAD, ...seen }) })).lines[0].clips[0].colorGrading;
    expect(grade({ light: 0.28, faceLight: 0.28 })).toBeTruthy();
    expect(grade({ light: 0.45, faceLight: 0.22 })).toBeUndefined();
    const lamp = dressLines([FIRST], plan("tomatoes on the roof"), facts({ shots: { roof: log("roof", { light: 0.06, lit: 0.25 }) } })).lines[0].clips.find((item) => item.metadata?.planPart === "visual")!;
    const curve = lamp.colorGrading!.curves!.rgb;
    const near = dressLines([FIRST], plan("tomatoes on the roof"), facts({ shots: { roof: log("roof", { light: 0.06, lit: 0.25, litBox: { x: 0, y: 0.35, w: 1, h: 0.3 } }) } })).lines[0].clips.find((item) => item.metadata?.planPart === "visual")!.transform.crop!;
    // And fills the picture, from the footage's own pixels.
    expect(near.height).toBeLessThan(0.62);
    expect(near.height).toBeGreaterThan(0.43);
    expect(near.y + near.height / 2).toBeCloseTo(0.5, 1);
    // What the lamp shines on comes up; the dark round it hardly does.
    expect(curve[2].y).toBeLessThan(0.2);
    expect(curve[3].y).toBeGreaterThan(0.24);
  });
  it("shows somebody who is small in a picture from closer by, with what they are doing", () => {
    const small = { head: { x: 0.44, y: 0.4, w: 0.12, h: 0.08 }, focus: { x: 0.6, y: 0.6 } };
    const crop = (part: number) => dressLines([FIRST], plan("tomatoes on the roof"), facts({ shots: { roof: log("roof", { ...small, part }) } })).lines[0].clips.find((item) => item.metadata?.planPart === "visual")!.transform.crop!;
    expect(crop(0.3).width).toBeLessThan(0.6);
    expect(crop(0.7).width).toBeGreaterThanOrEqual(0.76);
    expect(crop(0.3).x + crop(0.3).width).toBeGreaterThan(0.6);
  });
  it("gives a photo a slow push", () => {
    const { lines } = dressLines([FIRST], plan("tomatoes on the roof", "photo"), facts());
    expect(lines[0].clips.find((item) => item.metadata?.planPart === "visual")!.keyframes.length).toBeGreaterThan(0);
  });
  it("makes nothing over the speaker when they want to stay on screen", () => {
    expect(dressLines([FIRST], plan("tomatoes on the roof"), facts({ style: { noBroll: true } })).added).toEqual([]);
    expect(dressLines([FIRST], plan("tomatoes on the roof", "roof", { asked: true }), facts({ style: { noBroll: true } })).added).toHaveLength(1);
  });
  it("lets words that can be read in the footage be read there, and not twice", () => {
    const said = (text: string) => say(text, 0);
    expect([readsItself("1000 Users", said("a thousand users.")), readsItself("1000 Users", said("we never got a thousand users at all")), readsItself(undefined, said("users")), readsItself("OPEN", said("open")), readsItself("1000", said("a thousand users")), readsItself("USERS", said("a thousand users"))]).toEqual([true, false, false, true, true, false]);
    const shown = dressLines([FIRST], plan("tomatoes on the roof"), facts({ shots: { roof: log("roof", { words: "Tomatoes on the roof" }) } })).lines[0].clips.find((item) => item.metadata?.planPart === "visual")!;
    expect(shown.metadata?.planReads).toBe(true);
  });
  it("tells a shot nobody can see", () => {
    expect([unseen(HEAD), unseen({ head: null }), unseen({ ...HEAD, cut: 0.4 }), unseen({ ...HEAD, faceLight: 0.05 })]).toEqual([null, "no-face", "cut-off", "dark"]);
  });
});

describe("a line that is a picture all through", () => {
  const voice = (picture: Clip): DressLine => ({ ...line("a", "We plant tomatoes on the roof every single spring and then we wait for them", 0, 6), layout: "broll-over-voice", clips: [{ ...clip("a", "cam", 0, 6), metadata: { planPart: "speech", planLineId: "a" } } as Clip, { ...picture, metadata: { planPart: "picture", planLineId: "a" } } as Clip] });
  const pictures = (visuals: VisualPlan) => dressLines([voice(clip("p", "roof", 0, 6, 2))], visuals, facts()).lines[0].clips.filter((item) => item.metadata?.planPart !== "speech").sort((x, y) => x.startTime - y.startTime);
  it("shows the second picture on its own words, and nothing twice at once", () => {
    const seen = pictures({ a: { pictures: [{ words: "tomatoes on the roof", mediaId: "roof", at: 2 }, { words: "then we wait for them", mediaId: "photo", at: 0 }] } });
    expect(new Set(seen.map((item) => item.mediaId))).toEqual(new Set(["roof", "photo"]));
    seen.slice(1).forEach((item, i) => expect(item.startTime).toBeGreaterThanOrEqual(seen[i].startTime + seen[i].duration - 0.01));
    expect(seen.reduce((sum, item) => sum + item.duration, 0)).toBeCloseTo(6, 1);
  });
  it("looks closer halfway when there is only one, inside its real pixels", () => {
    const seen = pictures({ a: { pictures: [{ words: "tomatoes on the roof", mediaId: "roof", at: 2 }] } });
    expect(seen).toHaveLength(2);
    expect(Math.max(...seen.map((item) => item.duration))).toBeLessThanOrEqual(longestStill() + 0.25);
    expect(seen[1].transform.crop!.width * 2160).toBeGreaterThanOrEqual(1080 / TASTE.enlarge - 1);
    expect(seen[1].inPoint).toBeCloseTo(seen[0].outPoint, 2);
  });
  it("gives the first picture its own time before the second one comes", () => {
    const early = { a: { pictures: [{ words: "We plant", mediaId: "roof", at: 2 }, { words: "on the roof", mediaId: "photo", at: 0 }] } };
    const seen = pictures(early);
    expect(seen[0]).toMatchObject({ mediaId: "roof", startTime: 0 });
    expect(seen[0].duration).toBeGreaterThanOrEqual(TASTE.brollSeconds - 0.01);
    expect(Math.min(...seen.map((item) => item.duration))).toBeGreaterThanOrEqual(TASTE.brollSeconds - 0.01);
  });
  it("stays on it when the moment is meant to be held", () => expect(pictures({ a: { pictures: [{ words: "tomatoes on the roof", mediaId: "roof", at: 2 }], held: true } })).toHaveLength(1));
});

describe("the check before the cut", () => {
  const lines = [{ id: "a", text: "We plant tomatoes on the roof every single spring", layout: "face-full" }] as never;
  const check = (visuals: VisualPlan, more = {}) => checkVisuals(visuals, { lines, words: { a: FIRST.words }, shots: { roof: log("roof"), dark: log("dark", { trouble: ["dark"] }), cam: log("cam", { speaker: true }) }, talking: new Set(["cam"]), ...more }).map((problem) => problem.kind);
  it("passes a picture that is there, on words that are in the line", () => expect(check(plan("tomatoes on the roof"))).toEqual([]));
  it.each([
    ["no-clip", plan("tomatoes", "gone")], ["words", plan("the green house")], ["trouble", plan("tomatoes", "dark")], ["talking", plan("tomatoes", "cam")], ["past-end", { a: { pictures: [{ words: "tomatoes", mediaId: "roof", at: 19.5 }] } }],
  ] as const)("stops %s", (kind, visuals) => expect(check(visuals)).toEqual([kind]));
  it("asks for another clip when the same one just goes on, and for more when a line that is all picture isn't covered", () => {
    const two = [...lines as unknown as PlanLine[], { id: "b", text: "Last year the birds ate them", layout: "broll-over-voice" } as PlanLine];
    const words = { a: FIRST.words, b: say("Last year the birds ate them", 3.4) };
    const shots = { roof: log("roof"), short: { ...log("short"), moments: [{ ...log("short").moments[0], end: 1.2 }, { ...log("short").moments[0], start: 1.2, trouble: ["dark"] as never }] }, long: { ...log("long"), moments: [{ ...log("long").moments[0], end: 1.2 }, { ...log("long").moments[0], start: 1.2 }] } };
    const kinds = (visuals: VisualPlan) => check(visuals, { lines: two, words, shots });
    expect(kinds({ a: { pictures: [{ words: "every single spring", mediaId: "roof", at: 0 }] }, b: { pictures: [{ words: "Last year the birds ate them", mediaId: "roof", at: 6 }] } })).toEqual(["twice"]);
    // Another moment from the same distance is a jump in the same picture; from another one it is a cut.
    const jump = (size: "wide" | "close") => check({ a: { pictures: [{ words: "every single spring", mediaId: "long", at: 0 }] }, b: { pictures: [{ words: "Last year the birds ate them", mediaId: "long", at: 6 }] } }, { lines: two, words, shots: { long: { ...log("long"), moments: [{ ...log("long").moments[0], end: 5, size: "wide" }, { ...log("long").moments[0], start: 5, size }] } } });
    expect(jump("wide")).toEqual(["twice"]);
    expect(jump("close")).toEqual([]);
    expect(kinds({ b: { pictures: [{ words: "Last year the birds ate them", mediaId: "short", at: 0 }] } })).toEqual(["bare"]);
    expect(kinds({ b: { pictures: [{ words: "Last year the birds ate them", mediaId: "long", at: 0 }] } })).toEqual([]);
    expect(kinds({ b: { pictures: [{ words: "Last year the birds ate them", mediaId: "roof", at: 6 }] } })).toEqual([]);
  });
  it("says when two pictures don't fit on one line", () => {
    const two = (first: string, second: string) => check({ a: { pictures: [{ words: first, mediaId: "roof", at: 0 }, { words: second, mediaId: "wall", at: 0 }] } }, { shots: { roof: log("roof"), wall: log("wall") } });
    expect(two("We plant", "tomatoes on the roof")).toEqual(["tight"]);
    expect(two("We plant tomatoes on", "roof every single spring")).toEqual([]);
  });
  it("puts something from the rest of the video over a speaker nobody can see, when Claude left it", () => {
    const own = [{ id: "a", text: "We plant tomatoes", layout: "face-full" }, { id: "b", text: "The birds ate them", layout: "face-full" }, { id: "c", text: "See you next spring", layout: "face-full" }] as PlanLine[];
    const words = { a: say(own[0].text, 0), b: say(own[1].text, 1.2), c: say(own[2].text, 2.8) };
    const facts = { lines: own, words, shots: { roof: log("roof"), wall: log("wall"), dark: log("dark", { trouble: ["dark"] }), cam: log("cam", { speaker: true }) }, talking: new Set(["cam"]), trouble: { c: ["cut-off" as const] } };
    const made: VisualPlan = { a: { pictures: [{ words: "tomatoes", mediaId: "roof", at: 2 }] }, b: { pictures: [{ words: "birds ate them", mediaId: "wall", at: 0 }] }, c: { pictures: [] } };
    const part = coverUnseen(made, facts).c.pictures[0];
    // Not the clip right before it, and not the same seconds again.
    expect(part.mediaId).toBe("roof");
    expect(Math.abs(part.at - 2)).toBeGreaterThan(1.1);
    expect(coverUnseen(made, { ...facts, trouble: {} })).toEqual(made);
    expect(coverUnseen(made, { ...facts, style: { noBroll: true } })).toEqual(made);
    expect(coverUnseen({ ...made, c: { pictures: [], by: "person" } }, facts).c.pictures).toEqual([]);
  });
  it("stops a number to read that isn't the one being said", () => {
    const own = [{ id: "a", text: "We had 40 plants last year", layout: "face-full" }, { id: "b", text: "Now we have 900", layout: "face-full" }];
    const reads = (sign: string, words = "40 plants") => check({ a: { pictures: [{ words, mediaId: "roof", at: 0 }] } }, { lines: own, words: { a: say(own[0].text, 0), b: say(own[1].text, 2.1) }, shots: { roof: log("roof", { words: sign }) } });
    expect(reads("900 plants")).toEqual(["reads"]);
    expect(reads("900 plants", "last year")).toEqual(["reads"]);
    expect(reads("40 plants")).toEqual([]);
    // A house number nobody talks about.
    expect(reads("No. 12", "last year")).toEqual([]);
    expect(reads("OPEN")).toEqual([]);
  });
  it("says when they want no B-roll", () => expect(check(plan("tomatoes"), { style: { noBroll: true } })).toEqual(["not-wanted"]));
  it("finds a phrase heard a little differently, and not one that isn't said", () => {
    expect(findPhrase(FIRST.words, "Tomatos on the roof")).toEqual({ first: 2, last: 5 });
    expect(findPhrase(FIRST.words, "in the garden shed")).toBeNull();
  });
});
