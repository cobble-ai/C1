/** Prompt 29's shoot: the sample's drawn speaker (eval/sample-scenes.js, nobody real), moved about in the frame by ffmpeg. */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SPEAKER = fileURLToPath(new URL("../public/sample/talking-head.mp4", import.meta.url));
const W = 720;
const H = 1280;
/** The drawn head in the sample's own frame, hair and chin, with its sway: see `speaker` in eval/sample-scenes.js. */
const HEAD = { left: 360 - 180 - 6, right: 360 + 180 + 6, top: 600 - 190 - 10, bottom: 600 + 196 + 3 };

/** Where the top of the head is, as a share of the frame's height, at a second of the clip. */
export type Path = { from: number; to: number; start: number; end: number };
const topAt = (path: Path, t: number) => path.from + (path.to - path.from) * Math.min(1, Math.max(0, (t - path.start) / (path.end - path.start)));

/** The head, known from the drawing and not from the detector: 0 to 1 of the frame. */
export function headAt(path: Path, t: number): { x: number; y: number; w: number; h: number } {
  return { x: HEAD.left / W, y: topAt(path, t), w: (HEAD.right - HEAD.left) / W, h: (HEAD.bottom - HEAD.top) / H };
}

export function movingSpeaker(name: string, seconds: number, path: Path, audio?: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "cobble-p29-")), `${name}.mp4`);
  const above = 700, below = 400;
  // The window starts higher or lower on the drawing, so the head is where the path says.
  const y = `${above + HEAD.top}-${H}*(${path.from}+(${path.to - path.from})*clip((t-${path.start})/${path.end - path.start}\\,0\\,1))`;
  execFileSync("ffmpeg", ["-y", "-v", "error", "-stream_loop", "-1", "-i", SPEAKER, ...(audio ? ["-i", audio, "-map", "0:v", "-map", "1:a", "-shortest"] : ["-an"]), "-t", String(seconds),
    "-vf", `pad=${W}:${H + above + below}:0:${above}:color=0xD3C3AB,crop=${W}:${H}:0:'${y}'`, "-r", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", ...(audio ? ["-c:a", "aac"] : []), file]);
  return file;
}
