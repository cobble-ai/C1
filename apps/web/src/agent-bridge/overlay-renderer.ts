import { setOverlayPainter, type CodeOverlay, type Project } from "@openreel/core";
import { madeSetup } from "./made-fonts";
import { renderInSandbox, seedOf } from "./overlay-sandbox";

/**
 * The one overlay renderer. The video engine calls the painter for every
 * frame it composes (preview, playback, export), and the painter draws each
 * active overlay's pixels from the sandbox.
 *
 * Overlay time is snapped to the project's frame grid, and overlays are always
 * rendered at the project's frame size, so a given frame has exactly one
 * picture wherever it is shown. Pictures are kept in a small cache by
 * overlay, code, parameters and frame number.
 */
const MOST_FRAMES = 60;
const BUDGET_BYTES = 512 * 1024 * 1024;

/** One frame's picture: the drawn part of it, and where that part sits. Frames that are the same share one picture. */
export interface OverlayPicture { bitmap: ImageBitmap; x: number; y: number }

const cache = new Map<string, OverlayPicture>();
/** How many frames share each picture, so it is counted once. */
const shares = new Map<ImageBitmap, number>();
let cachedBytes = 0;
/** Frames being drawn now, by the same key as the cache. */
const pending = new Map<string, Promise<void>>();
/** The first error each overlay (by its code and parameters) produced. */
const failures = new Map<string, { id: string; error: string }>();
const listeners = new Set<() => void>();
/** Frames the sandbox drew since the page opened, for the tests and the speed report. */
export const overlayStats = { drawn: 0, cachedBytes: () => cachedBytes };

const bytesOf = (bitmap: ImageBitmap) => bitmap.width * bitmap.height * 4;

function sizeOf(project: Project): { width: number; height: number } {
  return { width: Math.max(2, Math.round(project.settings.width || 1920)), height: Math.max(2, Math.round(project.settings.height || 1080)) };
}

function fpsOf(project: Project): number {
  const fps = Number(project.settings.frameRate);
  return Number.isFinite(fps) && fps > 0 ? fps : 30;
}

/**
 * Same overlay, same code and parameters, same size: same pictures. A made clip also draws from its length and the
 * frame rate; for an older overlay a new length only shows more or fewer of the same frames.
 */
export function overlayKey(overlay: CodeOverlay, size: { width: number; height: number }, fps = 30): string {
  return `${overlay.made ? `made ${overlay.duration}@${fps}|` : ""}${overlay.id}|${seedOf(overlay.code)}|${seedOf(JSON.stringify(overlay.params ?? {}))}|${size.width}x${size.height}`;
}

/** The frame number an overlay shows at `local` seconds from its start. */
export function frameIndex(local: number, fps: number): number {
  return Math.max(0, Math.floor(local * fps + 1e-6));
}

function forget(key: string): void {
  const old = cache.get(key);
  if (!old) return;
  cache.delete(key);
  // Evicted pictures are not closed here: a frame being drawn may still hold one. The collector frees them.
  const left = (shares.get(old.bitmap) ?? 1) - 1;
  if (left > 0) { shares.set(old.bitmap, left); return; }
  shares.delete(old.bitmap);
  cachedBytes -= bytesOf(old.bitmap);
}

function remember(key: string, picture: OverlayPicture): void {
  forget(key);
  cache.set(key, picture);
  const holders = shares.get(picture.bitmap) ?? 0;
  shares.set(picture.bitmap, holders + 1);
  if (!holders) cachedBytes += bytesOf(picture.bitmap);
  for (const oldest of cache.keys()) {
    if (cachedBytes <= BUDGET_BYTES || oldest === key) break;
    forget(oldest);
  }
}

function take(key: string): OverlayPicture | undefined {
  const picture = cache.get(key);
  if (!picture) return undefined;
  // Most recently used goes to the back.
  cache.delete(key);
  cache.set(key, picture);
  return picture;
}

/** How many frames one sandbox draws: enough to run ahead of playback, never more than half the memory if every frame were full. */
const batchOf = (size: { width: number; height: number }) => Math.max(8, Math.min(MOST_FRAMES, Math.floor(BUDGET_BYTES / 2 / (size.width * size.height * 4))));

function failed(base: string, id: string, error: string): void {
  if (failures.has(base)) return;
  failures.set(base, { id, error });
  for (const listener of listeners) listener();
}

/** Draw the frames from `first` that are not drawn yet. Each frame can be awaited in `pending` and is kept the moment it arrives. */
async function renderBatch(overlay: CodeOverlay, base: string, first: number, fps: number, size: { width: number; height: number }): Promise<void> {
  const last = frameIndex(Math.max(0, overlay.duration - 1e-6), fps);
  const most = batchOf(size);
  const indices: number[] = [];
  for (let index = first; index <= last && indices.length < most; index += 1) {
    const key = `${base}#${index}`;
    if (!cache.has(key) && !pending.has(key)) indices.push(index);
  }
  if (!indices.length) return;
  const settle = indices.map((index) => {
    let done = () => undefined as void;
    pending.set(`${base}#${index}`, new Promise<void>((resolve) => { done = resolve; }));
    return done;
  });
  try {
    await renderInSandbox({
      code: overlay.code,
      params: overlay.params ?? {},
      size,
      times: indices.map((index) => index / fps),
      seed: `${overlay.id}|${overlay.code}`,
      ...(await madeSetup(overlay, fps)),
      compact: true,
      onFrame: (frame, position) => {
        const key = `${base}#${indices[position]}`;
        if ("bitmap" in frame) {
          overlayStats.drawn += 1;
          remember(key, { bitmap: frame.bitmap, x: frame.x ?? 0, y: frame.y ?? 0 });
        } else failed(base, overlay.id, frame.error);
        pending.delete(key);
        settle[position]();
      },
    });
  } catch (error) {
    failed(base, overlay.id, error instanceof Error ? error.message : "The overlay could not be drawn.");
  } finally {
    indices.forEach((index, position) => { pending.delete(`${base}#${index}`); settle[position](); });
  }
}

