import type { Project } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { autoSaveManager, type AutoSaveMetadata } from "./auto-save";
import { deleteMediaBlob, loadProjectMedia, saveMediaBlob } from "./media-storage";
import { deleteVersions, listVersions } from "./project-versions";
import { forgetJourney } from "./journey";

/** The projects kept in this browser. Each one is its newest automatic save. */
export interface SavedProject {
  id: string;
  /** The save to open. */
  saveId: string;
  name: string;
  editedAt: number;
  thumbnailUrl?: string;
  duration?: number;
  /** Lines in its video plan, when the newest save says (absent for saves made before it was recorded). */
  planLines?: number;
  /** Media items in its library, when the newest save says. */
  clipCount?: number;
  /** Plan lines with a clip, clips tagged with a plan line, and clips on the timeline (saves from prompt 13 on). */
  matched?: number;
  tagged?: number;
  timelineClips?: number;
  /** The brief's format, when the newest save says (prompt 21). */
  format?: string;
  /** Its hook, or what they said it is about (prompt 30). */
  words?: string;
}

/** One entry per project, newest first. The picture may come from an older save when the newest has none. */
export function groupSaves(saves: readonly AutoSaveMetadata[]): SavedProject[] {
  const projects = new Map<string, SavedProject>();
  for (const save of [...saves].sort((a, b) => b.timestamp - a.timestamp)) {
    const known = projects.get(save.projectId);
    if (!known) {
      projects.set(save.projectId, {
        id: save.projectId,
        saveId: save.id,
        name: save.projectName,
        editedAt: save.timestamp,
        thumbnailUrl: save.preview?.thumbnailUrl,
        duration: save.preview?.duration,
        ...(save.plan ? { planLines: save.plan.lines, clipCount: save.plan.clips, matched: save.plan.matched, tagged: save.plan.tagged, timelineClips: save.plan.timelineClips, ...(save.plan.format ? { format: save.plan.format } : {}), ...(save.plan.words ? { words: save.plan.words } : {}) } : {}),
      });
    } else known.thumbnailUrl ??= save.preview?.thumbnailUrl;
  }
  return [...projects.values()];
}

export async function listProjects(): Promise<SavedProject[]> {
  return groupSaves(await autoSaveManager.checkForRecovery());
}

const isOpen = (id: string) => {
  const { hasOpenProject, project } = useProjectStore.getState();
  return hasOpenProject && project.id === id;
};

export async function renameProject(project: SavedProject, name: string): Promise<void> {
  const clean = name.trim();
  if (!clean) throw new Error("A project needs a name.");
  if (isOpen(project.id)) {
    const result = await useProjectStore.getState().renameProject(clean);
    if (!result.success) throw new Error(result.error?.message ?? "The project was not renamed.");
    await useProjectStore.getState().forceSave();
    return;
  }
  const record = await autoSaveManager.latestRecord(project.id);
  if (!record) throw new Error("That project is no longer saved in this browser.");
  const saved = { ...(JSON.parse(record.data) as Project), name: clean };
  // A new name is not an edit, so the project keeps its place in the list.
  await autoSaveManager.replaceSaves(project.id, clean, JSON.stringify(saved), project.editedAt, record.preview, record.plan);
}

/** A copy that shares nothing with the original: its own id, and its own copy of every media file. */
export async function duplicateProject(project: SavedProject): Promise<string> {
  if (isOpen(project.id)) await useProjectStore.getState().forceSave();
  const record = await autoSaveManager.latestRecord(project.id);
  if (!record) throw new Error("That project is no longer saved in this browser.");
  const id = crypto.randomUUID();
  const name = `${record.name} copy`;
  const media = await loadProjectMedia(project.id);
  const ids = new Map(media.map((item) => [item.id, crypto.randomUUID() as string]));
  let data = record.data.split(project.id).join(id);
  for (const [from, to] of ids) data = data.split(from).join(to);
  const copy = { ...(JSON.parse(data) as Project), id, name, modifiedAt: Date.now() };
  const written: string[] = [];
  try {
    for (const item of media) {
      if (!item.blob) continue;
      const mediaId = ids.get(item.id)!;
      written.push(mediaId);
      await saveMediaBlob(id, mediaId, item.blob, item.metadata);
    }
    await autoSaveManager.replaceSaves(id, name, JSON.stringify(copy), Date.now(), record.preview, record.plan);
  } catch (error) {
    await Promise.all(written.map((mediaId) => deleteMediaBlob(mediaId).catch(() => undefined)));
    throw error;
  }
  return id;
}

/** Remove a project, its media and its snapshots from this browser. The original files on disk are not touched. */
export async function deleteProject(project: SavedProject): Promise<void> {
  if (isOpen(project.id)) throw new Error("That project is open. Open another one first.");
  await autoSaveManager.clearProjectSaves(project.id);
  for (const item of await loadProjectMedia(project.id)) await deleteMediaBlob(item.id);
  await deleteVersions((await listVersions(project.id)).map((version) => version.id)).catch(() => undefined);
  forgetOpened(project.id);
  forgetJourney(project.id);
}

const OPENED_KEY = "cobble-projects-opened";
const OPENED_LIMIT = 100;

/** When each project was last opened from the projects page, by id. Kept in this browser only. */
export function openedTimes(): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(OPENED_KEY) ?? "{}") as unknown;
    if (!value || typeof value !== "object") return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])));
  } catch {
    return {};
  }
}

export function noteOpened(id: string, at = Date.now()): void {
  const entries = Object.entries({ ...openedTimes(), [id]: at }).sort((a, b) => b[1] - a[1]).slice(0, OPENED_LIMIT);
  try { localStorage.setItem(OPENED_KEY, JSON.stringify(Object.fromEntries(entries))); } catch { /* the list still shows when it was edited */ }
}

export function forgetOpened(id: string): void {
  const { [id]: _gone, ...rest } = openedTimes();
  try { localStorage.setItem(OPENED_KEY, JSON.stringify(rest)); } catch { /* nothing to do */ }
}

/** A project with a plan written and no clips yet: Home offers "Add clips" for it. */
export const needsClips = (project: Pick<SavedProject, "planLines" | "clipCount">): boolean => (project.planLines ?? 0) > 0 && project.clipCount === 0;
