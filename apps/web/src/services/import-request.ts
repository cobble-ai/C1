import { notAdded, tellNotAdded, type NotAdded } from "./import-failures";
import { useProjectStore } from "../stores/project-store";

/**
 * Bring files into the project's media from outside the Media panel (the chat's
 * attach button). The Media panel takes them when it is open, so they go
 * through its import (progress, captions, CinemaDNG, the queue); otherwise each
 * file is imported here, one after another.
 */
export const IMPORT_REQUEST = "cobble:import-files";

export interface ImportRequestDetail {
  files: readonly File[];
  /** Set by the panel that took the files. */
  taken: boolean;
}

export async function requestMediaImport(files: readonly File[]): Promise<void> {
  if (!files.length) return;
  const detail: ImportRequestDetail = { files, taken: false };
  window.dispatchEvent(new CustomEvent<ImportRequestDetail>(IMPORT_REQUEST, { detail }));
  if (detail.taken) return;
  const failed: NotAdded[] = [];
  for (const file of files) {
    try {
      const result = await useProjectStore.getState().importMedia(file);
      if (!result.success) failed.push(await notAdded(file, result.error?.message));
    } catch (error) {
      console.error("Import failed:", error);
      failed.push(await notAdded(file, error));
    }
  }
  tellNotAdded(failed);
}

/** For the Media panel: take every request while it is mounted. */
export function onImportRequest(take: (files: readonly File[]) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<ImportRequestDetail>).detail;
    if (!detail || detail.taken) return;
    detail.taken = true;
    take(detail.files);
  };
  window.addEventListener(IMPORT_REQUEST, listener);
  return () => window.removeEventListener(IMPORT_REQUEST, listener);
}
