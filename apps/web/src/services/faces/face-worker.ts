/**
 * Finds faces in footage, off the main thread and on this computer: MediaPipe's face detector with the two BlazeFace
 * models that are in the repo. The wasm and the models are the app's own files, so nothing is asked of another site.
 * The short range model is for a face close to the camera; the full range one adds small faces and people further away.
 */
import { FaceDetector } from "@mediapipe/tasks-vision";
import loaderUrl from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import wasmUrl from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";
import type { CanvasSink, Input } from "mediabunny";
import { sameFaceOnce, SURE } from "./face-boxes";
import { GLANCE, type FaceReply, type FaceRequest, type FoundFace, type Glance } from "./face-protocol";
import fullUrl from "./models/blaze_face_full_range_sparse.tflite?url";
import shortUrl from "./models/blaze_face_short_range.tflite?url";

/** Larger than either model's own input, small enough to be quick. */
const LONG_EDGE = 640;
/** Kept when nothing surer is there: a dark face, a profile. Many of these are wrong, so who uses them checks them (faces-over.ts). */
const LIKELY = 0.25;

/** What each brightness becomes when the shadows are lifted. */
const LIFT = Uint8ClampedArray.from({ length: 256 }, (_, value) => 255 * (value / 255) ** 0.4);

const absolute = (url: string) => new URL(url, self.location.href).href;
async function load(url: string): Promise<FaceDetector> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("A face model did not load.");
  const model = new Uint8Array(await response.arrayBuffer());
  // MediaPipe takes the wasm's factory from here and clears it each time, so it is set again for each model.
  (self as unknown as { ModuleFactory: unknown }).ModuleFactory = ((await import(/* @vite-ignore */ absolute(loaderUrl))) as { default: unknown }).default;
  return FaceDetector.createFromOptions({ wasmLoaderPath: "", wasmBinaryPath: absolute(wasmUrl) }, { baseOptions: { modelAssetBuffer: model, delegate: "CPU" }, runningMode: "IMAGE", minDetectionConfidence: LIKELY });
}
let models: Promise<[FaceDetector, FaceDetector]> | undefined;
// One after the other: both take the factory from the same place.
const detectors = () => (models ??= load(shortUrl).then(async (near) => [near, await load(fullUrl)] as [FaceDetector, FaceDetector]));

const luma = (data: Uint8ClampedArray, i: number) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
/** How bright a face is, 0 to 1: the middle value, so a window beside it doesn't make a dark one look lit. */
function faceLightOf({ data, width, height }: ImageData, face: { x: number; y: number; w: number; h: number }): number {
  const values: number[] = [];
  // Without its hair and what is round it.
  const x0 = Math.max(0, Math.floor((face.x + face.w * 0.2) * width)), x1 = Math.min(width, Math.ceil((face.x + face.w * 0.8) * width));
  const y0 = Math.max(0, Math.floor((face.y + face.h * 0.2) * height)), y1 = Math.min(height, Math.ceil((face.y + face.h * 0.9) * height));
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) values.push(luma(data, (y * width + x) * 4));
  return values.length ? Math.round((values.sort((a, b) => a - b)[Math.floor(values.length / 2)] / 255) * 1000) / 1000 : 0;
}
/** Mean brightness of a part of the picture (0 to 1 of it), 0 to 1. */
function lightOf({ data, width, height }: ImageData, part = { x: 0, y: 0, w: 1, h: 1 }): number {
  const x0 = Math.max(0, Math.floor(part.x * width)), x1 = Math.min(width, Math.ceil((part.x + part.w) * width));
  const y0 = Math.max(0, Math.floor(part.y * height)), y1 = Math.min(height, Math.ceil((part.y + part.h) * height));
  let sum = 0, n = 0;
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { sum += luma(data, (y * width + x) * 4); n += 1; }
  return n ? Math.round((sum / n / 255) * 1000) / 1000 : 0;
}
function glanceOf(pixels: ImageData): Glance {
  const { data, width, height } = pixels;
  const columns = new Float32Array(width), rows = new Float32Array(height), sums = new Float64Array(GLANCE * GLANCE), counts = new Uint32Array(GLANCE * GLANCE);
  for (let y = 0; y < height; y += 1) {
    const down = Math.floor((y * GLANCE) / height) * GLANCE;
    for (let x = 0; x < width; x += 1) {
      const value = luma(data, (y * width + x) * 4);
      columns[x] += value; rows[y] += value;
      const cell = down + Math.floor((x * GLANCE) / width);
      sums[cell] += value; counts[cell] += 1;
    }
  }
  return { light: lightOf(pixels), grid: Uint8Array.from(sums, (sum, i) => sum / Math.max(1, counts[i])), columns: columns.map((sum) => sum / height), rows: rows.map((sum) => sum / width) };
}

