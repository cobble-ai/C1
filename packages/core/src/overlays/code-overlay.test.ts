import { describe, expect, it } from "vitest";
import { overlayExampleNames, overlayExamples } from "./examples";
import { footageLookAt } from "./footage-effects";
import { overlayTime, renderOverlay, type CodeOverlay } from "./code-overlay";

const card: CodeOverlay = { id: "o1", start: 2, duration: 3, code: overlayExamples["title-card"], x: 0, y: 0, width: 640, height: 360 };

describe("code overlays", () => {
  it("renders each example on the clock, with a transparent canvas", () => {
    for (const name of overlayExampleNames) {
      const early = renderOverlay(overlayExamples[name], 0);
      const later = renderOverlay(overlayExamples[name], 1);
      expect(early, name).toHaveProperty("svg");
      expect("svg" in early && early.svg.startsWith("<svg")).toBe(true);
      expect("svg" in early && early.svg.includes("background")).toBe(false);
      expect(later).toEqual(renderOverlay(overlayExamples[name], 1));
    }
    expect(renderOverlay(overlayExamples["counting-number"], 1.5)).toMatchObject({ svg: expect.stringContaining(">23<") });
    expect(renderOverlay(overlayExamples["title-card"], 0)).toMatchObject({ svg: expect.not.stringContaining("The bright screen") });
    expect(renderOverlay(overlayExamples["title-card"], 0.4)).toMatchObject({ svg: expect.stringContaining("The bright screen") });
    expect(renderOverlay(overlayExamples["counting-number"], 1.5, "function")).toMatchObject({ svg: expect.stringContaining(">23<") });
  });

  it("matches preview and export because both use the timeline clock", () => {
    const preview = renderOverlay(card.code, overlayTime(card, 2.4)!);
    const exported = renderOverlay(card.code, overlayTime(card, 2.4)!);
    expect(preview).toEqual(exported);
    expect(overlayTime(card, 1)).toBeNull();
  });

  it("blocks network, storage, the wall clock, and a long loop", () => {
    expect(renderOverlay("function () { fetch('https://example.com'); }", 0).error).toMatch(/network/);
    expect(renderOverlay("function () { localStorage.setItem('a', 'b'); }", 0).error).toMatch(/storage/);
    expect(renderOverlay("function () { Date.now(); }", 0).error).toMatch(/wall clock/);
    expect(renderOverlay("function () { Math.random(); }", 0).error).toMatch(/randomness/);
    expect(renderOverlay("function () { while (true) {} }", 0).error).toMatch(/too long/);
  });

  it("keeps a broken overlay from throwing, and reloads the same frame", () => {
    expect(renderOverlay("function () { throw new Error('nope'); }", 0)).toEqual({ error: "nope" });
    const saved = JSON.parse(JSON.stringify(card)) as CodeOverlay;
    expect(renderOverlay(saved.code, 0.4)).toEqual(renderOverlay(card.code, 0.4));
  });

  it("applies punch-in, shake, and a speed ramp from strength and range only", () => {
    const look = footageLookAt([
      { name: "punch-in", start: 0, end: 2, strength: 1 },
      { name: "speed-ramp", start: 0, end: 2, strength: 1 },
    ], 2);
    expect(look.scale).toBe(2);
    expect(look.speed).toBe(2);
    const shake = footageLookAt([{ name: "shake", start: 0, end: 1, strength: 1 }], 0.125);
    expect(shake).toEqual(footageLookAt([{ name: "shake", start: 0, end: 1, strength: 1 }], 0.125));
    expect(Math.abs(shake.x)).toBeGreaterThan(0);
  });
});
