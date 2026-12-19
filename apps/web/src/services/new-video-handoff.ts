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
