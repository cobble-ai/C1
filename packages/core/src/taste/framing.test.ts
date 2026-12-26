import { describe, expect, it } from "vitest";
import { drawnRect } from "../video-plan/plan-layouts";
import { faceFaults, type TasteBox } from "./measure";
import { frameHead, frameSubject, pushRoom, sizeOf, slowPush } from "./framing";
import { TASTE } from "./rules";

const TALL = { width: 1080, height: 1920 };
const WIDE = { width: 1920, height: 1080 };
const UHD = { width: 2160, height: 3840 };
const HD = { width: 1080, height: 1920 };
const head = (x: number, y: number, h: number, w = h * 1.2): TasteBox => ({ x: x - w / 2, y: y - h / 2, w, h });
const seen = (framed: ReturnType<typeof frameHead>, source: typeof TALL, frame: typeof TALL) => drawnRect(framed.transform, source, frame).rect;
const covers = (framed: ReturnType<typeof frameHead>, source: typeof TALL, frame: typeof TALL) => {
  const rect = seen(framed, source, frame);
  expect(rect.x).toBeLessThanOrEqual(0.5); expect(rect.y).toBeLessThanOrEqual(0.5);
  expect(rect.x + rect.width).toBeGreaterThanOrEqual(frame.width - 0.5); expect(rect.y + rect.height).toBeGreaterThanOrEqual(frame.height - 0.5);
};

describe("framing a face", () => {
  it.each([["4K", UHD], ["1080p", HD]] as const)("lifts a low face from %s footage without going past its pixels", (_, source) => {
    // Prompt 31's fault 6: the person low in the frame, a big empty area above.
    const framed = frameHead(head(0.46, 0.61, 0.14), source, TALL, sizeOf("medium", TALL));
    covers(framed, source, TALL);
    expect(framed.enlarged).toBeLessThanOrEqual(TASTE.enlarge + 1e-6);
    if (source === UHD) {
      expect(faceFaults(framed.head, TALL)).toEqual([]);
      expect(framed.head.h).toBeCloseTo(0.3, 1);
    }
  });
  it("puts a well filmed face in the upper third, the size that was asked", () => {
    for (const size of ["wide", "medium", "close"] as const) {
      const framed = frameHead(head(0.5, 0.4, 0.2), UHD, TALL, sizeOf(size, TALL));
      covers(framed, UHD, TALL);
      expect(faceFaults(framed.head, TALL)).toEqual([]);
      expect(framed.head.h).toBeCloseTo(sizeOf(size, TALL), 1);
      expect(framed.head.y).toBeGreaterThanOrEqual(TASTE.face.headroom - 1e-6);
    }
  });
  it("brings a face near the edge towards the middle, and stays inside the footage", () => {
    const framed = frameHead(head(0.8, 0.4, 0.2, 0.2), UHD, TALL, sizeOf("medium", TALL));
    covers(framed, UHD, TALL);
    expect(faceFaults(framed.head, TALL)).toEqual([]);
    const corner = frameHead(head(0.95, 0.05, 0.2, 0.2), UHD, TALL, sizeOf("medium", TALL));
    covers(corner, UHD, TALL);
  });
  it("cuts a tall picture out of wide footage round the face", () => {
    const framed = frameHead(head(0.7, 0.4, 0.4, 0.2), { width: 3840, height: 2160 }, TALL, sizeOf("medium", TALL));
    covers(framed, { width: 3840, height: 2160 }, TALL);
    expect(framed.head.x + framed.head.w / 2).toBeCloseTo(0.5, 1);
    expect(framed.enlarged).toBeLessThanOrEqual(TASTE.enlarge + 1e-6);
  });
  it("works in a wide frame", () => {
    const framed = frameHead(head(0.5, 0.45, 0.3, 0.16), { width: 3840, height: 2160 }, WIDE, sizeOf("medium", WIDE));
    covers(framed, { width: 3840, height: 2160 }, WIDE);
    expect(faceFaults(framed.head, WIDE)).toEqual([]);
  });
  it("never blows small footage up", () => {
    const framed = frameHead(head(0.5, 0.4, 0.06), { width: 720, height: 1280 }, TALL, sizeOf("close", TALL));
    expect(framed.enlarged).toBeCloseTo(1.5, 2);
  });
  it("fills the frame round a subject when there is no face", () => {
    const transform = frameSubject({ width: 3840, height: 2160 }, TALL, { x: 0.2, y: 0.5 });
    expect(transform.crop!.x).toBeLessThan(0.1);
  });
});

describe("the slow push", () => {
  const framed = frameHead(head(0.5, 0.4, 0.2), UHD, TALL, sizeOf("medium", TALL), { push: TASTE.push.by });
  it("goes in evenly, eases, and keeps the face where it is", () => {
    const at = { x: 0.5, y: 0.33 };
    const keys = slowPush(framed.transform, TALL, { seconds: 3, towards: at });
    const value = (property: string, i: number) => keys.filter((key) => key.property === property)[i]?.value as number | undefined;
    expect(keys.every((key) => key.easing === "ease-in-out")).toBe(true);
    expect(value("scale.x", 1)! / value("scale.x", 0)!).toBeCloseTo(1.08, 3);
    const y = (at.y - 0.5) * TALL.height, end = value("position.y", 1)!;
    const before = (y - framed.transform.position.y) / framed.transform.scale.y, after = (y - end) / value("scale.y", 1)!;
    expect(before).toBeCloseTo(after, 1);
  });
  it("is never quicker than it looks calm, and leaves the pixels alone", () => {
    expect(Math.max(...slowPush(framed.transform, TALL, { seconds: 0.2 }).map((key) => key.time))).toBe(TASTE.push.seconds);
    expect(framed.enlarged * (1 + TASTE.push.by)).toBeLessThanOrEqual(TASTE.enlarge + 1e-6);
    expect(pushRoom(framed.transform, UHD, TALL)).toBeGreaterThanOrEqual(TASTE.push.by - 1e-6);
    expect(pushRoom({ ...framed.transform, crop: undefined }, { width: 720, height: 1280 }, TALL)).toBe(0);
  });
});
