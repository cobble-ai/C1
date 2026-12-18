import type { StoreApi } from "zustand";
import type { ActionResult } from "@openreel/core";
import type { ProjectState } from "../project-store";
import { canvasForClip, clipPictureSize, timelineHasNoClips } from "../../services/canvas";

type Get = StoreApi<ProjectState>["getState"];

/**
 * The canvas follows the first clip added to an empty project: its orientation and size, long side capped at 4K.
 * The clip and the canvas change are one undo step. Every way of adding a clip (a drag, a menu, an agent) goes through
 * the wrapped store functions, so they all do the same. Audio, or a clip that is not first, leaves the canvas alone.
 */
export function followFirstClip<Args extends unknown[]>(
  get: Get,
  mediaIdOf: (args: Args) => string,
  run: (...args: Args) => Promise<ActionResult>,
): (...args: Args) => Promise<ActionResult> {
  return async (...args: Args) => {
    const before = get();
    const { project } = before;
    const picture = timelineHasNoClips(project) && !project.settings.canvasChosen
      ? clipPictureSize(project.mediaLibrary.items.find((item) => item.id === mediaIdOf(args)))
      : null;
    const size = picture ? canvasForClip(picture.width, picture.height) : null;
    if (!size || (size.width === project.settings.width && size.height === project.settings.height)) return run(...args);
    get().beginHistoryGroup("Add first clip");
    try {
      const result = await run(...args);
      const now = get();
      if (result.success && now.project.id === project.id && now.actionExecutor === before.actionExecutor) {
        await now.updateSettings(size);
      }
      return result;
    } finally {
      get().endHistoryGroup();
    }
  };
}
