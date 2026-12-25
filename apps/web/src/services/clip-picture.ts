/**
 * Small pictures of clips, and where something happens in one.
 *
 * Prompt 29, from real clips: five clips of one shoot looked the same in every list, because each showed its first
 * frame (the empty room while the phone is put down), cropped to its top. A clip now shows a frame from its middle,
 * and a part of a clip shows a frame from that part. Frames are read one at a time, in the browser, and kept.
 */
import { useEffect, useState } from "react";
import type { MediaItem } from "@openreel/core";

type Source = Pick<MediaItem, "id" | "type" | "metadata" | "thumbnailUrl" | "filmstripThumbnails"> & { blob?: Blob | null; fileHandle?: MediaItem["fileHandle"] };

const PICTURE_WIDTH = 240;
/** A filmstrip frame this close to the moment asked for is good enough. */
const NEAR_SECONDS = 0.5;

async function blobOf(media: Source): Promise<Blob | null> {
  return media.blob ?? (media.fileHandle ? await media.fileHandle.getFile().catch(() => null) : null);
}

/** One file is read at a time: a list of clips must not open twenty 4K files at once. */
let chain: Promise<unknown> = Promise.resolve();
function next<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work, work);
  chain = run.catch(() => undefined);
  return run;
}

async function readPicture(blob: Blob, at: number): Promise<string | null> {
  const { Input, ALL_FORMATS, BlobSource, CanvasSink } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    const sink = new CanvasSink(track, { width: PICTURE_WIDTH, poolSize: 1 });
    const frame = await sink.getCanvas(Math.max(at, await track.getFirstTimestamp()));
    if (!frame) return null;
    const canvas = frame.canvas as OffscreenCanvas | HTMLCanvasElement;
    const image = "convertToBlob" in canvas
      ? await canvas.convertToBlob({ type: "image/jpeg", quality: 0.75 })
      : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.75));
    return image ? URL.createObjectURL(image) : null;
  } finally {
    input[Symbol.dispose]?.();
  }
}

const pictures = new Map<string, Promise<string | null>>();
const keyOf = (media: Source, at: number) => `${media.id}@${at.toFixed(1)}`;

/** The picture there already is for this moment of the clip: its nearest filmstrip frame, else its one thumbnail. */
export function pictureNow(media: Source, at: number): { url: string | null; near: boolean } {
  const strip = media.filmstripThumbnails ?? [];
  if (strip.length) {
    const nearest = strip.reduce((best, frame) => (Math.abs(frame.timestamp - at) < Math.abs(best.timestamp - at) ? frame : best));
    return { url: nearest.url, near: Math.abs(nearest.timestamp - at) <= NEAR_SECONDS };
  }
  return { url: media.thumbnailUrl ?? null, near: false };
}

/** The moment a clip is shown by: the middle of the part, or of the clip. */
export function pictureMoment(media: Source, span?: { sourceIn: number; sourceOut: number }): number {
  if (span) return (span.sourceIn + span.sourceOut) / 2;
  return Math.max(0, (media.metadata?.duration ?? 0) / 2);
}

