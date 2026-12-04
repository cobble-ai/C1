import { setOverlayPainter, type CodeOverlay, type Project } from "@openreel/core";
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
const BATCH = 12;
const BUDGET_BYTES = 256 * 1024 * 1024;

const cache = new Map<string, ImageBitmap>();
let cachedBytes = 0;
const pending = new Map<string, Promise<void>>();
/** The first error each overlay (by its code and parameters) produced. */
const failures = new Map<string, { id: string; error: string }>();
const listeners = new Set<() => void>();

function sizeOf(project: Project): { width: number; height: number } {
  return { width: Math.max(2, Math.round(project.settings.width || 1920)), height: Math.max(2, Math.round(project.settings.height || 1080)) };
}

function fpsOf(project: Project): number {
  const fps = Number(project.settings.frameRate);
  return Number.isFinite(fps) && fps > 0 ? fps : 30;
}

/** Same overlay, same code and parameters, same size: same pictures. */
export function overlayKey(overlay: CodeOverlay, size: { width: number; height: number }): string {
  return `${overlay.id}|${seedOf(overlay.code)}|${seedOf(JSON.stringify(overlay.params ?? {}))}|${size.width}x${size.height}`;
}

/** The frame number an overlay shows at `local` seconds from its start. */
export function frameIndex(local: number, fps: number): number {
  return Math.max(0, Math.floor(local * fps + 1e-6));
}

function remember(key: string, bitmap: ImageBitmap): void {
  // Evicted pictures are not closed here: a frame being drawn may still hold one. The collector frees them.
  const old = cache.get(key);
  if (old) {
    cachedBytes -= old.width * old.height * 4;
    cache.delete(key);
  }
  cache.set(key, bitmap);
  cachedBytes += bitmap.width * bitmap.height * 4;
  for (const [oldest, picture] of cache) {
    if (cachedBytes <= BUDGET_BYTES || oldest === key) break;
    cachedBytes -= picture.width * picture.height * 4;
    cache.delete(oldest);
  }
}

function take(key: string): ImageBitmap | undefined {
  const bitmap = cache.get(key);
  if (!bitmap) return undefined;
  // Most recently used goes to the back.
  cache.delete(key);
  cache.set(key, bitmap);
  return bitmap;
}

async function renderBatch(overlay: CodeOverlay, base: string, first: number, fps: number, size: { width: number; height: number }): Promise<void> {
  const last = frameIndex(Math.max(0, overlay.duration - 1e-6), fps);
  const indices: number[] = [];
  for (let index = first; index <= last && indices.length < BATCH; index += 1) {
    if (!cache.has(`${base}#${index}`)) indices.push(index);
  }
  if (!indices.length) return;
  const frames = await renderInSandbox({
    code: overlay.code,
    params: overlay.params ?? {},
    size,
    times: indices.map((index) => index / fps),
    seed: `${overlay.id}|${overlay.code}`,
  });
  frames.forEach((frame, position) => {
    if ("bitmap" in frame) remember(`${base}#${indices[position]}`, frame.bitmap);
    else if (!failures.has(base)) {
      failures.set(base, { id: overlay.id, error: frame.error });
      for (const listener of listeners) listener();
    }
  });
}

/** The picture of `overlay` at `local` seconds from its start, or null if it failed. */
export async function overlayPicture(overlay: CodeOverlay, local: number, project: Project): Promise<ImageBitmap | null> {
  const size = sizeOf(project);
  const fps = fpsOf(project);
  const base = overlayKey(overlay, size);
  if (failures.has(base)) return null;
  const index = frameIndex(local, fps);
  const key = `${base}#${index}`;
  const hit = take(key);
  if (hit) return hit;
  const job = `${base}@${index}`;
  let work = pending.get(job);
  if (!work) {
    work = renderBatch(overlay, base, index, fps, size).finally(() => pending.delete(job));
    pending.set(job, work);
  }
  await work;
  // Render ahead while this batch is shown, so playback does not wait at the next one.
  const ahead = index + Math.ceil(BATCH / 2);
  const aheadJob = `${base}@ahead${Math.floor(ahead / BATCH)}`;
  if (!cache.has(`${base}#${ahead}`) && !pending.has(aheadJob) && ahead / fps < overlay.duration) {
    pending.set(aheadJob, renderBatch(overlay, base, ahead, fps, size).catch(() => undefined).finally(() => pending.delete(aheadJob)));
  }
  return take(key) ?? null;
}

/** Errors of the overlays in this project, by overlay id. */
export function overlayErrors(project: Project): Map<string, string> {
  const size = sizeOf(project);
  const out = new Map<string, string>();
  for (const overlay of project.codeOverlays ?? []) {
    const failed = failures.get(overlayKey(overlay, size));
    if (failed) out.set(overlay.id, failed.error);
  }
  return out;
}

export function recordOverlayError(overlay: CodeOverlay, project: Project, error: string): void {
  const base = overlayKey(overlay, sizeOf(project));
  if (!failures.has(base)) failures.set(base, { id: overlay.id, error });
  for (const listener of listeners) listener();
}

export function subscribeOverlayErrors(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Render every frame of an overlay now, before an export reads them. Returns the first error, if any. */
export async function prepareOverlay(overlay: CodeOverlay, project: Project): Promise<string | null> {
  const size = sizeOf(project);
  const fps = fpsOf(project);
  const base = overlayKey(overlay, size);
  const last = frameIndex(Math.max(0, overlay.duration - 1e-6), fps);
  for (let index = 0; index <= last && !failures.has(base); index += BATCH) await renderBatch(overlay, base, index, fps, size);
  return failures.get(base)?.error ?? null;
}

let installed = false;

/** Register the painter with the video engine. Called once when the editor starts. */
export function installOverlayPainter(): void {
  if (installed) return;
  installed = true;
  setOverlayPainter(async (ctx, project, time, width, height) => {
    if (typeof document === "undefined") return;
    for (const overlay of project.codeOverlays ?? []) {
      if (time < overlay.start || time >= overlay.start + overlay.duration) continue;
      let picture: ImageBitmap | null = null;
      try {
        picture = await overlayPicture(overlay, time - overlay.start, project);
      } catch (error) {
        recordOverlayError(overlay, project, error instanceof Error ? error.message : "The overlay could not be drawn.");
      }
      // A broken overlay draws nothing; the frame, and an export, go on without it.
      if (picture) {
        try {
          ctx.drawImage(picture, 0, 0, width, height);
        } catch {
          /* a picture that cannot be drawn leaves the frame as it was */
        }
      }
    }
  });
}
