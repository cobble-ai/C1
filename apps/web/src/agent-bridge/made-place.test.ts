import { describe, expect, it } from "vitest";
import type { Box, FaceMoment } from "../services/faces/face-boxes";
import { bestSpot, nearestClear, placeWords, roomRound, type Place, type Spot } from "./made-place";

const TALL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const spot = (name: string, cover: number, patch: Partial<Spot> = {}): Spot => ({ place: { place: name }, reading: { texts: [] }, box: { x: 0, y: 0, w: 100, h: 100 }, cover, readable: true, onCaptions: false, ...patch });
const seen = (...faces: Box[]): FaceMoment[] => faces.map((face, at) => ({ at, faces: [face], guess: false }));
const px = (place: Place, canvas = TALL): Box => ({ x: Number(place.x) * canvas.width, y: Number(place.y) * canvas.height, w: Number(place.w) * canvas.width, h: Number(place.h) * canvas.height });

describe("the place for a clip nobody placed", () => {
  it("is the first clear one, so the template's own place wins when it is clear", () => {
    expect(bestSpot([spot("own", 0), spot("top", 0)])!.place.place).toBe("own");
    expect(bestSpot([spot("own", 0.3), spot("lower half", 0.02), spot("top", 0)])!.place.place).toBe("top");
  });
  it("is off the captions too when it can be, and never too small to read when something else can be read", () => {
    expect(bestSpot([spot("own", 0, { onCaptions: true }), spot("top", 0)])!.place.place).toBe("top");
    expect(bestSpot([spot("own", 0, { onCaptions: true }), spot("top", 0.4)])!.place.place).toBe("own");
    expect(bestSpot([spot("own", 0, { readable: false }), spot("top", 0.4)])!.place.place).toBe("top");
  });
  it("covers least when nothing is clear", () => {
    expect(bestSpot([spot("own", 0.5), spot("lower third", 0.2), spot("top", 0.3)])!.place.place).toBe("lower third");
    expect(bestSpot([])).toBeUndefined();
  });
  it("near a place on a face, the closest clear one is named", () => {
    const at = (y: number): Box => ({ x: 100, y, w: 800, h: 200 });
    const spots = [spot("top", 0, { box: at(100) }), spot("lower third", 0, { box: at(1300) }), spot("lower half", 0.4, { box: at(800) })];
    expect(nearestClear(spots, at(400))!.place.place).toBe("top");
    expect(nearestClear(spots, at(900))!.place.place).toBe("lower third");
    expect(nearestClear([spot("own", 0.3)], at(400))).toBeUndefined();
    expect(placeWords({ place: "lower third" })).toBe("“lower third”");
    expect(placeWords({ place: "region", x: 0.06, y: 0.6, w: 0.88, h: 0.2 })).toBe("{ x: 0.06, y: 0.6, w: 0.88, h: 0.2 }");
  });
});

describe("the room round the faces", () => {
  it("is above and below everywhere a face goes, not only where it starts", () => {
    const faces = seen({ x: 300, y: 500, w: 400, h: 400 }, { x: 400, y: 800, w: 400, h: 400 });
    const [below, above] = roomRound(faces, TALL, null).map((place) => px(place));
    expect(below.y).toBeGreaterThan(1200);
    expect(above.y + above.h).toBeLessThan(500);
    for (const room of [below, above]) expect(room.w).toBeGreaterThan(900);
  });
  it("stops above the captions", () => {
    const [below] = roomRound(seen({ x: 300, y: 500, w: 400, h: 400 }), TALL, { x: 100, y: 1400, w: 800, h: 100 }).map((place) => px(place));
    expect(below.y + below.h).toBeLessThan(1400);
  });
  it("is beside the face in a wide frame, and nowhere when faces fill it or there are none", () => {
    const rooms = roomRound(seen({ x: 100, y: 60, w: 700, h: 940 }), WIDE, null).map((place) => px(place, WIDE));
    expect(rooms).toHaveLength(1);
    expect(rooms[0].x).toBeGreaterThan(800);
    expect(roomRound(seen({ x: 0, y: 0, w: 1080, h: 1920 }), TALL, null)).toEqual([]);
    expect(roomRound([], TALL, null)).toEqual([]);
  });
});
