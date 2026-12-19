/** Starting and moving a video along its path: the actions Home, the script, Film and the end screen share. */
import { translateNow } from "@openreel/i18n/translate";
import { noteScriptDone, noteStart } from "../services/journey";
import { useProjectStore } from "../stores/project-store";
import { createVideoProject } from "./new-video-actions";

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

/** Film is done: add the clips to this project in New video. */
export function goAddClips(projectId: string): void {
  noteScriptDone(projectId);
  window.location.hash = `#/new-video?projectId=${encodeURIComponent(projectId)}`;
}
