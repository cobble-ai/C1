import type { Project } from "../types/project";

/**
 * Draws the project's code overlays onto a finished frame. The web app
 * registers the painter (it renders overlay code in its sandbox); the video
 * engine calls it for every frame it composes, so the preview, playback and
 * export all draw overlays through this one path.
 */
export type OverlayPainter = (
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  project: Project,
  time: number,
  width: number,
  height: number,
) => Promise<void> | void;

let painter: OverlayPainter | null = null;

export function setOverlayPainter(next: OverlayPainter | null): void {
  painter = next;
}

export async function paintCodeOverlays(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  project: Project,
  time: number,
  width: number,
  height: number,
): Promise<void> {
  if (!painter || !project.codeOverlays?.length) return;
  await painter(ctx, project, time, width, height);
}
