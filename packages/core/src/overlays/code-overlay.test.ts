import { describe, expect, it } from "vitest";
import { overlayExampleNames, overlayExamples, overlayTemplates } from "./examples";
import { footageLookAt } from "./footage-effects";
import { overlayTime, renderOverlay, type CodeOverlay } from "./code-overlay";

const card: CodeOverlay = { id: "o1", start: 2, duration: 3, code: overlayExamples["title-card"], params: { text: "Card" } };

describe("code overlays", () => {
  it("renders each example on the clock, with a transparent canvas", () => {
    for (const name of overlayExampleNames) {
      const params = overlayTemplates[name].params;
      const early = renderOverlay(overlayExamples[name], 0, "auto", params);
      const later = renderOverlay(overlayExamples[name], 1, "auto", params);
      expect(early, name).toHaveProperty("svg");
      expect("svg" in early && early.svg.startsWith("<svg")).toBe(true);
      expect("svg" in early && early.svg.includes("background")).toBe(false);
      expect(later).toEqual(renderOverlay(overlayExamples[name], 1, "auto", params));
      // White with a soft shadow, no accent colour.
      expect("svg" in later && later.svg.includes('fill="#FFFFFF"'), name).toBe(true);
      expect("svg" in later && later.svg.includes("feDropShadow"), name).toBe(true);
    }
    // The counting number takes its target, label and duration; nothing is hard-coded.
    const count = { to: 4, label: "minutes", duration: 1 };
    expect(renderOverlay(overlayExamples["counting-number"], 1.5, "auto", count)).toMatchObject({ svg: expect.stringContaining(">4<") });
    expect(renderOverlay(overlayExamples["counting-number"], 1.5, "auto", count)).toMatchObject({ svg: expect.stringContaining(">minutes<") });
    expect(renderOverlay(overlayExamples["counting-number"], 0, "auto", count)).toMatchObject({ svg: expect.stringContaining(">0<") });
    expect(renderOverlay(overlayExamples["counting-number"], 1.5, "function", { to: 250000, label: "views", duration: 1 })).toMatchObject({ svg: expect.stringContaining(">250,000<") });
    expect(overlayExamples["counting-number"]).not.toMatch(/23|users/);
    expect(renderOverlay(overlayExamples["title-card"], 0.4, "auto", { text: "The bright screen" })).toMatchObject({ svg: expect.stringContaining("The bright screen") });
  });

  it("matches preview and export because both use the timeline clock", () => {
    const preview = renderOverlay(card.code, overlayTime(card, 2.4)!);
    const exported = renderOverlay(card.code, overlayTime(card, 2.4)!);
    expect(preview).toEqual(exported);
    expect(overlayTime(card, 1)).toBeNull();
  });

  // The Node helper only; the browser sandbox has its own attack tests in real Chrome.
  it("the Node test helper blocks network, storage, the wall clock, and a long loop", () => {
    const error = (frame: ReturnType<typeof renderOverlay>) => ("error" in frame ? frame.error : "");
    expect(error(renderOverlay("function () { fetch('https://example.com'); }", 0))).toMatch(/network/);
    expect(error(renderOverlay("function () { localStorage.setItem('a', 'b'); }", 0))).toMatch(/storage/);
    expect(error(renderOverlay("function () { Date.now(); }", 0))).toMatch(/wall clock/);
    expect(error(renderOverlay("function () { Math.random(); }", 0))).toMatch(/randomness/);
    expect(error(renderOverlay("function () { while (true) {} }", 0))).toMatch(/too long/);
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
