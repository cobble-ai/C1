/**
 * An export of the open video finished. It is written into the video's journey (Home then marks it Exported), and a
 * video on the path (one with a plan, or started from Plan a video, I've filmed it or the sample) goes to its end
 * screen. A blank editor's export stays in the editor, as before.
 */
import { useProjectStore } from "../stores/project-store";
import { journeyOf, noteExport } from "./journey";
import { rememberCanvas } from "./last-canvas";
import { learnFromExport } from "./style-notes";
import { showsPath } from "../video-plan/project-stage";
import { projectFacts } from "../video-plan/stage-facts";

export function exportFinished(file: string, delivery: "download" | "file"): void {
  const { project, hasOpenProject } = useProjectStore.getState();
  if (!hasOpenProject) return;
  noteExport(project.id, { at: Date.now(), file, delivery, seconds: project.timeline?.duration ?? 0 });
  learnFromExport(project);
  rememberCanvas({ width: project.settings.width, height: project.settings.height, frameRate: project.settings.frameRate });
  if (!showsPath(projectFacts(project, journeyOf(project.id)))) return;
  window.location.hash = `#/project/${encodeURIComponent(project.id)}/done`;
}
