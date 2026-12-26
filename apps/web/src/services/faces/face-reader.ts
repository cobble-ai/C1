/**
 * Which faces a file shows at given seconds of it. Found once and kept for as long as the page is open, for each file and
 * time; never saved with the project. The work is done by a worker, in small helpings that wait their turn, with a pause
 * between them while the video plays. When it can't be done here the answer is null, and nobody waits long for it.
 */
import type { MediaItem } from "@openreel/core";
import { headAbove, padFace, SURE, type Head } from "./face-boxes";
import type { FaceReply, FaceRequest, FoundFace, Glance } from "./face-protocol";

type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener">;
type Unnumbered<T> = T extends unknown ? Omit<T, "id"> : never;
type Footage = Pick<MediaItem, "id" | "type" | "blob">;
/** Decodes one picture of a file the worker can't read itself (a camera format, on the desktop). */
type Decode = (media: MediaItem, time: number) => Promise<ImageBitmap | null>;

const HELPING = 8;
const IDLE_MS = 60_000;
/** The first answer also loads the detector. */
const PATIENCE_MS = 30_000;
/** Between two helpings while the video plays. */
const BREATHER_MS = 250;

let factory: (() => WorkerLike) | null = typeof Worker === "undefined" ? null : () => new Worker(new URL("./face-worker.ts", import.meta.url), { type: "module" });
let decode: Decode | null = null;
let playing: () => boolean = () => false;
let worker: WorkerLike | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let count = 0;
const waiting = new Map<number, (reply: FaceReply | null) => void>();
interface Seen { readonly faces?: FoundFace[] | null; readonly glance?: Glance }
interface Kept { readonly key: string; readonly blob: Blob; readonly at: Map<number, Seen> }
interface Want { readonly glance?: boolean; readonly faces?: boolean }
/** By file, then by tenth of a second. The blob is checked: a relinked file is looked at again. */
const known = new Map<string, Kept>();
const spent = { samples: 0, ms: 0, detectMs: 0 };

let problem: string | undefined;
/** Why faces could not be looked for, the last time that happened. */
export const faceProblem = (): string | undefined => problem;
/** Tests swap the worker for a stand-in. Null is a computer that can't look for faces. */
export function setFaceWorker(next: (() => WorkerLike) | null): void { close(); factory = next; known.clear(); }
export function setFaceHelp(help: { decode?: Decode; playing?: () => boolean }): void { decode = help.decode ?? decode; playing = help.playing ?? playing; }
/** Pictures looked at since the page opened, with the milliseconds they took: all of it, and the detector's share. */
export const faceTimes = (): Readonly<typeof spent> => ({ ...spent });
/** Seconds of a file are told apart to a tenth, so graphics over the same shot share what was found. */
export const faceTime = (seconds: number): number => Math.round(Math.max(0, seconds) * 10) / 10;

function close(): void {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
  for (const done of [...waiting.values()]) done(null);
  waiting.clear();
}

function ask(message: Unnumbered<FaceRequest>, transfer: Transferable[] = []): Promise<FaceReply | null> {
  if (!factory) return Promise.resolve(null);
  clearTimeout(idle);
  if (!worker) {
    try { worker = factory(); } catch { return Promise.resolve(null); }
    const mine = worker;
    mine.addEventListener("message", ((event: MessageEvent<FaceReply>) => waiting.get(event.data.id)?.(event.data)) as EventListener);
    mine.addEventListener("error", ((event: ErrorEvent) => { problem = event.message || "The face worker did not start."; if (worker === mine) close(); }) as EventListener);
  }
  const id = (count += 1);
  const target = worker;
  return new Promise((resolve) => {
    // A worker that says nothing for this long is stuck: a new one is made next time.
    const timer = setTimeout(() => { problem = "The face worker did not answer."; if (worker === target) close(); }, PATIENCE_MS);
    waiting.set(id, (reply) => {
      clearTimeout(timer);
      waiting.delete(id);
      if (!waiting.size) idle = setTimeout(close, IDLE_MS);
      if (reply?.error) problem = reply.error;
      resolve(reply);
    });
    target.postMessage({ ...message, id } as FaceRequest, transfer);
  });
}

let line: Promise<unknown> = Promise.resolve();

