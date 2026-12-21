/**
 * Working out a style from one to three finished videos the person made. It all happens in the browser: the video is
 * decoded here, its speech is transcribed here, and nothing is uploaded. Each value comes back with how it was
 * got: measured, estimated, or assumed because it could not be read.
 */
import { initializeMediaEngine, type MediaItem } from "@openreel/core";
import {
  brollShare,
  classifyHook,
  cutsPerMinute,
  DEFAULT_STYLE,
  findCuts,
  firstSentence,
  pauseStats,
  shotsFrom,
  type Basis,
  type Histogram,
  type StyleKey,
  type StyleValues,
  type TimedWord,
} from "./style-profile";
import { readCaptions, readFrame, type CaptionReading, type FrameReading } from "./style-pixels";

/** Frames are read at this width, and this often. */
const FRAME_WIDTH = 480;
const FRAME_EVERY = 0.25;
/** The first part of a video that is read. Longer videos are read for this long only. */
export const MAX_SECONDS = 120;
export const MAX_VIDEOS = 3;

export interface Progress {
  video: number;
  videos: number;
  step: string;
  fraction: number;
}

export interface VideoReading {
  name: string;
  seconds: number;
  analysed: number;
  words: TimedWord[] | null;
  captions: CaptionReading;
  cuts: number;
  broll: number | null;
  notes: string[];
  /** When each cut was seen, in seconds. */
  cutTimes?: number[];
  /** Times of the frames read, and whether each showed text over the picture. */
  textAt?: Array<{ time: number; text: boolean }>;
}

export interface Analysis {
  values: StyleValues;
  basis: Record<StyleKey, Basis>;
  sources: string[];
  /** What was measured, what was estimated, and what could not be read, in plain words. */
  notes: string[];
  readings: VideoReading[];
}

export interface AnalysisOptions {
  /** The words of a video with their times. Default: transcribe it on this device. */
  transcribe?: (file: File, onProgress: (fraction: number) => void) => Promise<TimedWord[]>;
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
}

export async function transcribeHere(file: File, onProgress: (fraction: number) => void): Promise<TimedWord[]> {
  const { transcribeMediaItem } = await import("../source-transcripts/transcribe");
  const { cues } = await transcribeMediaItem({ id: crypto.randomUUID(), name: file.name, type: "video", blob: file, metadata: { duration: 0 } } as unknown as MediaItem, {
    onProgress: (fraction) => onProgress(fraction ?? 0),
  });
  return cues.flatMap((cue) => (cue.words?.length ? cue.words.map((word) => ({ text: word.text, start: word.startTime, end: word.endTime })) : [{ text: cue.text, start: cue.startTime, end: cue.endTime }]));
}

function durationOf(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = () => URL.revokeObjectURL(url);
    video.preload = "metadata";
    video.onloadedmetadata = () => { const seconds = video.duration; done(); resolve(Number.isFinite(seconds) ? seconds : 0); };
    video.onerror = () => { done(); reject(new Error(`${file.name} could not be opened as a video.`)); };
    video.src = url;
  });
}

/** Read small frames across the start of the video. */
async function readFrames(file: File, seconds: number, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<FrameReading[]> {
  const engine = await initializeMediaEngine();
  const id = `style-${crypto.randomUUID()}`;
  const decoder = await engine.createExportDecoder(id, file, FRAME_WIDTH);
  if (!decoder) throw new Error(`${file.name} cannot be decoded for analysis.`);
  try {
    const readings: FrameReading[] = [];
    const count = Math.max(1, Math.floor(seconds / FRAME_EVERY));
    for (let index = 0; index < count; index += 1) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const time = index * FRAME_EVERY;
      const canvas = await decoder.getFrame(time);
      const context = canvas?.getContext("2d", { willReadFrequently: true });
      if (canvas && context) {
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        readings.push(readFrame({ width: pixels.width, height: pixels.height, data: pixels.data }, time));
      }
      if (index % 8 === 0) onProgress(index / count);
    }
    return readings;
  } finally {
    engine.disposeExportDecoder(id);
  }
}

