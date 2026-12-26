import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT_TRANSFORM, FACE_CLOSE_ZOOM, fillRect, layoutFrame, splitRects, type Clip, type Project, type Subtitle, type Transform } from "@openreel/core";
import { believed, FACE_PAD, padFace, sameFaceOnce, worstCover, type Box, type FaceMoment } from "./face-boxes";
import { captionBox, clearCaptionHeight, clearCaptions, keepCaptionsOffFaces } from "./caption-clear";
import type { FaceReply, FaceRequest, FoundFace } from "./face-protocol";
import { facesAt, faceTimes, setFaceWorker } from "./face-reader";
import { facesOver, momentsOver } from "./faces-over";
import { inFrame } from "./in-frame";

const TALL = { width: 1080, height: 1920 };
const near = (box: Box | null, want: Box, digits = 1) => { expect(box).not.toBeNull(); for (const key of ["x", "y", "w", "h"] as const) expect(box![key], key).toBeCloseTo(want[key], digits); };

/** A worker that finds what `see` says, and remembers what it was asked. */
function standIn(see: (key: string, time: number) => FoundFace[] | null | "broken") {
  const asked: Array<{ key: string; times: number[] }> = [];
  setFaceWorker(() => {
    let tell: (event: MessageEvent<FaceReply>) => void = () => undefined;
    return {
      addEventListener: ((type: string, listener: typeof tell) => { if (type === "message") tell = listener; }) as Worker["addEventListener"],
      terminate: () => undefined,
      postMessage: ((request: FaceRequest) => {
        if (request.type !== "file") return;
        const key = request.key.split("#")[0];
        asked.push({ key, times: request.times });
        const seen = request.times.map((time) => ({ time, faces: see(key, time) }));
        const broken = seen.some((frame) => frame.faces === "broken");
        queueMicrotask(() => tell({ data: { id: request.id, frames: broken ? [] : seen, ms: 10, detectMs: 5, ...(broken ? { error: "no" } : {}) } as FaceReply } as MessageEvent<FaceReply>));
      }) as Worker["postMessage"],
    };
  });
  return asked;
}
afterEach(() => setFaceWorker(null));

const face = (x: number, y: number, w = 0.2, h = 0.1): FoundFace => ({ x, y, w, h, score: 0.9 });
const clip = (id: string, mediaId: string, startTime: number, duration: number, patch: Partial<Clip> = {}): Clip => ({ id, mediaId, trackId: "main", startTime, duration, inPoint: 0, outPoint: duration, transform: DEFAULT_LAYOUT_TRANSFORM, effects: [], audioEffects: [], volume: 1, keyframes: [], ...patch }) as unknown as Clip;
let projects = 0;
const project = (tracks: Clip[][], kinds: Record<string, "talking" | "broll" | "screen"> = { talk: "talking", desk: "broll" }, size = TALL): Project => ({
  id: `p${(projects += 1)}`, settings: { ...TALL, frameRate: 30 }, codeOverlays: [],
  mediaLibrary: { items: Object.keys(kinds).map((id) => ({ id, type: "video", blob: new Blob([id]), metadata: { ...size, duration: 60 } })) },
  videoPlan: { mediaKinds: Object.fromEntries(Object.entries(kinds).map(([id, kind]) => [id, { kind, chosenBy: "person" }])), plan: { lines: [] } },
  timeline: { tracks: tracks.map((clips, i) => ({ id: `t${i}`, type: "video", name: i === tracks.length - 1 ? "Main" : "B-roll", clips })), markers: [], subtitles: [] },
}) as unknown as Project;

