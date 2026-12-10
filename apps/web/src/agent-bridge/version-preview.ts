import { useEngineStore } from "../stores/engine-store";
import { prepareOverlay } from "./overlay-renderer";
import { projectOfVersion, withSpeedsOf } from "./version-timeline";

/** How much of a cut a card shows, and how smoothly. */
export const OPENING_SECONDS = 3;
export const OPENING_FPS = 10;

/**
 * Draw the first seconds of a version, small, off screen, with the same engine
 * as the preview. Frames arrive one at a time through `onFrame`, so the card can
 * start playing before the last one is drawn.
 */
export async function drawOpening(versionId: string, onFrame: (frame: ImageBitmap, index: number) => void, signal: AbortSignal, height = 480): Promise<void> {
  const engine = useEngineStore.getState().getVideoEngine();
  if (!engine) throw new Error("The picture is not ready yet.");
  const project = projectOfVersion(versionId);
  const { width: fullWidth, height: fullHeight } = project.settings;
  const scale = Math.min(1, height / fullHeight);
  const length = Math.min(OPENING_SECONDS, project.timeline.duration || OPENING_SECONDS);
  for (const overlay of project.codeOverlays ?? []) {
    if (overlay.start < length) await prepareOverlay(overlay, project);
  }
  const count = Math.max(1, Math.floor(length * OPENING_FPS));
  for (let index = 0; index < count; index += 1) {
    if (signal.aborted) return;
    // The speeds are set per frame, so a card being drawn never holds up the editor.
    const frame = await withSpeedsOf(project, () => engine.renderFrame(project, index / OPENING_FPS, fullWidth, fullHeight));
    const small = await createImageBitmap(frame.image, { resizeWidth: Math.max(2, Math.round(fullWidth * scale)), resizeHeight: Math.max(2, Math.round(fullHeight * scale)), resizeQuality: "medium" });
    frame.image.close();
    if (signal.aborted) {
      small.close();
      return;
    }
    onFrame(small, index);
  }
}
