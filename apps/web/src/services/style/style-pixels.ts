/**
 * What can be read from the pixels of a finished video without reading its words: where the picture changes, and where
 * and how its captions are drawn. A caption is text-like ink: bright or vivid pixels with something dark right beside
 * them, in a band of several separate strokes. This is a best guess from small frames, and every value it gives is
 * called an estimate on screen.
 */
import type { CaptionEdge, CaptionPosition, CaptionWeight, Histogram, TimedWord } from "./style-profile";
import { toHex } from "./style-profile";

export interface RawFrame {
  width: number;
  height: number;
  /** RGBA, row by row. */
  data: ArrayLike<number>;
}

const BINS = 4;
const SIGNATURE_COLUMNS = 48;

/** The colours of a frame in 4 × 4 × 4 bins, adding up to 1. */
export function histogramOf(frame: RawFrame): Histogram {
  const hist = new Array<number>(BINS ** 3).fill(0);
  const count = frame.width * frame.height;
  for (let at = 0; at < count; at += 1) {
    const i = at * 4;
    hist[(frame.data[i] >> 6) * 16 + (frame.data[i + 1] >> 6) * 4 + (frame.data[i + 2] >> 6)] += 1;
  }
  return hist.map((value) => value / Math.max(1, count));
}

export interface CaptionSample {
  /** Top and bottom of the caption band, as fractions of the picture height. */
  top: number;
  bottom: number;
  /** Pixels tall, over all its lines. */
  heightPx: number;
  lines: number;
  frameHeight: number;
  ink: number;
  /** Ink pixels grouped by colour (32 steps a channel): how many, and the sum of each channel. */
  colours: Record<string, { n: number; r: number; g: number; b: number }>;
  /** Ink pixels with something dark just down-right of them, and just up-left. */
  darkAfter: number;
  darkBefore: number;
  /** The share of the band's box that is dark. */
  darkBox: number;
  /** Mean width of a stroke of ink in a row, in pixels. */
  stemPx: number;
  /** Which of 48 columns across the picture have ink. */
  signature: boolean[];
}

export interface FrameReading {
  time: number;
  hist: Histogram;
  caption: CaptionSample | null;
}

const isBright = (r: number, g: number, b: number) => {
  const high = Math.max(r, g, b);
  return Math.min(r, g, b) >= 200 || (high >= 190 && high - Math.min(r, g, b) >= 110);
};
const isDark = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b < 60;

const NEAR: Array<[number, number]> = [];
for (const d of [1, 2]) for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) NEAR.push([x * d, y * d]);