describe("the box round a head", () => {
  it("adds 35% above for hair, 20% below for the chin, 15% each side", () => {
    expect(FACE_PAD).toEqual({ up: 0.35, down: 0.2, side: 0.15 });
    near(padFace({ x: 0.4, y: 0.3, w: 0.2, h: 0.1 }), { x: 0.37, y: 0.265, w: 0.26, h: 0.155 }, 6);
  });
  it("stays inside the footage", () => {
    near(padFace({ x: 0, y: 0.01, w: 0.2, h: 0.2 }), { x: 0, y: 0, w: 0.23, h: 0.25 }, 6);
    near(padFace({ x: 0.9, y: 0.9, w: 0.1, h: 0.1 }), { x: 0.885, y: 0.865, w: 0.115, h: 0.135 }, 6);
  });
  it("counts a face both models found once, and two people twice", () => {
    const kept = sameFaceOnce([{ ...face(0.4, 0.3), score: 0.7 }, { ...face(0.41, 0.31), score: 0.95 }, face(0.1, 0.3)]);
    expect(kept.map((item) => item.score)).toEqual([0.95, 0.9]);
  });
});

describe("a face in the footage, drawn in the frame", () => {
  const part = { x: 0.4, y: 0.2, w: 0.2, h: 0.1 };
  const moved = (patch: Partial<Transform>): Transform => ({ ...DEFAULT_LAYOUT_TRANSFORM, ...patch });
  it("as filmed, moved and scaled", () => {
    near(inFrame(part, DEFAULT_LAYOUT_TRANSFORM, TALL, TALL), { x: 432, y: 384, w: 216, h: 192 });
    // Twice as large about the middle, then 100 right and 50 down: its top 142 are off the frame.
    near(inFrame(part, moved({ scale: { x: 2, y: 2 }, position: { x: 100, y: 50 } }), TALL, TALL), { x: 424, y: 0, w: 432, h: 242 });
  });
  it("wide footage inside a tall frame, with bars", () => {
    // 1920x1080 in 1080 wide: 607.5 tall, from 656.25 down.
    near(inFrame(part, DEFAULT_LAYOUT_TRANSFORM, { width: 1920, height: 1080 }, TALL), { x: 432, y: 656.25 + 121.5, w: 216, h: 60.75 });
  });
  it("a face close-up: the crop makes it larger", () => {
    const { speaker } = layoutFrame({ layout: "face-close", canvas: TALL, speakerSize: TALL });
    const box = inFrame(part, speaker, TALL, TALL)!;
    expect(box.w).toBeCloseTo(216 * FACE_CLOSE_ZOOM, 0);
    expect(box.x + box.w / 2).toBeCloseTo(540, 0);
  });
  it("the bottom half of a split: moved there, and cut at the crop", () => {
    const half = splitRects(TALL).picture;
    const transform = fillRect(TALL, half, TALL, { x: 0.5, y: 1 / 3 });
    const crop = transform.crop!;
    const box = inFrame(part, transform, TALL, TALL)!;
    expect(box.y).toBeCloseTo(half.y + ((part.y - crop.y) / crop.height) * half.height, 0);
    // Above the crop altogether: not in the picture.
    expect(inFrame({ x: 0.4, y: 0, w: 0.2, h: crop.y - 0.01 }, transform, TALL, TALL)).toBeNull();
  });
  it("a turned clip: the upright box round it; off the frame: nothing", () => {
    const box = inFrame({ x: 0.45, y: 0.45, w: 0.1, h: 0.1 }, moved({ rotation: 90 }), TALL, TALL);
    near(box, { x: 540 - 96, y: 960 - 54, w: 192, h: 108 });
    expect(inFrame(part, moved({ position: { x: 5000, y: 0 } }), TALL, TALL)).toBeNull();
  });
});

