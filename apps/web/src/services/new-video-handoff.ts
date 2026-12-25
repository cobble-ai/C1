/**
 * Footage dropped on Home, waiting for the New video screen to take it. Files cannot travel in a URL, so Home leaves
 * them here and opens the screen, which takes them (once) when it appears.
 */
let waiting: File[] = [];

export function leaveClipsForNewVideo(files: readonly File[]): void {
  waiting = [...waiting, ...files];
}

/** What Home left, emptied: a second call gets nothing. */
export function takeClipsForNewVideo(): File[] {
  const files = waiting;
  waiting = [];
  return files;
}

/** A plan to paste, left by the sample shoot for the New video screen (taken once). */
let waitingPlan = "";

export function leavePlanTextForNewVideo(text: string): void {
  waitingPlan = text;
}

/** Read without clearing (a state initialiser may run twice); clear it with forgetPlanTextForNewVideo once shown. */
export function peekPlanTextForNewVideo(): string {
  return waitingPlan;
}

export function forgetPlanTextForNewVideo(): void {
  waitingPlan = "";
}

/**
 * A video still on the Clips screen (prompt 29): closing the tab halfway lost the pasted script, and Home then led to an
 * empty plan. The script is kept on this computer, by video, until the person goes on from that screen.
 */
const UNFINISHED = "cobble.unfinished-videos";
const MOST = 10;
type Unfinished = Array<{ id: string; text: string }>;
function unfinishedList(): Unfinished {
  try {
    const list = JSON.parse(localStorage.getItem(UNFINISHED) ?? "[]") as Unfinished;
    return Array.isArray(list) ? list.filter((item) => item && typeof item.id === "string" && typeof item.text === "string") : [];
  } catch {
    return [];
  }
}
function saveUnfinished(list: Unfinished): void {
  try {
    if (list.length) localStorage.setItem(UNFINISHED, JSON.stringify(list.slice(-MOST)));
    else localStorage.removeItem(UNFINISHED);
  } catch {
    // Nowhere to keep it: the screen still works.
  }
}

export const unfinishedVideo = (projectId: string | undefined): { text: string } | undefined => unfinishedList().find((item) => item.id === projectId);
export function keepUnfinished(projectId: string, text: string): void {
  saveUnfinished([...unfinishedList().filter((item) => item.id !== projectId), { id: projectId, text }]);
}
export function finishedClips(projectId: string): void {
  const list = unfinishedList();
  if (list.some((item) => item.id === projectId)) saveUnfinished(list.filter((item) => item.id !== projectId));
}
