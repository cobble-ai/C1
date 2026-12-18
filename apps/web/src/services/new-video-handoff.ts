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
