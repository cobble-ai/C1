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
import type { FaceReply, FaceRequest, FoundFace } from "./face-protocol";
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

const picture = new OffscreenCanvas(1, 1);
async function facesIn(source: CanvasImageSource, width: number, height: number): Promise<FoundFace[]> {
  const scale = Math.min(1, LONG_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  if (picture.width !== w || picture.height !== h) { picture.width = w; picture.height = h; }
  const context = picture.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(source, 0, 0, w, h);
  const pixels = context.getImageData(0, 0, w, h);
  const all = await detectors();
  const look = () => sameFaceOnce(all.flatMap((detector) => detector.detect(pixels).detections.flatMap(({ boundingBox: box, categories }) =>
    (box ? [{ x: box.originX / w, y: box.originY / h, w: box.width / w, h: box.height / h, score: categories[0]?.score ?? 0 }] : []))));
  const first = look();
  const sure = first.filter((face) => face.score >= SURE);
  if (sure.length) return sure;
  // Nobody there, or somebody too dark to see (a face against a window): look once more with the shadows lifted.
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) { data[i] = LIFT[data[i]]; data[i + 1] = LIFT[data[i + 1]]; data[i + 2] = LIFT[data[i + 2]]; }
  const lifted = look();
  const clear = lifted.filter((face) => face.score >= SURE);
  // Failing that, the likeliest one place.
  return clear.length ? clear : sameFaceOnce([...first, ...lifted]).slice(0, 1);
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
    await detectors();
    const from = performance.now();
    const faces = await facesIn(source, width, height);
    detectMs += performance.now() - from;
    return faces;
  };
  if (request.type === "picture") {
    frames.push({ time: request.time, faces: await look(request.bitmap, request.bitmap.width, request.bitmap.height) });
    request.bitmap.close();
  } else if (request.image) {
    const bitmap = await createImageBitmap(request.blob, { imageOrientation: "from-image" });
    const faces = await look(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    frames.push(...request.times.map((time) => ({ time, faces })));
  } else {
    const file = await openFile(request.key, request.blob);
    const times = [...request.times].sort((a, b) => a - b);
    let i = 0;
    for await (const frame of file.sink.canvasesAtTimestamps(times.map((time) => Math.max(time, file.from)))) {
      frames.push({ time: times[i], faces: frame ? await look(frame.canvas, frame.canvas.width, frame.canvas.height) : null });
      i += 1;
    }
  }
  return { id: request.id, frames, ms: performance.now() - started, detectMs };
}

let queue: Promise<unknown> = Promise.resolve();
self.onmessage = (event: MessageEvent<FaceRequest>) => {
  queue = queue.then(() => answer(event.data)).catch((error) => ({ id: event.data.id, frames: [], ms: 0, detectMs: 0, error: error instanceof Error ? error.message : String(error) }) as FaceReply)
    .then((reply) => (self as unknown as { postMessage(message: FaceReply): void }).postMessage(reply));
};
