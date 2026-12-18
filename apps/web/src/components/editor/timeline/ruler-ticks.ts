/**
 * The ruler's tick marks. They get finer as the timeline zooms in: a labelled
 * major tick every 90 px or more, and minor ticks between them no closer than
 * 8 px, at steps that divide the major step evenly (frames, then seconds, then
 * minutes).
 */
export const MAJOR_MIN_PX = 90;
export const MINOR_MIN_PX = 8;

export function rulerSteps(frameRate = 30): number[] {
  const fps = frameRate > 0 ? Math.round(frameRate) : 30;
  const frames = [1, 2, 5, 10].filter((n) => n < fps).map((n) => n / fps);
  return [...frames, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
}

const divides = (big: number, small: number) => {
  const ratio = big / small;
  return Math.abs(ratio - Math.round(ratio)) < 1e-6;
};

export function rulerScale(pixelsPerSecond: number, frameRate = 30): { major: number; minor: number } {
  const pps = pixelsPerSecond > 0 ? pixelsPerSecond : 100;
  const steps = rulerSteps(frameRate);
  const major = steps.find((step) => step * pps >= MAJOR_MIN_PX) ?? steps[steps.length - 1];
  const minor = steps.find((step) => step < major && step * pps >= MINOR_MIN_PX && divides(major, step)) ?? major;
  return { major, minor };
}

export interface RulerTick {
  time: number;
  major: boolean;
}

/** Ticks from `from` to `to` seconds (the visible part, with a little either side). */
export function rulerTicks(pixelsPerSecond: number, from: number, to: number, frameRate = 30): { major: number; minor: number; ticks: RulerTick[] } {
  const { major, minor } = rulerScale(pixelsPerSecond, frameRate);
  const ticks: RulerTick[] = [];
  const first = Math.max(0, Math.floor(from / minor));
  const last = Math.ceil(Math.max(from, to) / minor);
  for (let index = first; index <= last && ticks.length < 4000; index += 1) {
    const time = index * minor;
    ticks.push({ time, major: divides(time, major) || time === 0 });
  }
  return { major, minor, ticks };
}

/** "0:05", "1:30"; with frames ("0:05:12") once the major step is under a second. */
export function rulerLabel(time: number, major: number, frameRate = 30): string {
  const fps = frameRate > 0 ? Math.round(frameRate) : 30;
  const whole = Math.floor(time + 1e-6);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = String(whole % 60).padStart(2, "0");
  const base = hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
  if (major >= 1) return base;
  const frame = Math.round((time - whole) * fps);
  return `${base}:${String(frame).padStart(2, "0")}`;
}