const picture = new OffscreenCanvas(1, 1);
interface Wanted { readonly glance?: boolean; readonly faces?: boolean; readonly picture?: boolean }
async function facesIn(source: CanvasImageSource, width: number, height: number, wanted: Wanted): Promise<{ faces: FoundFace[]; glance?: Glance; picture?: ImageBitmap }> {
  const scale = Math.min(1, LONG_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  if (picture.width !== w || picture.height !== h) { picture.width = w; picture.height = h; }
  const context = picture.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(source, 0, 0, w, h);
  const pixels = context.getImageData(0, 0, w, h);
  const glance = wanted.glance ? glanceOf(pixels) : undefined;
  if (wanted.faces === false) return { faces: [], glance, ...(wanted.picture ? { picture: await createImageBitmap(picture) } : {}) };
  // Before the shadows are lifted: how bright a face really is.
  const bare = wanted.glance ? new ImageData(new Uint8ClampedArray(pixels.data), w, h) : undefined;
  const lit = (faces: FoundFace[]) => ({ faces: bare ? faces.map((face) => ({ ...face, light: faceLightOf(bare, face) })) : faces, glance });
  const all = await detectors();
  const look = () => sameFaceOnce(all.flatMap((detector) => detector.detect(pixels).detections.flatMap(({ boundingBox: box, categories }) =>
    (box ? [{ x: box.originX / w, y: box.originY / h, w: box.width / w, h: box.height / h, score: categories[0]?.score ?? 0 }] : []))));
  const first = look();
  const sure = first.filter((face) => face.score >= SURE);
  if (sure.length) return lit(sure);
  // Nobody there, or somebody too dark to see (a face against a window): look once more with the shadows lifted.
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) { data[i] = LIFT[data[i]]; data[i + 1] = LIFT[data[i + 1]]; data[i + 2] = LIFT[data[i + 2]]; }
  const lifted = look();
  const clear = lifted.filter((face) => face.score >= SURE);
  // Failing that, the likeliest one place.
  return lit(clear.length ? clear : sameFaceOnce([...first, ...lifted]).slice(0, 1));
}

/** The last file stays open: the next request is usually for the same one. */
let open: { key: string; input: Input; sink: CanvasSink; from: number } | undefined;
async function openFile(key: string, blob: Blob) {
  if (open?.key === key) return open;
  open?.input[Symbol.dispose]?.();
  open = undefined;
  const { ALL_FORMATS, BlobSource, CanvasSink: Sink, Input: File } = await import("mediabunny");
  const input = new File({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track || !(await track.canDecode())) { input[Symbol.dispose]?.(); throw new Error("This file's picture can't be read here."); }
  const [w, h] = [track.displayWidth, track.displayHeight];
  open = { key, input, sink: new Sink(track, { width: Math.max(2, Math.round(w * Math.min(1, LONG_EDGE / Math.max(w, h)))), poolSize: 1 }), from: await track.getFirstTimestamp() };
  return open;
}

async function answer(request: FaceRequest): Promise<FaceReply> {
  const started = performance.now();
  const frames: FaceReply["frames"] = [];
  let detectMs = 0;
  const look = async (source: CanvasImageSource, width: number, height: number) => {
    if (request.faces !== false) await detectors();
    const from = performance.now();
    const found = await facesIn(source, width, height, request);
    detectMs += performance.now() - from;
    return found;
  };
  if (request.type === "picture") {
    frames.push({ time: request.time, ...(await look(request.bitmap, request.bitmap.width, request.bitmap.height)) });
    request.bitmap.close();
  } else if (request.image) {
    const bitmap = await createImageBitmap(request.blob, { imageOrientation: "from-image" });
    const found = await look(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    frames.push(...request.times.map((time) => ({ time, ...found })));
  } else {
    const file = await openFile(request.key, request.blob);
    const times = [...request.times].sort((a, b) => a - b);
    let i = 0;
    for await (const frame of file.sink.canvasesAtTimestamps(times.map((time) => Math.max(time, file.from)))) {
      frames.push({ time: times[i], ...(frame ? await look(frame.canvas, frame.canvas.width, frame.canvas.height) : { faces: null }) });
      i += 1;
    }
  }
  return { id: request.id, frames, ms: performance.now() - started, detectMs };
}

let queue: Promise<unknown> = Promise.resolve();
self.onmessage = (event: MessageEvent<FaceRequest>) => {
  queue = queue.then(() => answer(event.data)).catch((error) => ({ id: event.data.id, frames: [], ms: 0, detectMs: 0, error: error instanceof Error ? error.message : String(error) }) as FaceReply)
    .then((reply) => (self as unknown as { postMessage(message: FaceReply, transfer: Transferable[]): void }).postMessage(reply, reply.frames.flatMap((frame) => (frame.picture ? [frame.picture] : []))));
};