/** The picture of `overlay` at `local` seconds from its start, or null if it failed. */
export async function overlayPicture(overlay: CodeOverlay, local: number, project: Project): Promise<OverlayPicture | null> {
  const size = sizeOf(project);
  const fps = fpsOf(project);
  const base = overlayKey(overlay, size, fps);
  if (failures.has(base)) return null;
  const index = frameIndex(local, fps);
  const key = `${base}#${index}`;
  let picture = take(key);
  // More than once only when other overlays' frames pushed this one out of the memory before it was used.
  for (let tries = 0; !picture && tries < 3 && !failures.has(base); tries += 1) {
    if (!pending.has(key)) void renderBatch(overlay, base, index, fps, size);
    await pending.get(key);
    picture = take(key);
  }
  // Render ahead while these are shown, so playback and an export do not wait at the next batch.
  const ahead = index + Math.ceil(batchOf(size) / 2);
  if (ahead / fps < overlay.duration && !cache.has(`${base}#${ahead}`) && !pending.has(`${base}#${ahead}`) && !failures.has(base)) void renderBatch(overlay, base, ahead, fps, size);
  return picture ?? null;
}

/** A box that dims the rest goes under every other graphic: it is the picture it dims, not a number beside it. */
export const inDrawingOrder = (overlays: readonly CodeOverlay[]): readonly CodeOverlay[] =>
  overlays.some((overlay) => overlay.template === "highlight-box") ? [...overlays].sort((a, b) => Number(b.template === "highlight-box") - Number(a.template === "highlight-box")) : overlays;

/** Errors of the overlays in this project, by overlay id. */
export function overlayErrors(project: Project): Map<string, string> {
  const size = sizeOf(project);
  const fps = fpsOf(project);
  const out = new Map<string, string>();
  for (const overlay of project.codeOverlays ?? []) {
    const failed = failures.get(overlayKey(overlay, size, fps));
    if (failed) out.set(overlay.id, failed.error);
  }
  return out;
}

export function recordOverlayError(overlay: CodeOverlay, project: Project, error: string): void {
  failed(overlayKey(overlay, sizeOf(project), fpsOf(project)), overlay.id, error);
}

export function subscribeOverlayErrors(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Draw an overlay's frames now, before an export reads them, as far as the memory for them goes; the rest is drawn
 * ahead of the export as it runs. Returns the first error, if any.
 */
export async function prepareOverlay(overlay: CodeOverlay, project: Project): Promise<string | null> {
  const size = sizeOf(project);
  const fps = fpsOf(project);
  const base = overlayKey(overlay, size, fps);
  const last = frameIndex(Math.max(0, overlay.duration - 1e-6), fps);
  const before = cachedBytes;
  for (let index = 0; index <= last && !failures.has(base); index += batchOf(size)) {
    await renderBatch(overlay, base, index, fps, size);
    if (cachedBytes - before > BUDGET_BYTES / 3) break;
  }
  return failures.get(base)?.error ?? null;
}

/** Seconds before an overlay is on screen that its first frames are drawn. */
const SOON = 1.5;

function startSoon(overlay: CodeOverlay, project: Project): void {
  const size = sizeOf(project);
  const fps = fpsOf(project);
  const base = overlayKey(overlay, size, fps);
  if (!failures.has(base) && !cache.has(`${base}#0`) && !pending.has(`${base}#0`)) void renderBatch(overlay, base, 0, fps, size);
}

let installed = false;

/** Register the painter with the video engine. Called once when the editor starts. */
export function installOverlayPainter(): void {
  if (installed) return;
  installed = true;
  setOverlayPainter(async (ctx, project, time, width, height) => {
    if (typeof document === "undefined") return;
    for (const overlay of inDrawingOrder(project.codeOverlays ?? [])) {
      // The next graphic starts drawing before it is on screen, so playback and an export do not stop at its first frame.
      if (overlay.start > time && overlay.start - time < SOON) startSoon(overlay, project);
      if (time < overlay.start || time >= overlay.start + overlay.duration) continue;
      let picture: OverlayPicture | null = null;
      try {
        picture = await overlayPicture(overlay, time - overlay.start, project);
      } catch (error) {
        recordOverlayError(overlay, project, error instanceof Error ? error.message : "The overlay could not be drawn.");
      }
      // A broken overlay draws nothing; the frame, and an export, go on without it.
      if (picture) {
        try {
          const size = sizeOf(project);
          const sx = width / size.width;
          const sy = height / size.height;
          ctx.drawImage(picture.bitmap, picture.x * sx, picture.y * sy, picture.bitmap.width * sx, picture.bitmap.height * sy);
        } catch {
          /* a picture that cannot be drawn leaves the frame as it was */
        }
      }
    }
  });
}