export async function readVideo(file: File, options: AnalysisOptions, report: (step: string, fraction: number) => void): Promise<VideoReading> {
  const notes: string[] = [];
  const seconds = await durationOf(file);
  const analysed = Math.min(seconds, MAX_SECONDS);
  if (seconds > MAX_SECONDS) notes.push(`${file.name}: only the first ${MAX_SECONDS} seconds were read.`);
  // The words (a worker) and the picture (the decoder) don't depend on each other, so they are read at the same time
  // (prompt 20, part 8). The step shown is the words until they are done, then the picture.
  let wordsDone = false;
  const listening = (async (): Promise<TimedWord[] | null> => {
    try {
      const heard = (await (options.transcribe ?? transcribeHere)(file, (fraction) => report("Listening to what you said", fraction))).filter((word) => word.start < analysed);
      if (!heard.length) { notes.push(`${file.name}: no speech was found.`); return null; }
      return heard;
    } catch (error) {
      notes.push(`${file.name}: the speech could not be transcribed (${error instanceof Error ? error.message : "unknown error"}).`);
      return null;
    } finally {
      wordsDone = true;
    }
  })();
  const looking = readFrames(file, analysed, (fraction) => { if (wordsDone) report("Looking at the picture", fraction); }, options.signal);
  const [words, frames] = await Promise.all([listening, looking]);
  const times = frames.map((frame) => frame.time);
  const hists: Histogram[] = frames.map((frame) => frame.hist);
  const cuts = frames.length > 1 ? findCuts(times, hists) : [];
  const broll = frames.length > 1 ? brollShare(shotsFrom(times, hists, cuts, analysed)).share : null;
  return {
    name: file.name,
    seconds,
    analysed,
    words,
    captions: readCaptions(frames, words ?? [], FRAME_EVERY),
    cuts: cuts.length,
    broll,
    notes,
    cutTimes: cuts,
    textAt: frames.map((frame) => ({ time: frame.time, text: !!frame.caption })),
  };
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

/** Put what was read from each video together into one style, and say how each value was got. */
export function styleFromReadings(readings: readonly VideoReading[]): Omit<Analysis, "readings"> {
  const values: StyleValues = { ...DEFAULT_STYLE };
  const basis = Object.fromEntries(Object.keys(DEFAULT_STYLE).map((key) => [key, "assumed" as Basis])) as Record<StyleKey, Basis>;
  const notes: string[] = [];
  const set = <K extends StyleKey>(key: K, value: StyleValues[K], how: Basis) => { values[key] = value; basis[key] = how; };
  notes.push(...readings.flatMap((reading) => reading.notes));

  // The caption look comes from the video in which captions were seen most.
  const captioned = [...readings].filter((reading) => reading.captions.position !== null).sort((a, b) => b.captions.seen / Math.max(1, b.captions.frames) - a.captions.seen / Math.max(1, a.captions.frames))[0];
  if (captioned) {
    const look = captioned.captions;
    set("captionPosition", look.position!, "measured");
    if (look.color) set("captionColor", look.color, "measured");
    if (look.edge) set("captionEdge", look.edge, "estimated");
    if (look.weight) set("captionWeight", look.weight, "estimated");
    if (look.sizePercent !== null) set("captionSize", Math.min(20, Math.max(1, round(look.sizePercent, 1))), "estimated");
    const counts = readings.map((reading) => reading.captions.wordsPerCaption).filter((count): count is number => count !== null);
    if (counts.length) set("wordsPerCaption", Math.min(12, Math.max(1, Math.round(mean(counts)))), "estimated");
    else notes.push("Words in a caption: captions were found but there was no speech to count against, so 3 is assumed.");
  } else {
    notes.push("No burned-in captions were found, so the caption look and the words in a caption are assumed (bold white text with a soft shadow at the bottom, 3 words). Set them by hand.");
  }

  const spoken = readings.filter((reading) => reading.words);
  if (spoken.length) {
    const pauses = spoken.flatMap((reading) => pauseStats(reading.words!).pauses);
    const stats = { average: pauses.length ? mean(pauses) : null };
    if (stats.average !== null) set("pauseSeconds", Math.min(3, Math.max(0.15, round(stats.average))), "measured");
    else {
      set("pauseSeconds", 0.2, "measured");
      notes.push("Pauses: no pause of 0.2 s or more was found, so the longest pause is set to 0.2 s.");
    }
    const hooks = spoken.map((reading) => classifyHook(firstSentence(reading.words!)));
    const counts = new Map<string, number>();
    for (const hook of hooks) counts.set(hook, (counts.get(hook) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    set("hook", top as StyleValues["hook"], "estimated");
  } else {
    notes.push("No speech could be read, so the pauses and how the videos open are assumed.");
  }

  const total = readings.reduce((sum, reading) => sum + reading.analysed, 0);
  if (total > 0) {
    set("cutsPerMinute", cutsPerMinute(readings.reduce((sum, reading) => sum + reading.cuts, 0), total), "measured");
    const withBroll = readings.filter((reading) => reading.broll !== null);
    if (withBroll.length) {
      const weight = withBroll.reduce((sum, reading) => sum + reading.analysed, 0);
      set("brollShare", round(withBroll.reduce((sum, reading) => sum + reading.broll! * reading.analysed, 0) / weight), "estimated");
    } else {
      set("brollShare", null, "not-detected");
      notes.push("Other footage: the speaker could not be told from the rest of the picture, so this is not worked out.");
    }
  }
  set("overlaysPerMinute", null, "not-detected");
  notes.push("Graphics on screen are not detected from video. Set a number by hand if you want one.");
  return { values, basis, sources: readings.map((reading) => reading.name), notes };
}

/** Work out a style from the videos. At most three are read, each for up to two minutes. */
export async function analyseVideos(files: readonly File[], options: AnalysisOptions = {}): Promise<Analysis> {
  const chosen = files.slice(0, MAX_VIDEOS);
  if (!chosen.length) throw new Error("Add at least one video.");
  const readings: VideoReading[] = [];
  for (const [index, file] of chosen.entries()) {
    const report = (step: string, fraction: number) => options.onProgress?.({ video: index + 1, videos: chosen.length, step, fraction });
    readings.push(await readVideo(file, options, report));
  }
  const style = styleFromReadings(readings);
  if (files.length > MAX_VIDEOS) style.notes.unshift(`Only the first ${MAX_VIDEOS} videos were used.`);
  return { ...style, readings };
}
