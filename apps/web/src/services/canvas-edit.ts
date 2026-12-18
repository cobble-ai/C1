import { useProjectStore } from "../stores/project-store";
import {
  canvasForRatio,
  clampCanvas,
  firstPictureSize,
  ratioOf,
  type CanvasRatioId,
  type CanvasSize,
} from "./canvas";

/** The most a typed width or height may be. A canvas that follows a clip or a ratio stops at 4K. */
export const MAX_CUSTOM_SIDE = 7680;

export type CanvasRequest =
  | { ratio: Exclude<CanvasRatioId, "custom"> }
  | { ratio?: "custom"; width: number; height: number };

export type CanvasOutcome =
  | { ok: true; size: CanvasSize; ratio: CanvasRatioId; changed: boolean }
  | { ok: false; message: string };

const even = (n: number) => Math.round(n / 2) * 2;

/** The size a person typed, made a size the editor can use: even sides, from 16 to 7680. */
export function customCanvas(width: number, height: number): CanvasSize | null {
  if (![width, height].every((n) => Number.isFinite(n) && n > 0)) return null;
  const limit = (n: number) => Math.max(16, Math.min(MAX_CUSTOM_SIDE, even(n)));
  return { width: limit(width), height: limit(height) };
}

/** What the canvas is now, and what Original would be (the first clip added). */
export function readCanvas(): { size: CanvasSize; original: CanvasSize | null; ratio: CanvasRatioId } {
  const { project } = useProjectStore.getState();
  const size = { width: project.settings.width, height: project.settings.height };
  const original = firstPictureSize(project);
  return { size, original, ratio: ratioOf(size, original) };
}

/**
 * Change the canvas through the editor's action layer (project/updateSettings), so it is one undo step, the same
 * whether the person picks it from the menu, types it in project settings or an agent asks for it.
 */
export async function setCanvas(request: CanvasRequest): Promise<CanvasOutcome> {
  const store = useProjectStore.getState();
  if (!store.hasOpenProject) return { ok: false, message: "Open a project first." };
  const now = readCanvas();
  let size: CanvasSize | null;
  if ("width" in request) size = customCanvas(request.width, request.height);
  else size = canvasForRatio(request.ratio, now.size, now.original);
  if (!size) {
    return {
      ok: false,
      message: "ratio" in request && request.ratio === "original"
        ? "There is no first clip yet, so there is no original size. Add a clip first."
        : "That is not a size the canvas can be. Use whole numbers from 16 to 7680.",
    };
  }
  if (size.width === now.size.width && size.height === now.size.height) return { ok: true, size, ratio: now.ratio, changed: false };
  const result = await store.updateSettings({ width: size.width, height: size.height, canvasChosen: true });
  if (!result.success) return { ok: false, message: result.error?.message ?? "The canvas could not be changed." };
  const after = readCanvas();
  if (after.size.width !== size.width || after.size.height !== size.height) return { ok: false, message: "The canvas did not change." };
  return { ok: true, size, ratio: after.ratio, changed: true };
}

export { clampCanvas };
