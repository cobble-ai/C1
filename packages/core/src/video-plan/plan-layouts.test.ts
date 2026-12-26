import { describe, expect, it } from "vitest";
import type { Project } from "../types/project";
import type { Track } from "../types/timeline";
import { arrangeSplit, frameInHalf, planLayoutForClip } from "./plan-build-layout";
import { ASSUMED_FACE, drawnRect, FACE_CLOSE_ZOOM, fillRect, halfOf, layoutFrame, readLayoutFromTracks, splitRects } from "./plan-layouts";
import type { LayoutId } from "./plan-types";

const PORTRAIT = { width: 1080, height: 1920 };
const LANDSCAPE = { width: 1920, height: 1080 };
const close = (a: number, b: number, slack = 0.01) => expect(Math.abs(a - b)).toBeLessThanOrEqual(slack);

describe("split halves", () => {
  it("9:16 stacks top and bottom on one line at 960 px", () => {
    const halves = splitRects(PORTRAIT);
    expect(halves.orientation).toBe("stacked");
    expect(halves.speaker).toEqual({ x: 0, y: 0, width: 1080, height: 960 });
    expect(halves.picture).toEqual({ x: 0, y: 960, width: 1080, height: 960 });
  });
  it("16:9 puts the speaker left and the picture right, meeting at 960 px", () => {
    const halves = splitRects(LANDSCAPE);
    expect(halves.orientation).toBe("side-by-side");
    expect(halves.speaker).toEqual({ x: 0, y: 0, width: 960, height: 1080 });
    expect(halves.picture).toEqual({ x: 960, y: 0, width: 960, height: 1080 });
  });
  it("odd sizes leave no gap and no overlap", () => {
    const halves = splitRects({ width: 721, height: 1281 });
    expect(halves.speaker.height + halves.picture.height).toBe(1281);
    expect(halves.picture.y).toBe(halves.speaker.height);
  });
});

describe("fillRect draws a window of exactly the rect's shape over exactly the rect", () => {
  const cases: Array<[string, { width: number; height: number }, { width: number; height: number }]> = [
    ["portrait source, 9:16 canvas", { width: 1080, height: 1920 }, PORTRAIT],
    ["landscape source, 9:16 canvas", { width: 1920, height: 1080 }, PORTRAIT],
    ["portrait source, 16:9 canvas", { width: 1080, height: 1920 }, LANDSCAPE],
    ["landscape source, 16:9 canvas", { width: 1920, height: 1080 }, LANDSCAPE],
  ];
  for (const [name, source, canvas] of cases) {
    it(name, () => {
      const halves = splitRects(canvas);
      for (const rect of [halves.speaker, halves.picture, { x: 0, y: 0, ...canvas }]) {
        const transform = fillRect(source, rect, canvas, ASSUMED_FACE);
        const drawn = drawnRect(transform, source, canvas).rect;
        close(drawn.x, rect.x, 0.05);
        close(drawn.y, rect.y, 0.05);
        close(drawn.width, rect.width, 0.05);
        close(drawn.height, rect.height, 0.05);
        // No stretch: the window has the rect's shape.
        const crop = transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
        close((crop.width * source.width) / (crop.height * source.height), rect.width / rect.height, 1e-3);
        // Inside the footage.
        expect(crop.x).toBeGreaterThanOrEqual(0);
        expect(crop.y).toBeGreaterThanOrEqual(0);
        expect(crop.x + crop.width).toBeLessThanOrEqual(1 + 1e-9);
        expect(crop.y + crop.height).toBeLessThanOrEqual(1 + 1e-9);
      }
    });
  }
});

