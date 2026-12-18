import type { Project, Track } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";

/**
 * A new project starts with only "Main". Tests written against the five
 * editing tracks a project used to start with (and that projects saved before
 * still have) get them back with this: Titles and B-roll above Main, Dialogue
 * and Music below, as a saved project has them.
 */
const track = (id: string, name: string, type: Track["type"], role: NonNullable<Track["role"]>): Track => ({
  id, name, type, role, mode: "standard", clips: [], transitions: [], locked: false, hidden: false, muted: false, solo: false,
});

export function withEditingTracks(project: Project): Project {
  const tracks = project.timeline.tracks;
  const has = (name: string) => tracks.some((item) => item.name === name);
  const main = tracks.findIndex((item) => item.name === "Main");
  const above = [!has("Titles") && track(`titles-${project.id}`, "Titles", "text", "general"), !has("B-roll") && track(`broll-${project.id}`, "B-roll", "video", "general")].filter(Boolean) as Track[];
  const below = [!has("Dialogue") && track(`dialogue-${project.id}`, "Dialogue", "audio", "dialogue"), !has("Music") && track(`music-${project.id}`, "Music", "audio", "music")].filter(Boolean) as Track[];
  const at = main === -1 ? 0 : main;
  const next = [...tracks.slice(0, at), ...above, ...tracks.slice(at), ...below];
  return { ...project, timeline: { ...project.timeline, tracks: next } };
}

/** The same, on the project open in the store (outside the undo history, like a project that was opened). */
export function addEditingTracks(): void {
  useProjectStore.setState((state) => ({ project: withEditingTracks(state.project) }));
}
