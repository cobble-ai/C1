import { describe, expect, it } from "vitest";
import { AUTO_SCROLL_MAX, autoScrollStep, autoScrollZone } from "./auto-scroll";

const fresh = () => ({ top: false, bottom: false });

describe("auto-scroll while dragging a clip", () => {
  it("keeps the two edge zones apart, even in a short timeline", () => {
    for (const height of [60, 120, 159, 200, 400, 900]) expect(autoScrollZone(height) * 2).toBeLessThan(height);
    expect(autoScrollZone(900)).toBe(48);
  });

  it("does not scroll from a zone the drag started in, until the pointer has left it", () => {
    const armed = fresh();
    // A clip grabbed near the bottom of a 160 px area.
    expect(autoScrollStep(150, 0, 160, armed)).toBe(0);
    // Out of the zone, then back in: now it scrolls down.
    expect(autoScrollStep(80, 0, 160, armed)).toBe(0);
    expect(autoScrollStep(150, 0, 160, armed)).toBeGreaterThan(0);
  });

  it("scrolls slowly at the zone's inner edge and fastest at the very edge", () => {
    const armed = fresh();
    autoScrollStep(450, 0, 900, armed);
    const shallow = autoScrollStep(46, 0, 900, armed);
    const deep = autoScrollStep(1, 0, 900, armed);
    expect(shallow).toBe(-1);
    expect(deep).toBeLessThanOrEqual(-AUTO_SCROLL_MAX + 1);
    expect(autoScrollStep(450, 0, 900, armed)).toBe(0);
  });
});