describe("the whole time something is on screen", () => {
  const moment = (at: number, ...faces: Box[]): FaceMoment => ({ at, faces, guess: false });
  const low = { x: 0, y: 1000, w: 1080, h: 300 };
  it("the worst moment and the worst face win", () => {
    const up = { x: 400, y: 200, w: 200, h: 200 }, down = { x: 400, y: 900, w: 200, h: 200 };
    expect(worstCover([moment(1, up), moment(2, up, down), moment(3, up)], low)).toEqual({ cover: 0.5, at: 2, guess: false });
    expect(worstCover([moment(1, up)], low)).toMatchObject({ cover: 0 });
    expect(worstCover([moment(1)], low)).toBeNull();
  });
  it("looks at every shot from its start to its end, about twice a second, and never at thousands of moments", () => {
    const cut = project([[clip("a", "talk", 0, 2), clip("b", "talk", 2, 4)]]);
    const times = momentsOver(cut, 1, 4);
    expect(times[0]).toBeCloseTo(1.04, 2);
    expect(times.some((time) => time > 1.9 && time < 2)).toBe(true);
    expect(times.some((time) => time > 2 && time < 2.1)).toBe(true);
    expect(times.at(-1)).toBeCloseTo(3.96, 2);
    for (let i = 1; i < times.length; i += 1) expect(times[i] - times[i - 1]).toBeLessThanOrEqual(0.51);
    expect(momentsOver(project([[clip("a", "talk", 0, 3600)]]), 0, 3600).length).toBeLessThan(250);
  });
  it("follows a face that moves during the shot", async () => {
    standIn((_, time) => [face(0.4, 0.2 + time * 0.1)]);
    const moments = await facesOver(project([[clip("a", "talk", 0, 4)]]), 0, 4);
    const box = { x: 0, y: 0.55 * 1920, w: 1080, h: 0.1 * 1920 };
    const worst = worstCover(moments, box)!;
    expect(worst.cover).toBeGreaterThan(0.6);
    expect(worst.at).toBeGreaterThan(3);
    // One look in the middle of the shot would have missed it.
    expect(worstCover(moments.filter((item) => Math.abs(item.at - 2) < 0.3), box)!.cover).toBe(0);
  });
});

describe("which faces are on screen", () => {
  it("several faces all count; one a clip on top hides does not", async () => {
    standIn((key) => (key === "talk" ? [face(0.1, 0.2), face(0.6, 0.2)] : []));
    const two = await facesOver(project([[], [clip("a", "talk", 0, 2)]]), 0, 2);
    expect(two.every((item) => item.faces.length === 2 && !item.guess)).toBe(true);
    const hidden = await facesOver(project([[clip("b", "desk", 0, 2)], [clip("a", "talk", 0, 2)]]), 0, 2);
    expect(hidden.flatMap((item) => item.faces)).toEqual([]);
  });
  it("nobody found in a clip of someone talking: the usual place, and it says it is a guess", async () => {
    standIn(() => []);
    const moments = await facesOver(project([[clip("a", "talk", 0, 2)]]), 0, 2);
    expect(moments.every((item) => item.guess && item.faces.length === 1)).toBe(true);
    near(moments[0].faces[0], { x: 0.34 * 1080, y: (1 / 3 - 0.1) * 1920, w: 0.32 * 1080, h: 0.2 * 1920 });
  });
  it("the same when this computer can't look at all", async () => {
    setFaceWorker(null);
    const moments = await facesOver(project([[clip("a", "talk", 0, 2)]]), 0, 2);
    expect(moments.every((item) => item.guess)).toBe(true);
  });
  it("a clip with nobody in it has no face, and no guess", async () => {
    standIn(() => []);
    const moments = await facesOver(project([[clip("b", "desk", 0, 2)]]), 0, 2);
    expect(moments.every((item) => !item.guess && !item.faces.length)).toBe(true);
  });
  it("a face missed for a moment is where it was last found, not a guess", async () => {
    standIn((_, time) => (time > 0.7 && time < 1.3 ? [] : [face(0.4, 0.5)]));
    const moments = await facesOver(project([[clip("a", "talk", 0, 2)]]), 0, 2);
    expect(moments.every((item) => item.faces.length === 1 && !item.guess && item.faces[0].y > 800)).toBe(true);
  });
  it("reads the footage where the clip starts in it, and at the clip's speed", async () => {
    const asked = standIn(() => [face(0.4, 0.2)]);
    await facesOver(project([[clip("a", "talk", 5, 2, { inPoint: 10, outPoint: 14, speed: 2 } as Partial<Clip>)]]), 5, 7);
    expect(Math.min(...asked.flatMap((item) => item.times))).toBeCloseTo(10.1, 1);
    expect(Math.max(...asked.flatMap((item) => item.times))).toBeCloseTo(13.9, 1);
  });
});

