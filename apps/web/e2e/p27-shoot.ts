/** Prompt 27's shoot: the plan shoot's words, with a drawn speaker, a drawn app and a desk, so a graphic is judged on something like a picture. */
import { execFileSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeShoot, type Shoot } from "./plan-shoot";

type Rgb = [number, number, number];
type Pixel = (x: number, y: number) => Rgb;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as Rgb;
const oval = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
const box = (x: number, y: number, l: number, t: number, w: number, h: number) => x >= l && x < l + w && y >= t && y < t + h;

function picture(file: string, w: number, h: number, pixel: Pixel): void {
  const bytes = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) bytes.set(pixel(x / w, y / h), (y * w + x) * 3);
  writeFileSync(file, Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), bytes]));
}

const speaker: Pixel = (x, y) => {
  if (oval(x, y, 0.5, 0.3, 0.17, 0.115)) {
    if (oval(x, y, 0.43, 0.29, 0.016, 0.009) || oval(x, y, 0.57, 0.29, 0.016, 0.009) || (oval(x, y, 0.5, 0.35, 0.05, 0.012) && y > 0.35)) return [60, 38, 32];
    return [214, 164, 134];
  }
  if (oval(x, y, 0.5, 0.26, 0.2, 0.115)) return [52, 38, 32];
  if (box(x, y, 0.44, 0.38, 0.12, 0.08)) return [196, 146, 118];
  if (oval(x, y, 0.5, 0.72, 0.42, 0.3)) return [58, 92, 104];
  if (box(x, y, 0.08, 0.1, 0.2, 0.2)) return [216, 206, 178];
  return mix([168, 160, 146], [118, 110, 100], y);
};
/** An editor: the viewer on top, the timeline with its clips below (0.08, 0.62, 0.84, 0.3). */
const app: Pixel = (x, y) => {
  if (box(x, y, 0.08, 0.62, 0.84, 0.3)) {
    const row = Math.floor((y - 0.64) / 0.09);
    const inRow = (y - 0.64) % 0.09 < 0.07 && row >= 0 && row < 3;
    if (inRow && x > 0.1 && x < 0.9 && Math.floor((x - 0.1) * (7 + row * 2)) !== Math.floor((x - 0.092) * (7 + row * 2)) === false) return [[86, 128, 190], [92, 160, 128], [186, 142, 82]][row] as Rgb;
    return [40, 42, 48];
  }
  if (box(x, y, 0.3, 0.1, 0.62, 0.46)) return mix([70, 88, 120], [130, 110, 120], y);
  if (box(x, y, 0.08, 0.1, 0.19, 0.46)) return Math.floor(y * 22) % 2 ? [58, 60, 68] : [48, 50, 56];
  return [26, 27, 31];
};
const desk: Pixel = (x, y) => (oval(x, y, 0.72, 0.6, 0.12, 0.2) ? (oval(x, y, 0.72, 0.6, 0.09, 0.15) ? [84, 54, 36] : [232, 228, 218]) : box(x, y, 0.1, 0.35, 0.42, 0.4) ? [72, 76, 84] : mix([150, 112, 78], [112, 80, 54], y));

export function drawnShoot(): Shoot {
  const shoot = makeShoot();
  const make = (name: string, w: number, h: number, pixel: Pixel, seconds?: number) => {
    const still = join(shoot.dir, `${name}.ppm`);
    const file = join(shoot.dir, `${name}.mp4`);
    const old = join(shoot.dir, `${name}-old.mp4`);
    picture(still, w, h, pixel);
    renameSync(file, old);
    // A slow drift, so a frame is never just the last one again.
    const move = `scale=${w * 1.1}:-2,crop=${w}:${h}:'(iw-ow)/2+(iw-ow)/2*sin(t)':'(ih-oh)/2'`;
    execFileSync("ffmpeg", ["-y", "-v", "error", "-loop", "1", "-framerate", "30", "-i", still, ...(seconds ? ["-t", String(seconds)] : ["-i", old, "-map", "0:v", "-map", "1:a", "-shortest"]), "-vf", move, "-r", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", ...(seconds ? [] : ["-c:a", "copy"]), file]);
  };
  make("talking", 540, 960, speaker);
  make("screen", 1280, 720, app, 20);
  make("broll", 1280, 720, desk, 8);
  return shoot;
}