/** Find the caption in one frame, or null when there is none. */
export function captionIn(frame: RawFrame): CaptionSample | null {
  const { width: w, height: h, data } = frame;
  const at = (x: number, y: number) => (y * w + x) * 4;
  const dark = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && isDark(data[at(x, y)], data[at(x, y) + 1], data[at(x, y) + 2]);
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = at(x, y);
      if (!isBright(data[i], data[i + 1], data[i + 2])) continue;
      for (const [dx, dy] of NEAR) {
        if (dark(x + dx, y + dy)) { ink[y * w + x] = 1; break; }
      }
    }
  }
  // Rows that look like text: several separate strokes of ink.
  const textRow = new Array<boolean>(h).fill(false);
  const rowInk = new Array<number>(h).fill(0);
  for (let y = 0; y < h; y += 1) {
    let runs = 0;
    let count = 0;
    let previous = 0;
    for (let x = 0; x < w; x += 1) {
      const value = ink[y * w + x];
      if (value) { count += 1; if (!previous) runs += 1; }
      previous = value;
    }
    rowInk[y] = count;
    textRow[y] = runs >= 4 && count >= 6;
  }
  // Bands of text rows, bridging a gap of up to three rows.
  const bands: Array<{ top: number; bottom: number; ink: number }> = [];
  for (let y = 0; y < h; y += 1) {
    if (!textRow[y]) continue;
    const last = bands[bands.length - 1];
    if (last && y - last.bottom <= 4) { last.bottom = y; last.ink += rowInk[y]; } else bands.push({ top: y, bottom: y, ink: rowInk[y] });
  }
  if (!bands.length) return null;
  bands.sort((a, b) => b.ink - a.ink);
  let band = { ...bands[0] };
  let lines = 1;
  // A second line close by belongs to the same caption.
  const second = bands.slice(1).find((other) => (other.top > band.bottom ? other.top - band.bottom : band.top - other.bottom) <= (band.bottom - band.top + 1) * 1.2);
  if (second) {
    band = { top: Math.min(band.top, second.top), bottom: Math.max(band.bottom, second.bottom), ink: band.ink + second.ink };
    lines = 2;
  }
  const heightPx = band.bottom - band.top + 1;
  if (heightPx < h * 0.015 || heightPx > h * 0.3) return null;
  let minX = w;
  let maxX = 0;
  const colours: CaptionSample["colours"] = {};
  const signature = new Array<boolean>(SIGNATURE_COLUMNS).fill(false);
  let inkCount = 0;
  let darkAfter = 0;
  let darkBefore = 0;
  for (let y = band.top; y <= band.bottom; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (ink[y * w + x] === 1) {
        inkCount += 1;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        signature[Math.min(SIGNATURE_COLUMNS - 1, Math.floor((x / w) * SIGNATURE_COLUMNS))] = true;
        const i = at(x, y);
        const key = `${data[i] >> 5},${data[i + 1] >> 5},${data[i + 2] >> 5}`;
        const entry = colours[key] ?? (colours[key] = { n: 0, r: 0, g: 0, b: 0 });
        entry.n += 1;
        entry.r += data[i];
        entry.g += data[i + 1];
        entry.b += data[i + 2];
        if (dark(x + 1, y + 1) || dark(x + 2, y + 2)) darkAfter += 1;
        if (dark(x - 1, y - 1) || dark(x - 2, y - 2)) darkBefore += 1;
      }
    }
  }
  // The thickness of a stroke: how wide the bright runs are across the band. The ink alone is only the edge of a stroke
  // that has a shadow beside it, so the bright pixels are measured, and runs wider than a letter are not strokes.
  let strokes = 0;
  let strokeRuns = 0;
  const lineHeight = heightPx / lines;
  for (let y = band.top; y <= band.bottom; y += 1) {
    let run = 0;
    for (let x = 0; x <= w; x += 1) {
      const i = at(x, y);
      if (x < w && isBright(data[i], data[i + 1], data[i + 2])) run += 1;
      else if (run) { if (run <= lineHeight) { strokes += run; strokeRuns += 1; } run = 0; }
    }
  }
  if (maxX - minX + 1 < w * 0.06) return null;
  let darkInBox = 0;
  let boxPixels = 0;
  for (let y = Math.max(0, band.top - 2); y <= Math.min(h - 1, band.bottom + 2); y += 1) {
    for (let x = Math.max(0, minX - 3); x <= Math.min(w - 1, maxX + 3); x += 1) {
      boxPixels += 1;
      if (dark(x, y)) darkInBox += 1;
    }
  }
  return {
    top: band.top / h,
    bottom: (band.bottom + 1) / h,
    heightPx,
    lines,
    frameHeight: h,
    ink: inkCount,
    colours,
    darkAfter,
    darkBefore,
    darkBox: boxPixels ? darkInBox / boxPixels : 0,
    stemPx: strokeRuns ? strokes / strokeRuns : 0,
    signature,
  };
}

export function readFrame(frame: RawFrame, time: number): FrameReading {
  return { time, hist: histogramOf(frame), caption: captionIn(frame) };
}