/** The picture for a part of a clip (or the clip): what is there now, then the exact frame once it is read. */
export function useClipPicture(media: MediaItem | undefined, span?: { sourceIn: number; sourceOut: number }): string | null {
  const at = media ? pictureMoment(media, span) : 0;
  const now = media ? pictureNow(media, at) : { url: null, near: true };
  const [exact, setExact] = useState<{ key: string; url: string } | null>(null);
  const key = media ? keyOf(media, at) : "";
  // A whole clip's picture may be any frame from its middle; a part of one must be from that part.
  const enough = !media || media.type !== "video" || now.near || (!span && Boolean(media.filmstripThumbnails?.length));
  useEffect(() => {
    if (enough || !media) return;
    let gone = false;
    let picture = pictures.get(key);
    if (!picture) {
      picture = next(async () => {
        const blob = await blobOf(media);
        return blob ? readPicture(blob, at) : null;
      }).catch(() => null);
      pictures.set(key, picture);
    }
    void picture.then((url) => {
      if (url && !gone) setExact({ key, url });
    });
    return () => {
      gone = true;
    };
    // The key names the clip and the moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enough]);
  return exact?.key === key ? exact.url : now.url;
}

/* ── Where something happens in a clip ─────────────────────────────────────────────────────────────────────────── */

const SAMPLE_WIDTH = 36;
const SAMPLE_HEIGHT = 64;
const MAX_SAMPLES = 60;
/** The phone is put down at the start and picked up at the end: neither is what the shot is for. */
const EDGE_SHARE = 0.15;
/** By now whoever set the camera down is in the shot, however long it runs. */
const SETTLED_SECONDS = 8;
/** A knock of the camera must not win over a person doing something. */
const MAX_CHANGE = 12;
/** Shorter clips are used from their start: there is nothing to skip. */
export const LIVELY_MIN_SECONDS = 8;

/**
 * The start of the stretch where the most happens. `times` are the sampled moments, `change` how much the picture
 * changed from each to the next (0..255). When nothing stands out: just after the camera is put down.
 */
export function livelyStart(times: readonly number[], change: readonly number[], duration: number, seconds = 3): number {
  if (duration < LIVELY_MIN_SECONDS || change.length < 4) return 0;
  const from = duration * EDGE_SHARE;
  const to = duration * (1 - EDGE_SHARE);
  const amount = (start: number) => {
    let sum = 0;
    for (let i = 0; i < change.length; i += 1) if (times[i] >= start - 1e-6 && times[i] < start + seconds - 1e-6) sum += Math.min(MAX_CHANGE, change[i]);
    return sum;
  };
  let best = { at: 0, sum: 0 };
  for (const at of times) {
    if (at < from || at + seconds > to) continue;
    const sum = amount(at);
    if (sum > best.sum + 1e-9) best = { at, sum };
  }
  const middling = [...change].map((c) => Math.min(MAX_CHANGE, c)).sort((a, b) => a - b)[Math.floor(change.length / 2)] ?? 0;
  const samples = Math.max(1, times.filter((t) => t < seconds).length);
  // It must stand out: twice the clip's usual change, and enough to see. Otherwise it is all alike, and only the very
  // start is left out: an empty room, or a hand coming off the camera.
  if (best.sum / samples < Math.max(2, middling * 2)) return Math.round(Math.min(SETTLED_SECONDS, from) * 1000) / 1000;
  return Math.max(0, Math.round((best.at - 0.3) * 1000) / 1000);
}

async function measure(blob: Blob, duration: number): Promise<number> {
  const { Input, ALL_FORMATS, BlobSource, CanvasSink, EncodedPacketSink } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return 0;
    const step = Math.max(1, duration / MAX_SAMPLES);
    // Key frames only: each is read on its own, so a long 4K clip costs as little as a short one.
    const packets = new EncodedPacketSink(track);
    const times: number[] = [];
    for (let t = 0; t < duration; t += step) {
      const packet = await packets.getKeyPacket(t, { metadataOnly: true });
      if (packet && packet.timestamp > (times[times.length - 1] ?? -1)) times.push(packet.timestamp);
    }
    const sink = new CanvasSink(track, { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT, fit: "fill", poolSize: 1 });
    const change: number[] = [];
    let last: Uint8ClampedArray | null = null;
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      if (!frame) continue;
      const ctx = (frame.canvas as OffscreenCanvas).getContext("2d");
      const now = ctx?.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
      if (!now) return 0;
      if (last) {
        let sum = 0;
        for (let i = 0; i < now.length; i += 4) sum += Math.abs(now[i + 1] - last[i + 1]);
        change.push(sum / (now.length / 4));
      }
      last = new Uint8ClampedArray(now);
    }
    return livelyStart(times.slice(0, change.length), change, duration);
  } finally {
    input[Symbol.dispose]?.();
  }
}

const starts = new Map<string, number>();
const measuring = new Map<string, Promise<number>>();
const listeners = new Set<() => void>();

/** Where something happens in the clip, when it has been looked at. */
export const knownStart = (mediaId: string): number | undefined => starts.get(mediaId);
export function onStartsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Looks at a clip once and remembers where something happens in it. Never throws: 0 when it cannot be read. `now`: the person is waiting for this one, so it does not queue behind the others. */
export function findStart(media: MediaItem, now = false): Promise<number> {
  const known = starts.get(media.id);
  if (known !== undefined) return Promise.resolve(known);
  const running = measuring.get(media.id);
  if (running && !now) return running;
  const duration = media.metadata?.duration ?? 0;
  const work = media.type !== "video" || duration < LIVELY_MIN_SECONDS
    ? Promise.resolve(0)
    : (now ? (work: () => Promise<number>) => work() : next)(async () => {
        if (starts.has(media.id)) return starts.get(media.id)!;
        const blob = await blobOf(media);
        return blob ? measure(blob, duration) : 0;
      }).catch(() => 0);
  const done = work.then((start) => {
    starts.set(media.id, start);
    measuring.delete(media.id);
    if (start > 0) for (const listener of listeners) listener();
    return start;
  });
  measuring.set(media.id, done);
  return done;
}