async function look(media: Footage, times: number[], { key, at }: Kept, want: Want): Promise<void> {
  const keep = ({ faces, glance }: FaceReply["frames"][number], time: number) => at.set(faceTime(time), { ...at.get(faceTime(time)), ...(want.faces === false && faces !== null ? {} : { faces }), ...(glance ? { glance } : {}) });
  let own = false;
  for (let i = 0; i < times.length; i += HELPING) {
    if (i && playing()) await new Promise((resolve) => setTimeout(resolve, BREATHER_MS));
    const some = times.slice(i, i + HELPING);
    const reply = own ? null : await ask({ type: "file", key, blob: media.blob!, image: media.type === "image", times: some, ...want });
    if (reply && !reply.error) {
      spent.samples += reply.frames.length; spent.ms += reply.ms; spent.detectMs += reply.detectMs;
      for (const frame of reply.frames) keep(frame, frame.time);
      continue;
    }
    if (!reply && !own) return;
    // The worker can't read this file: the editor's own decoder can, one picture at a time.
    own = true;
    if (!decode) return;
    for (const time of some) {
      const bitmap = await decode(media as MediaItem, time).catch(() => null);
      if (!bitmap) return;
      const one = await ask({ type: "picture", bitmap, time, ...want }, [bitmap]);
      if (!one || one.error) return;
      spent.samples += 1; spent.ms += one.ms; spent.detectMs += one.detectMs;
      keep(one.frames[0] ?? { time, faces: null }, time);
    }
  }
}

const headOf = (face: FoundFace): Head => {
  const above = headAbove(face);
  return { ...padFace(face), ...(face.score < SURE ? { likely: true as const } : {}), ...(above > 0 ? { above } : {}), ...(face.light === undefined ? {} : { light: face.light }) };
};

async function see(media: Footage, times: readonly number[], want: Want): Promise<Map<number, Seen>> {
  const wanted = [...new Set(times.map(faceTime))].map((time) => (media.type === "image" ? 0 : time)).sort((a, b) => a - b);
  if (!media.blob || media.type === "audio") return new Map();
  let kept = known.get(media.id);
  if (!kept || kept.blob !== media.blob) known.set(media.id, kept = { key: `${media.id}#${(count += 1)}`, blob: media.blob, at: new Map() });
  const mine = kept;
  const turn = line.then(async () => {
    const has = (seen: Seen | undefined) => !!seen && (seen.faces === null || ((want.faces === false || seen.faces !== undefined) && (!want.glance || !!seen.glance)));
    const missing = [...new Set(wanted)].filter((time) => !has(mine.at.get(time)));
    if (missing.length) await look(media, missing, mine, want);
  });
  line = turn.catch(() => undefined);
  await turn.catch(() => undefined);
  return new Map(times.map((time) => [faceTime(time), mine.at.get(media.type === "image" ? 0 : faceTime(time)) ?? {}]));
}

/** The heads in a file at these seconds, hair and chin included, each 0 to 1 of the footage. Null where it could not be told. */
export async function facesAt(media: Footage, times: readonly number[]): Promise<Map<number, Head[] | null>> {
  const seen = await see(media, times, {});
  return new Map(times.map((time) => [faceTime(time), seen.get(faceTime(time))?.faces?.map(headOf) ?? null]));
}

export interface Look { readonly heads: Head[] | null; readonly glance: Glance | null }
/** As facesAt, with how bright each picture and face is and what a camera move is measured from. `faces: false` leaves the faces out, which is much quicker. */
export async function looksAt(media: Footage, times: readonly number[], options: { faces?: boolean } = {}): Promise<Map<number, Look>> {
  const seen = await see(media, times, { glance: true, ...(options.faces === false ? { faces: false } : {}) });
  return new Map(times.map((time) => { const one = seen.get(faceTime(time)); return [faceTime(time), { heads: one?.faces?.map(headOf) ?? null, glance: one?.glance ?? null }]; }));
}

/** Small pictures of a file at these seconds, for somebody to look at. Not kept: close each one when it is drawn. */
export async function picturesAt(media: Footage, times: readonly number[]): Promise<Array<{ time: number; picture: ImageBitmap }>> {
  if (!media.blob || media.type === "audio" || !times.length) return [];
  const turn = line.then(async () => {
    const out: Array<{ time: number; picture: ImageBitmap }> = [];
    const want = { faces: false, picture: true };
    const reply = await ask({ type: "file", key: known.get(media.id)?.key ?? media.id, blob: media.blob!, image: media.type === "image", times: media.type === "image" ? [0] : [...times], ...want });
    if (reply && !reply.error) return reply.frames.flatMap((frame) => (frame.picture ? [{ time: frame.time, picture: frame.picture }] : []));
    if (!reply || !decode) return out;
    for (const time of times) {
      const bitmap = await decode(media as MediaItem, time).catch(() => null);
      if (bitmap) out.push({ time, picture: bitmap });
    }
    return out;
  });
  line = turn.catch(() => undefined);
  return turn.catch(() => []);
}