describe("a face too dark to be sure of (a head against a window)", () => {
  const dark = (x: number, y: number): FoundFace => ({ ...face(x, y), score: 0.3 });
  it("counts in a talking clip when it keeps turning up in the same place", async () => {
    standIn((_, time) => [time > 1.9 && time < 2.1 ? dark(0.7, 0.8) : dark(0.55 + time / 100, 0.2)]);
    const moments = await facesOver(project([[clip("a", "talk", 0, 4)]]), 0, 4);
    expect(moments.every((moment) => !moment.guess && moment.faces.length === 1 && moment.faces[0].y < 400 && moment.faces[0].x > 500)).toBe(true);
  });
  it("all over the place, it is the usual place and a guess", async () => {
    let n = 0;
    standIn(() => [dark(((n += 1) * 0.37) % 0.8, (n * 0.23) % 0.9)]);
    expect((await facesOver(project([[clip("a", "talk", 0, 4)]]), 0, 4)).every((moment) => moment.guess)).toBe(true);
  });
  it("never counts in B-roll: it is mostly hands and writing", async () => {
    standIn(() => [dark(0.4, 0.4)]);
    expect((await facesOver(project([[clip("a", "desk", 0, 4)]]), 0, 4)).every((moment) => !moment.faces.length && !moment.guess)).toBe(true);
  });
  it("a sure one anywhere in the stretch wins over the likely ones", () => {
    const sure = padFace(face(0.1, 0.1)), likely = { ...padFace(face(0.6, 0.6)), likely: true as const };
    expect(believed([[0, [likely]], [1, [likely]], [2, [sure]]])).toEqual([[2, [sure]]]);
  });
});

describe("looking once", () => {
  it("keeps what it found by file and time, and looks again when the file is another one", async () => {
    const asked = standIn(() => [face(0.4, 0.2)]);
    const media = { id: "talk", type: "video" as const, blob: new Blob(["one"]) };
    const from = faceTimes().samples;
    await facesAt(media, [1, 1.02, 2]);
    await facesAt(media, [1, 2, 3]);
    expect(asked.flatMap((item) => item.times)).toEqual([1, 2, 3]);
    expect(faceTimes().samples - from).toBe(3);
    await facesAt({ ...media, blob: new Blob(["two"]) }, [1]);
    expect(asked.flatMap((item) => item.times)).toEqual([1, 2, 3, 1]);
  });
  it("a file that can't be read is not told, and does not hold anybody up", async () => {
    standIn(() => "broken");
    expect([...(await facesAt({ id: "x", type: "video", blob: new Blob(["x"]) }, [1])).values()]).toEqual([null]);
  });
});

