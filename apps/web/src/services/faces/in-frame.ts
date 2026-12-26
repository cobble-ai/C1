import { drawnRect, type LayoutSize, type Transform } from "@openreel/core";
import { within, type Box } from "./face-boxes";

/**
 * Where a part of the footage (0 to 1 of it) is drawn in the frame, in the frame's pixels: the clip's crop, fit, scale,
 * place and rotation. Null when the crop or the frame's edge hides it.
 */
export function inFrame(part: Box, transform: Transform, source: LayoutSize, canvas: LayoutSize): Box | null {
  const region = transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const shown = within(part, { x: region.x, y: region.y, w: region.width, h: region.height });
  if (!shown) return null;
  const { rect } = drawnRect(transform, source, canvas);
  const X = (x: number) => rect.x + ((x - region.x) / region.width) * rect.width;
  const Y = (y: number) => rect.y + ((y - region.y) / region.height) * rect.height;
  let box: Box = { x: X(shown.x), y: Y(shown.y), w: X(shown.x + shown.w) - X(shown.x), h: Y(shown.y + shown.h) - Y(shown.y) };
  const angle = ((transform.rotation || 0) * Math.PI) / 180;
  if (angle) {
    // A turned clip: the upright box round the turned one.
    const cx = canvas.width / 2 + transform.position.x, cy = canvas.height / 2 + transform.position.y;
    const corners = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].map(([x, y]) => [
      cx + (x - cx) * Math.cos(angle) - (y - cy) * Math.sin(angle), cy + (x - cx) * Math.sin(angle) + (y - cy) * Math.cos(angle),
    ]);
    const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
    box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return within(box, { x: 0, y: 0, w: canvas.width, h: canvas.height });
}