describe("layout transforms, numerically", () => {
  const talking916 = { width: 1080, height: 1920 };
  const talking169 = { width: 1920, height: 1080 };
  const screen = { width: 1920, height: 1080 };

  it("face-close at 9:16 on portrait footage: 1/1.35 of the frame, top-aligned on the upper third", () => {
    const frame = layoutFrame({ layout: "face-close", canvas: PORTRAIT, speakerSize: talking916 });
    expect(frame.faceAssumed).toBe(true);
    const crop = frame.speaker.crop!;
    close(crop.width, 1 / FACE_CLOSE_ZOOM, 1e-5);
    close(crop.height, 1 / FACE_CLOSE_ZOOM, 1e-5);
    close(crop.x, (1 - 1 / FACE_CLOSE_ZOOM) / 2, 1e-5);
    // Centred on y = 1/3 but kept inside the footage: half the window is 0.37 > 1/3, so it starts at the top.
    close(crop.y, 0, 1e-6);
    expect(frame.speaker.scale.x).toBeCloseTo(1, 5);
    expect(frame.speaker.position).toEqual({ x: 0, y: 0 });
  });

  it("face-close at 16:9 on landscape footage: same zoom, upper third", () => {
    const frame = layoutFrame({ layout: "face-close", canvas: LANDSCAPE, speakerSize: talking169 });
    const crop = frame.speaker.crop!;
    close(crop.width, 1 / FACE_CLOSE_ZOOM, 1e-5);
    close(crop.y, 0, 1e-6);
  });

  it("face-close at 9:16 on landscape footage: a 9:16 window 1.35 times closer, centred across", () => {
    const frame = layoutFrame({ layout: "face-close", canvas: PORTRAIT, speakerSize: talking169 });
    const crop = frame.speaker.crop!;
    close(crop.width, (1080 / 1920) * (1080 / 1920) / FACE_CLOSE_ZOOM, 1e-5);
    close(crop.x + crop.width / 2, 0.5, 1e-5);
  });

  it("a detected face is used and is not 'assumed'", () => {
    const frame = layoutFrame({ layout: "face-close", canvas: PORTRAIT, speakerSize: talking916, face: { x: 0.4, y: 0.5 } });
    expect(frame.faceAssumed).toBe(false);
    close(frame.speaker.crop!.y + frame.speaker.crop!.height / 2, 0.5, 1e-5);
  });

  it("face-full changes nothing", () => {
    const frame = layoutFrame({ layout: "face-full", canvas: PORTRAIT, speakerSize: talking916 });
    expect(frame.speaker).toMatchObject({ position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, fitMode: "contain" });
    expect(frame.speaker.crop).toBeUndefined();
    expect(frame.picture).toBeUndefined();
  });

  it("face-top-screen-bottom at 9:16: speaker 1080×960 at the top, screen 1080×960 at the bottom", () => {
    const frame = layoutFrame({ layout: "face-top-screen-bottom", canvas: PORTRAIT, speakerSize: talking916, pictureSize: screen });
    // Speaker: the full width, half the height (0.5 of the source), around the upper third.
    const s = frame.speaker.crop!;
    close(s.width, 1, 1e-6);
    close(s.height, 0.5, 1e-6);
    close(s.y, 1 / 3 - 0.25, 1e-5);
    expect(frame.speaker.position).toEqual({ x: 0, y: -480 });
    // Screen: 1.125:1 of a 16:9 source = 0.6328 of its width, centred.
    const p = frame.picture!.crop!;
    close(p.width, 1.125 / (16 / 9), 1e-5);
    close(p.x, (1 - 1.125 / (16 / 9)) / 2, 1e-5);
    expect(frame.picture!.position).toEqual({ x: 0, y: 480 });
    close(frame.speaker.scale.x, 1, 1e-5);
    close(frame.picture!.scale.x, 1, 1e-5);
  });

  it("face-top-screen-bottom at 16:9: speaker left half, screen right half", () => {
    const frame = layoutFrame({ layout: "face-top-screen-bottom", canvas: LANDSCAPE, speakerSize: talking169, pictureSize: screen });
    expect(frame.speaker.position).toEqual({ x: -480, y: 0 });
    expect(frame.picture!.position).toEqual({ x: 480, y: 0 });
    close(frame.speaker.crop!.width, (960 / 1080) / (16 / 9), 1e-5);
    close(frame.speaker.crop!.height, 1, 1e-6);
    close(frame.picture!.crop!.width, (960 / 1080) / (16 / 9), 1e-5);
    // The two drawn halves meet on x = 960.
    const left = drawnRect(frame.speaker, talking169, LANDSCAPE).rect;
    const right = drawnRect(frame.picture!, screen, LANDSCAPE).rect;
    close(left.x + left.width, 960, 0.01);
    close(right.x, 960, 0.01);
  });

  for (const layout of ["screen-only", "broll-over-voice"] as const) {
    for (const [name, canvas] of [["9:16", PORTRAIT], ["16:9", LANDSCAPE]] as const) {
      it(`${layout} at ${name}: the picture covers the frame, the speaker is left as it is`, () => {
        const frame = layoutFrame({ layout, canvas, speakerSize: talking916, pictureSize: screen });
        const drawn = drawnRect(frame.picture!, screen, canvas).rect;
        close(drawn.width, canvas.width, 0.05);
        close(drawn.height, canvas.height, 0.05);
        expect(frame.speaker.crop).toBeUndefined();
      });
    }
  }

  it("centreFace frames the middle and is not assumed", () => {
    const frame = layoutFrame({ layout: "face-top-screen-bottom", canvas: PORTRAIT, speakerSize: talking916, pictureSize: screen, centreFace: true });
    expect(frame.faceAssumed).toBe(false);
    close(frame.speaker.crop!.y, 0.25, 1e-6);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The reader, against every layout the layout action builds.

function project(canvas: { width: number; height: number }): Project {
  const track = (id: string, name: string): Track => ({ id, type: "video", name, clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false });
  const media = (id: string, width: number, height: number, type = "video") => ({ id, name: `${id}.mov`, type, metadata: { duration: 60, width, height, frameRate: 30 } });
  const main = track("main", "Main");
  main.clips.push({
    id: "s1", mediaId: "talk", trackId: "main", startTime: 0, duration: 4, inPoint: 0, outPoint: 4, effects: [], audioEffects: [], keyframes: [], volume: 1,
    transform: { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 }, rotation: 0, opacity: 1, fitMode: "contain" },
    metadata: { planLineId: "L1" },
  } as never);
  return {
    id: "p", name: "p", createdAt: 0, modifiedAt: 0,
    settings: { ...canvas, frameRate: 30, sampleRate: 48000, channels: 2 },
    timeline: { duration: 4, subtitles: [], markers: [], tracks: [main] },
    mediaLibrary: { items: [media("talk", canvas.width, canvas.height), media("screen", 1920, 1080), media("broll", 1920, 1080)] },
  } as unknown as Project;
}

function applyLocally(p: Project, actions: ReturnType<typeof planLayoutForClip>["actions"]): Track[] {
  const tracks = structuredClone(p.timeline.tracks) as Track[];
  for (const action of actions) {
    const params = action.params as Record<string, unknown>;
    if (action.type === "track/add") tracks.splice(params.position as number, 0, { id: params.trackId as string, type: "video", name: params.name as string, clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false } as Track);
    if (action.type === "clip/add") tracks.find((t) => t.id === params.trackId)!.clips.push(params.sourceClip as never);
    if (action.type === "transform/update") for (const t of tracks) for (const c of t.clips) if (c.id === params.clipId) (c as { transform: unknown }).transform = params.transform;
  }
  return tracks;
}

describe("readLayoutFromTracks reads back every layout", () => {
  const kinds = { talk: "talking", screen: "screen", broll: "broll" } as const;
  const layouts: LayoutId[] = ["face-close", "face-full", "face-top-screen-bottom", "screen-only", "broll-over-voice"];
  for (const [name, canvas] of [["9:16", PORTRAIT], ["16:9", LANDSCAPE]] as const) {
    for (const layout of layouts) {
      it(`${layout} at ${name}`, () => {
        const p = project(canvas);
        const picture = layout === "broll-over-voice" ? { mediaId: "broll" } : layout === "screen-only" || layout === "face-top-screen-bottom" ? { mediaId: "screen" } : undefined;
        const planned = planLayoutForClip(p, { speakerClipId: "s1", layout, picture });
        expect(planned.error).toBeUndefined();
        const tracks = applyLocally(p, planned.actions);
        const sizes = Object.fromEntries(p.mediaLibrary.items.map((m) => [m.id, { width: m.metadata.width, height: m.metadata.height }]));
        const read = readLayoutFromTracks({ tracks, start: 0, end: 4, canvas, sizes, kinds });
        expect(read.layout).toBe(layout);
        expect(read.speakerClipId).toBe("s1");
        if (picture) expect(read.pictureClipId).toBe(planned.pictureClipId);
        // Without kinds, Main is the speaker and a picture above is B-roll.
        const plain = readLayoutFromTracks({ tracks, start: 0, end: 4, canvas, sizes });
        expect(plain.layout).toBe(layout === "screen-only" ? "broll-over-voice" : layout);
      });
    }
  }

  it("says none for an empty stretch and unknown for a picture-in-picture", () => {
    const p = project(PORTRAIT);
    const sizes = { talk: PORTRAIT, screen: { width: 1920, height: 1080 } };
    expect(readLayoutFromTracks({ tracks: p.timeline.tracks, start: 10, end: 12, canvas: PORTRAIT, sizes }).layout).toBe("none");
    const tracks = applyLocally(p, planLayoutForClip(p, { speakerClipId: "s1", layout: "broll-over-voice", picture: { mediaId: "screen" } }).actions);
    const pip = tracks[0].clips[0] as { transform: { scale: { x: number; y: number } } };
    pip.transform = { ...pip.transform, scale: { x: 0.4, y: 0.4 } };
    expect(readLayoutFromTracks({ tracks, start: 0, end: 4, canvas: PORTRAIT, sizes, kinds: { talk: "talking", screen: "screen" } }).layout).toBe("unknown");
  });

  it("a hand edit wins: zooming a face-close back out reads as face-full", () => {
    const p = project(PORTRAIT);
    const tracks = applyLocally(p, planLayoutForClip(p, { speakerClipId: "s1", layout: "face-close" }).actions);
    (tracks[0].clips[0] as { transform: unknown }).transform = { position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, anchor: { x: 0.5, y: 0.5 }, rotation: 0, opacity: 1, fitMode: "contain" };
    expect(readLayoutFromTracks({ tracks, start: 0, end: 4, canvas: PORTRAIT, sizes: { talk: PORTRAIT } }).layout).toBe("face-full");
  });
});

describe("planLayoutForClip", () => {
  it("refuses a picture layout with no picture, and a picture below the speaker", () => {
    const p = project(PORTRAIT);
    expect(planLayoutForClip(p, { speakerClipId: "s1", layout: "screen-only" }).error).toMatch(/pictureClipId/);
    expect(planLayoutForClip(p, { speakerClipId: "nope", layout: "face-full" }).error).toMatch(/no clip/);
  });
  it("mutes the picture and fits it to the speaker's stretch", () => {
    const p = project(PORTRAIT);
    const planned = planLayoutForClip(p, { speakerClipId: "s1", layout: "screen-only", picture: { mediaId: "screen", sourceIn: 5 } });
    const add = planned.actions.find((a) => a.type === "clip/add")!;
    const clip = (add.params as { sourceClip: { volume: number; inPoint: number; outPoint: number; startTime: number; metadata: Record<string, unknown> } }).sourceClip;
    expect(clip.volume).toBe(0);
    expect([clip.startTime, clip.inPoint, clip.outPoint]).toEqual([0, 5, 9]);
    expect(clip.metadata.planLineId).toBe("L1");
  });
});

describe("two clips side by side (prompt 27)", () => {
  const tall = { width: 1080, height: 1920 };
  const face = { width: 1920, height: 1080 };
  it("splits either way and in either order, and reads each back as the split it is", () => {
    for (const canvas of [tall, { width: 1920, height: 1080 }]) for (const orientation of ["stacked", "side-by-side"] as const) for (const pictureFirst of [false, true]) {
      const frame = layoutFrame({ layout: "face-top-screen-bottom", canvas, speakerSize: face, pictureSize: face, split: { orientation, pictureFirst } });
      const speaker = halfOf(frame.speaker, face, canvas)!;
      const picture = halfOf(frame.picture!, face, canvas)!;
      expect([speaker.half, picture.half]).toEqual(orientation === "stacked" ? (pictureFirst ? ["bottom", "top"] : ["top", "bottom"]) : pictureFirst ? ["right", "left"] : ["left", "right"]);
      const clip = (id: string, transform: unknown) => ({ id, mediaId: id, startTime: 0, duration: 2, transform }) as never;
      const read = readLayoutFromTracks({ tracks: [{ type: "video", name: "B-roll", clips: [clip("p", frame.picture)] }, { type: "video", name: "Main", clips: [clip("s", frame.speaker)] }] as never, start: 0, end: 2, canvas, sizes: { s: face, p: face }, kinds: { s: "talking", p: "screen" } });
      expect(read.layout).toBe("face-top-screen-bottom");
    }
  });

  it("moves and zooms the footage inside its half without moving the half, and never past the footage", () => {
    const half = splitRects(tall).picture;
    const project = (transform: unknown) => ({ settings: tall, mediaLibrary: { items: [{ id: "m", metadata: face }] }, timeline: { tracks: [{ type: "video", clips: [{ id: "c", mediaId: "m", startTime: 0, duration: 4, transform }] }] } }) as never;
    const start = fillRect(face, half, tall);
    const moved = frameInHalf(project(start), "c", { zoom: 2, x: 0.95, y: 0.2 });
    if ("error" in moved) throw new Error(moved.error);
    const now = halfOf(moved.transform, face, tall)!;
    expect(now.half).toBe("bottom");
    expect(now.view.zoom).toBeCloseTo(2, 1);
    expect(now.view.y).toBeCloseTo(0.25, 2);
    expect(now.view.x).toBeLessThan(0.95);
    const crop = moved.transform.crop!;
    expect(crop.x + crop.width).toBeLessThanOrEqual(1 + 1e-6);
    expect(frameInHalf(project({ ...start, scale: { x: 0.2, y: 0.2 } }), "c", { zoom: 2 })).toHaveProperty("error");
    const [turned] = arrangeSplit(project(moved.transform), 0, 4, { orientation: "side-by-side", swap: true });
    expect(halfOf(turned.transform, face, tall)?.half).toBe("left");
  });
});
