/**
 * Zooming the program view with the wheel or a pinch. Zoom is relative to the
 * fitted frame: 1 is Fit. A step close to Fit lands on it, so the label
 * returns to "Fit" without hunting for the exact value.
 */
export const MIN_PREVIEW_ZOOM = 0.25;
export const MAX_PREVIEW_ZOOM = 8;
const SNAP = 0.04;

/** The zoom after one wheel event. A pinch (ctrl held) sends small deltas, so it scales by more per unit. */
export function nextPreviewZoom(zoom: number, deltaY: number, pinch: boolean): number {
  const step = Math.max(-200, Math.min(200, deltaY));
  const next = zoom * Math.exp(-step * (pinch ? 0.01 : 0.002));
  const clamped = Math.min(MAX_PREVIEW_ZOOM, Math.max(MIN_PREVIEW_ZOOM, next));
  // Crossing or nearly reaching Fit stops on it.
  if ((zoom - 1) * (clamped - 1) < 0 || Math.abs(clamped - 1) < SNAP) return 1;
  return clamped;
}

/** "Fit", or the zoom as a whole percentage of the fitted frame. */
export function previewZoomLabel(zoom: number): string {
  return Math.abs(zoom - 1) < 1e-6 ? "Fit" : `${Math.round(zoom * 100)}%`;
}
