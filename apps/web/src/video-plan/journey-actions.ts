/** Starting and moving a video along its path: the actions Home, the script, Film and the end screen share. */
import { translateNow } from "@openreel/i18n/translate";
import { noteScriptDone, noteStart } from "../services/journey";
import { useProjectStore } from "../stores/project-store";
import { createVideoProject } from "./new-video-actions";
import { isDefaultName, nameFromPlan } from "./video-name";

/** Leaving planning: a video still called "Untitled video" takes its name from the plan (its angle, else its hook). */
export async function nameVideoFromPlan(): Promise<void> {
  const { project, hasOpenProject, renameProject } = useProjectStore.getState();
  if (!hasOpenProject || !isDefaultName(project.name, [translateNow("Untitled video"), "Untitled video", "New video"])) return;
  const name = nameFromPlan(project.videoPlan?.plan);
  if (name) await renameProject(name).catch(() => undefined);
}

/** "Plan a video" (and "Plan your next video"): a new plan-first project, on its script screen. The style is the one in use. */
export async function startPlanVideo(): Promise<string> {
  const id = await createVideoProject(translateNow("Untitled video"));
  noteStart(id, "plan");
  await useProjectStore.getState().forceSave().catch(() => undefined);
  window.location.hash = `#/project/${encodeURIComponent(id)}/script`;
  return id;
}

/** The script is ready: on to Film. */
export function goFilm(projectId: string): void {
  noteScriptDone(projectId);
  window.location.hash = `#/project/${encodeURIComponent(projectId)}/film`;
}

/** Film is done: add the clips to this project in New video. The video gets its name from the plan on the way. */
export function goAddClips(projectId: string): void {
  noteScriptDone(projectId);
  void nameVideoFromPlan().finally(() => {
    window.location.hash = `#/new-video?projectId=${encodeURIComponent(projectId)}`;
  });
}
