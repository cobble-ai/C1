/**
 * The canvas of the last video exported, kept in this browser, so the next new video starts in the same frame (a
 * founder who made a vertical reel, or asked for 4:3, never has to say it again). Before any export, a new video is a
 * vertical reel: Cobble makes Instagram videos.
 */
export interface Canvas {
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
}

const KEY = "cobble-last-canvas";
export const REEL_CANVAS: Canvas = { width: 1080, height: 1920, frameRate: 30 };

const valid = (value: unknown): value is Canvas => {
  const canvas = value as Partial<Canvas> | null;
  return !!canvas && [canvas.width, canvas.height, canvas.frameRate].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 8192);
};

/** The canvas a new video starts with: the last exported video's, else a 1080×1920 reel. */
export function nextCanvas(): Canvas {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;
    return valid(value) ? { width: value.width, height: value.height, frameRate: value.frameRate } : REEL_CANVAS;
  } catch {
    return REEL_CANVAS;
  }
}

/** An export finished in this canvas. */
export function rememberCanvas(canvas: Canvas): void {
  if (!valid(canvas)) return;
  try { localStorage.setItem(KEY, JSON.stringify({ width: canvas.width, height: canvas.height, frameRate: canvas.frameRate })); } catch { /* a nicety */ }
}
