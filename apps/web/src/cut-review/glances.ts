/** Two small pictures of the footage compared: whether a cut lies between them, whether the camera moved, and how much it shakes. */
import { GLANCE, type Glance } from "../services/faces/face-protocol";

const mean = (values: ArrayLike<number>) => { let sum = 0; for (let i = 0; i < values.length; i += 1) sum += values[i]; return sum / Math.max(1, values.length); };

/** How different two pictures are, 0 to 1, with the light of the whole picture taken out: a cloud is not a cut. */
export function apart(a: Glance, b: Glance): number {
  const [ma, mb] = [mean(a.grid), mean(b.grid)];
  let sum = 0;
  for (let i = 0; i < a.grid.length; i += 1) sum += Math.abs(a.grid[i] - ma - (b.grid[i] - mb));
  return sum / a.grid.length / 255 + Math.abs(ma - mb) / 255 / 2;
}

/** A hard cut between two pictures a fifth of a second apart. */
export const differs = (a: Glance, b: Glance): boolean => {
  let changed = 0;
  for (let i = 0; i < a.grid.length; i += 1) if (Math.abs(a.grid[i] - b.grid[i]) > 22) changed += 1;
  return apart(a, b) > 0.085 && changed / (GLANCE * GLANCE) > 0.42;
};

/** The share of the picture that is not what it was, the light taken out: somebody sat down in an empty chair, and the camera never moved. */
export function changed(a: Glance, b: Glance): number {
  const off = Array.from(a.grid, (value, i) => b.grid[i] - value);
  const usual = [...off].sort((p, q) => p - q)[Math.floor(off.length / 2)];
  return off.filter((value) => Math.abs(value - usual) > 26).length / Math.max(1, off.length);
}
/** This much of it, and something else is going on. */
export const NEW_THING = 0.08;
/** And this much, and it is the camera that went somewhere, not somebody in front of it. */
export const CAMERA_WENT = 0.35;

/** The picture at the end of a shot is not the one it began with: the camera went somewhere. */
export const moved = (a: Glance, b: Glance): boolean => apart(a, b) > 0.09;

/** How far one brightness line has to slide to fit the other, as a share of its length. */
function slide(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length), most = Math.floor(n * 0.08);
  const [ma, mb] = [mean(a), mean(b)];
  let best = Infinity, at = 0;
  for (let by = -most; by <= most; by += 1) {
    let sum = 0, count = 0;
    for (let i = Math.max(0, -by); i < Math.min(n, n - by); i += 1) { sum += Math.abs(a[i] - ma - (b[i + by] - mb)); count += 1; }
    const off = sum / Math.max(1, count);
    if (off < best - 1e-6 || (Math.abs(off - best) < 1e-6 && Math.abs(by) < Math.abs(at))) { best = off; at = by; }
  }
  return at / n;
}

/** How far the camera moved between two pictures, as shares of the width and height. */
export const shiftBetween = (a: Glance, b: Glance): { x: number; y: number } => ({ x: slide(a.columns, b.columns), y: slide(a.rows, b.rows) });

/** How still a camera is held, 0 (a tripod) and up: the average move between pictures a fifth of a second apart, as a share of the frame. */
export function shake(pairs: ReadonlyArray<readonly [Glance, Glance]>): number {
  if (!pairs.length) return 0;
  return Math.round(mean(pairs.map(([a, b]) => { const { x, y } = shiftBetween(a, b); return Math.hypot(x, y); })) * 10000) / 10000;
}
/** More than this is a shaky shot. */
export const SHAKY = 0.018;
