import type { Project } from "@openreel/core";

/** Told each time the editor opens a project: a new one, or a saved one. Kept apart so the project store needs no import of what listens. */
type Listener = (project: Project) => void;
const listeners = new Set<Listener>();

export function onProjectOpened(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function projectOpened(project: Project): void {
  for (const listener of listeners) listener(project);
}
