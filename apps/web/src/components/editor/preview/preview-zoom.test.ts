import { describe, expect, it } from "vitest";
import { MAX_PREVIEW_ZOOM, MIN_PREVIEW_ZOOM, nextPreviewZoom, previewZoomLabel } from "./preview-zoom";

describe("preview wheel zoom", () => {
  it("zooms in on a wheel up and out on a wheel down", () => {
    expect(nextPreviewZoom(1.5, -100, false)).toBeGreaterThan(1.5);
    expect(nextPreviewZoom(1.5, 100, false)).toBeLessThan(1.5);
  });

  it("scales a pinch by more per unit than a wheel", () => {
    expect(nextPreviewZoom(2, -10, true)).toBeGreaterThan(nextPreviewZoom(2, -10, false));
  });

  it("stops on Fit when a step crosses or nearly reaches it", () => {
    expect(nextPreviewZoom(1.1, 100, false)).toBe(1);
    expect(nextPreviewZoom(0.9, -100, false)).toBe(1);
    expect(nextPreviewZoom(1.02, 1, false)).toBe(1);
  });

  it("stays inside its limits however far the wheel turns", () => {
    let zoom = 1.2;
    for (let i = 0; i < 100; i += 1) zoom = nextPreviewZoom(zoom, -500, false);
    expect(zoom).toBe(MAX_PREVIEW_ZOOM);
    zoom = 0.8;
    for (let i = 0; i < 100; i += 1) zoom = nextPreviewZoom(zoom, 500, false);
    expect(zoom).toBe(MIN_PREVIEW_ZOOM);
  });

  it("labels Fit and percentages", () => {
    expect(previewZoomLabel(1)).toBe("Fit");
    expect(previewZoomLabel(1.5)).toBe("150%");
    expect(previewZoomLabel(0.333)).toBe("33%");
  });
});
