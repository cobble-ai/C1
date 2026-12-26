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
export function changed(a: Glance, b: Glance, by = 26): number {
  const off = Array.from(a.grid, (value, i) => b.grid[i] - value);
  const usual = [...off].sort((p, q) => p - q)[Math.floor(off.length / 2)];
  return off.filter((value) => Math.abs(value - usual) > by).length / Math.max(1, off.length);
}
/** This much of it, and something else is going on. */
export const NEW_THING = 0.08;
/** And this much, and it is the camera that went somewhere, not somebody in front of it. */
export const CAMERA_WENT = 0.35;

/** How bright the brightest fifth of a picture is, 0 to 1: what a lamp shines on in a dark room. */
export const litOf = (glance: Pick<Glance, "grid">): number => { const all = [...glance.grid].sort((a, b) => b - a); return Math.round((mean(all.slice(0, Math.max(1, Math.round(all.length / 5)))) / 255) * 1000) / 1000; };

/** Where that brightest part is, shares of the picture, a few stray lights left out. */
export function litBoxOf(glance: Pick<Glance, "grid">): { x: number; y: number; w: number; h: number } {
  const from = litOf(glance) * 255 * 0.55;
  const cells = Array.from(glance.grid).flatMap((value, i) => (value >= from ? [i] : []));
  const span = (values: number[]) => { const all = values.sort((a, b) => a - b), off = Math.floor(all.length * 0.06); return [all[off] / GLANCE, (all[all.length - 1 - off] + 1) / GLANCE]; };
  const [[left, right], [top, bottom]] = [span(cells.map((i) => i % GLANCE)), span(cells.map((i) => Math.floor(i / GLANCE)))];
  const r3 = (value: number) => Math.round(value * 1000) / 1000;
  return { x: r3(left), y: r3(top), w: r3(right - left), h: r3(bottom - top) };
}

/** More of the picture than this changes in a quarter of a second: somebody jumps up, or shifts about. Typing and writing change less. */
export const RESTLESS = 0.02;
/** And this much of it apart from the picture that was described, in small steps of light, and it shows something else. */
export const UNLIKE = 0.035;
export const SMALL_STEP = 14;
/**
 * Where in a stretch to start so that the picture is calm for as long as it is up. `steps`: how much changed from each
 * second to the next look; `unlike`: how far the picture is there from the one that was described, so hands that left the
 * keyboard are not taken for typing. The place asked for wins unless another is really calmer, and a near one beats a far one.
 */
export function calmStart(steps: ReadonlyArray<{ readonly at: number; readonly changed: number; readonly unlike?: number }>, at: number, seconds: number, from: number, to: number): number {
  const restless = (start: number) => steps.reduce((sum, step) => sum + (step.at >= start - 0.05 && step.at < start + seconds - 0.05 ? Math.max(0, step.changed - RESTLESS) + Math.max(0, (step.unlike ?? 0) - UNLIKE) : 0), 0);
  const now = restless(at);
  if (now < 0.01) return at;
  const cost = (start: number) => restless(start) + Math.abs(start - at) * 0.001;
  const best = steps.map((step) => step.at).filter((start) => start >= from && start + seconds <= to + 0.01).sort((a, b) => cost(a) - cost(b))[0];
  return best !== undefined && restless(best) < now * 0.5 ? best : at;
}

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
