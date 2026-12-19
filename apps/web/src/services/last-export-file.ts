/**
 * The file the last export saved, kept in memory for this tab so the end screen can play it. A download's bytes are
 * only here; after a reload the end screen says where the file went instead of playing it.
 */
/** Sent by the export runner, once per saved download. */
export const EXPORTED_FILE_EVENT = "cobble:exported-file";
export interface ExportedFileDetail {
  blob: Blob;
  name: string;
  /** Lets go of the file (a temporary copy) once something newer replaces it. */
  release?: () => void;
}

let last: (ExportedFileDetail & { url: string; at: number }) | null = null;
let installed = false;

export function installLastExportFile(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener(EXPORTED_FILE_EVENT, (event) => {
    const detail = (event as CustomEvent<ExportedFileDetail>).detail;
    if (!detail?.blob) return;
    if (last) {
      URL.revokeObjectURL(last.url);
      last.release?.();
    }
    last = { ...detail, url: URL.createObjectURL(detail.blob), at: Date.now() };
  });
}

/** The last saved file, if it was saved in this tab at or after `since`. */
export function lastExportFile(since = 0): { url: string; name: string; blob: Blob } | null {
  return last && last.at >= since - 5_000 ? { url: last.url, name: last.name, blob: last.blob } : null;
}
