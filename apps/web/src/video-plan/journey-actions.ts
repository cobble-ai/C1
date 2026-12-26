/** Starting and moving a video along its path: the actions Home, the script, Film and the end screen share. */
import { translateNow } from "@openreel/i18n/translate";
import { sensitiveKind } from "../services/buddy/sensitive";
import { noteScriptDone, noteStart } from "../services/journey";
import { useProjectStore } from "../stores/project-store";
import { createVideoProject } from "./new-video-actions";
import { isDefaultName, nameFromPlan, shortName } from "./video-name";

/** The names a new video starts with, before it has one of its own. */
export const DEFAULTS = () => [translateNow("Untitled video"), "Untitled video", translateNow("New video"), "New video", "New Project", "New Vertical Video", "New Horizontal Video", "New Square Video", "Untitled Project"];

/** A name for Home from their words, or "": health, money and the like don't go there by themselves. Someone's first name in a story they chose to film is fine. */
export function nameForHome(words: string): string {
  const name = shortName(words);
  const kind = sensitiveKind(name);
  return !kind || kind === "someone-else" ? name : "";
}

/** The story is told: until the plan has a better one, the video is called by their first words, not "Untitled video". */
export async function nameVideoFromStory(words: string): Promise<void> {
  const { project, hasOpenProject, renameProject } = useProjectStore.getState();
  const name = nameForHome(words);
  if (hasOpenProject && name && isDefaultName(project.name, DEFAULTS())) await renameProject(name).catch(() => undefined);
}

/** Leaving planning: a video still called "Untitled video" takes its name from the plan (its angle, else its hook). */
export async function nameVideoFromPlan(): Promise<void> {
  const { project, hasOpenProject, renameProject } = useProjectStore.getState();
  // The name it got from the story stays: it is in the person's words, and a video renamed under them halfway looked
  // like another video (prompt 29).
  if (!hasOpenProject || !isDefaultName(project.name, DEFAULTS())) return;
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