export interface CaptionReading {
  /** Frames in which a caption was seen, out of frames read. */
  seen: number;
  frames: number;
  position: CaptionPosition | null;
  /** Percent of the picture height. */
  sizePercent: number | null;
  color: string | null;
  edge: CaptionEdge | null;
  weight: CaptionWeight | null;
  /** Words at a time; null when too few captions were seen or no words were given. */
  wordsPerCaption: number | null;
  /** How many different captions were seen. */
  captions: number;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

/** A caption on screen at least this often, in the frames read, is a caption look worth reading. */
export const CAPTION_SEEN_SHARE = 0.15;

/**
 * The caption look from the frames read, and how many words go in each caption: the words spoken while the captions
 * were on screen, over how many different captions there were.
 */
export function readCaptions(readings: readonly FrameReading[], words: readonly TimedWord[], interval: number): CaptionReading {
  const frames = readings.length;
  const seen = readings.filter((reading) => reading.caption);
  const none: CaptionReading = { seen: seen.length, frames, position: null, sizePercent: null, color: null, edge: null, weight: null, wordsPerCaption: null, captions: 0 };
  if (!frames || seen.length / frames < CAPTION_SEEN_SHARE) return none;
  const samples = seen.map((reading) => reading.caption!);
  const centre = median(samples.map((sample) => (sample.top + sample.bottom) / 2));
  const position: CaptionPosition = centre < 0.34 ? "top" : centre < 0.62 ? "center" : "bottom";
  const lineHeight = median(samples.map((sample) => (sample.heightPx / sample.lines / sample.frameHeight) * 100));
  // The ink of a line, from the top of its tall letters to the bottom of its low ones, is about 85% of the font size.
  const sizePercent = Math.round((lineHeight / 0.85) * 10) / 10;
  const total: CaptionSample["colours"] = {};
  for (const sample of samples) {
    for (const [key, entry] of Object.entries(sample.colours)) {
      const sum = total[key] ?? (total[key] = { n: 0, r: 0, g: 0, b: 0 });
      sum.n += entry.n; sum.r += entry.r; sum.g += entry.g; sum.b += entry.b;
    }
  }
  const top = Object.values(total).sort((a, b) => b.n - a.n)[0];
  const color = top ? toHex(`rgb(${Math.round(top.r / top.n)}, ${Math.round(top.g / top.n)}, ${Math.round(top.b / top.n)})`) : null;
  const after = samples.reduce((sum, sample) => sum + sample.darkAfter, 0);
  const before = samples.reduce((sum, sample) => sum + sample.darkBefore, 0);
  const box = median(samples.map((sample) => sample.darkBox));
  const edge: CaptionEdge = box >= 0.55 ? "box" : after > 0 && before >= after * 0.6 ? "outline" : "shadow";
  const stem = median(samples.map((sample) => sample.stemPx / Math.max(1, sample.heightPx / sample.lines)));
  const weight: CaptionWeight = stem >= 0.125 ? "bold" : "regular";

  // How many captions: a new one starts when the band was empty, or its columns of ink changed.
  const starts: number[] = [];
  let previous: CaptionSample | null = null;
  readings.forEach((reading, index) => {
    const now = reading.caption;
    if (now && (!previous || signatureDistance(previous.signature, now.signature) > 0.3)) starts.push(index);
    previous = now;
  });
  let wordsPerCaption: number | null = null;
  if (starts.length >= 3 && words.length) {
    let counted = 0;
    starts.forEach((start, at) => {
      const from = readings[start].time - interval / 2;
      const to = (at + 1 < starts.length ? readings[starts[at + 1]].time : lastSeenAfter(readings, start) + interval) - interval / 2;
      counted += words.filter((word) => (word.start + word.end) / 2 >= from && (word.start + word.end) / 2 < to).length;
    });
    wordsPerCaption = Math.max(1, Math.round((counted / starts.length) * 10) / 10);
  }
  return { seen: seen.length, frames, position, sizePercent, color, edge, weight, wordsPerCaption, captions: starts.length };
}

function lastSeenAfter(readings: readonly FrameReading[], start: number): number {
  let last = start;
  while (last + 1 < readings.length && readings[last + 1].caption) last += 1;
  return readings[last].time;
}

function signatureDistance(a: boolean[], b: boolean[]): number {
  let both = 0;
  let either = 0;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] || b[index]) either += 1;
    if (a[index] && b[index]) both += 1;
  }
  return either ? 1 - both / either : 0;
}