describe("the captions Cobble makes", () => {
  const style = { fontFamily: "Inter", fontSize: 80, color: "#ffffff", backgroundColor: "transparent", position: "bottom" as const };
  const cue = (startTime: number, patch: Partial<Subtitle> = {}): Subtitle => ({ id: `c${startTime}`, text: "two words", startTime, endTime: startTime + 1, style, ...patch });
  const wide = () => (text: string) => text.length * 40;
  const at = (seconds: number, y: number): FaceMoment => ({ at: seconds, faces: [{ x: 340, y, w: 400, h: 500 }], guess: false });
  it("stay where they are when no face is there", () => {
    expect(clearCaptionHeight([cue(0), cue(1)], [at(0.5, 300), at(1.5, 400)], TALL, wide)).toBeNull();
  });
  it("move to the nearest height that is clear all through the video, one for every caption", () => {
    const cues = [cue(0), cue(1)];
    const moments = [at(0.5, 300), at(1.5, 1300)];
    const height = clearCaptionHeight(cues, moments, TALL, wide)!;
    const y = height * 1920;
    // Between the first face (to 800) and the second (from 1300).
    expect(y).toBeGreaterThan(1100);
    expect(y).toBeLessThan(1300);
    const placed = cues.map((item) => captionBox({ ...item, cueSettings: { line: height * 100, snapToLines: false, lineAlign: "center" } }, TALL, wide)!);
    expect(placed[0].y).toBe(placed[1].y);
    expect(Math.max(...placed.map((box) => worstCover(moments, box)!.cover))).toBe(0);
  });
  it("stay above the phone's own buttons with all their lines, not only with their middle", () => {
    const text = "a caption that is so long that it takes three whole lines on a phone, whatever anybody does about it";
    const high = [cue(0, { text })];
    const height = clearCaptionHeight(high, [at(0.5, 300), { ...at(0.5, 900), faces: [{ x: 340, y: 500, w: 400, h: 840 }] }], TALL, wide)!;
    const box = captionBox({ ...high[0], cueSettings: { line: height * 100, snapToLines: false, lineAlign: "center" } }, TALL, wide)!;
    expect(box.y + box.h).toBeLessThanOrEqual(0.862 * 1920);
  });
  it("get a little smaller, all of them, when only that keeps them off a face", () => {
    const style = { fontSize: 100 } as Subtitle["style"];
    const cues = [cue(0, { style }), cue(1, { style })];
    // Two faces with a gap between them that a full-size caption doesn't fit in, and nothing free above or below.
    const faces = (gap: number): FaceMoment[] => [at(0.5, 0), at(1.5, 0)].map((moment) => ({ ...moment, faces: [{ x: 240, y: 200, w: 600, h: 900 - 200 }, { x: 240, y: 900 + gap, w: 600, h: 800 }] }));
    const roomy = clearCaptions(cues, faces(300), TALL, wide), tight = clearCaptions(cues, faces(45), TALL, wide), none = clearCaptions(cues, faces(10), TALL, wide);
    expect(roomy.cues[0].style!.fontSize).toBe(100);
    expect(new Set(tight.cues.map((item) => item.style!.fontSize)).size).toBe(1);
    expect(tight.cues[0].style!.fontSize).toBeLessThan(100);
    expect(tight.cues[0].style!.fontSize).toBeGreaterThanOrEqual(80);
    expect(none.cues[0].style!.fontSize).toBe(100);
  });
  it("do not move for a guess", () => {
    expect(clearCaptionHeight([cue(0)], [{ ...at(0.5, 1500), guess: true }], TALL, wide)).toBeNull();
  });
  it("are left alone once somebody placed them, and Cobble's own choice is made again", async () => {
    standIn(() => [face(0.3, 0.8, 0.4, 0.18)]);
    const cut = project([[clip("a", "talk", 0, 2)]]);
    const own = [cue(0, { cueSettings: { line: 90, snapToLines: false, lineAlign: "center" } })];
    expect((await keepCaptionsOffFaces(cut, own)).cues).toEqual(own);
    const first = await keepCaptionsOffFaces(cut, [cue(0), cue(1)], { measure: wide });
    expect(first.moved).toBeLessThan(80);
    expect(new Set(first.cues.map((item) => item.cueSettings?.line)).size).toBe(1);
    // The face is gone from there: the captions go back.
    standIn(() => [face(0.3, 0.2)]);
    const again = await keepCaptionsOffFaces({ ...cut, mediaLibrary: { items: cut.mediaLibrary.items.map((item) => ({ ...item, blob: new Blob(["new"]) })) } } as Project, first.cues, { measure: wide });
    expect(again.moved).toBeUndefined();
    expect(again.cues.every((item) => item.cueSettings === undefined)).toBe(true);
  });
});
