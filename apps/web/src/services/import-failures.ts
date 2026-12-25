import { translateNow } from "@openreel/i18n/translate";
import { useNotificationStore } from "../stores/notification-store";
import { importProblem, importWords, isDiskFull } from "./plain-errors";
import { noteProblem } from "./problem-log";

export interface NotAdded { name: string; reason: string }

async function isGone(file: File): Promise<boolean> {
  try {
    await (file.size > 0 ? file.slice(0, 16) : file).arrayBuffer();
    return false;
  } catch (error) {
    return importProblem(error) === "gone";
  }
}

/** One file that did not come in. Also kept, by its kind only, for "Something wrong?". */
export async function notAdded(file: File, error: unknown): Promise<NotAdded> {
  let kind = importProblem(error, file);
  // A file whose drive was pulled out looks empty or broken: only reading it again tells.
  if ((kind === "empty" || kind === "broken") && (await isGone(file))) kind = "gone";
  noteProblem(`import-${kind}`);
  return { name: file.name, reason: importWords(kind) };
}

/** Says which files did not come in, and why. One message for the whole batch, long enough to read. */
export function tellNotAdded(files: readonly NotAdded[]): void {
  if (!files.length) return;
  const { addNotification } = useNotificationStore.getState();
  if (files.length === 1) {
    addNotification({ type: "error", noted: true, title: translateNow("{name} wasn't added", { name: files[0].name }), message: files[0].reason, duration: 12_000 });
    return;
  }
  const shown = files.slice(0, 3).map((file) => `${file.name}: ${file.reason}`);
  if (files.length > 3) shown.push(translateNow("And {count} more.", { count: files.length - 3 }));
  addNotification({ type: "error", noted: true, title: translateNow("{count} files weren't added", { count: files.length }), message: shown.join("\n"), duration: 20_000 });
}

let fullNote: string | null = null;

/** A clip is in the project but could not be kept in this browser, so a reload would lose it. */
export function tellNotKept(error: unknown, name: string): void {
  const { addNotification, notifications } = useNotificationStore.getState();
  noteProblem(isDiskFull(error) ? "disk-full" : "not-kept");
  if (!isDiskFull(error)) {
    addNotification({ type: "warning", noted: true, title: translateNow("{name} couldn't be saved in this browser", { name }), message: translateNow("Keep the original file. After a reload, link it again."), duration: 12_000 });
    return;
  }
  // Said once for all the clips it is true of, and it stays until it is closed.
  if (fullNote && notifications.some((note) => note.id === fullNote)) return;
  fullNote = addNotification({ type: "warning", noted: true, title: translateNow("The disk is full"), message: translateNow("New clips aren't saved here. Keep the original files, free some space, and don't close this tab."), duration: 0 });
}
