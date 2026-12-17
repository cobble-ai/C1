/** How deep the edge zones are: at most 48 px, and never more than a quarter of the area, so they cannot meet. */
export function autoScrollZone(height: number): number {
  return Math.max(0, Math.min(48, height / 4));
}

/** The fastest scroll, in pixels a frame, with the pointer at the very edge. */
export const AUTO_SCROLL_MAX = 8;

/**
 * Pixels to scroll this frame while dragging (negative is up), from where the pointer is in the scroll area.
 * `armed` is kept between frames: a zone counts only once the pointer has been outside it during this drag, so
 * picking up a clip that sits near an edge does not start scrolling by itself.
 */
export function autoScrollStep(pointerY: number, top: number, bottom: number, armed: { top: boolean; bottom: boolean }): number {
  const zone = autoScrollZone(bottom - top);
  if (zone <= 0) return 0;
  const fromTop = pointerY - top;
  const fromBottom = bottom - pointerY;
  if (fromTop >= zone) armed.top = true;
  if (fromBottom >= zone) armed.bottom = true;
  const speed = (depth: number) => Math.ceil(AUTO_SCROLL_MAX * Math.min(1, depth / zone) ** 2);
  if (armed.top && fromTop < zone) return -speed(zone - fromTop);
  if (armed.bottom && fromBottom < zone) return speed(zone - fromBottom);
  return 0;
}
