/** The timeline order of clip ids. A non-reorder edit may drop or add ids. It may not swap the ones that remain. */

export function clipIdsInOrder(clips: readonly { id: string; startTime: number }[]): string[] {
  return [...clips].sort((a, b) => a.startTime - b.startTime).map((clip) => clip.id);
}

export function orderKept(before: readonly string[], after: readonly string[]): boolean {
  let cursor = 0;
  for (const id of after) {
    const at = before.indexOf(id, cursor);
    if (at === -1) {
      if (before.includes(id)) return false;
      continue;
    }
    cursor = at + 1;
  }
  return true;
}
