export interface HistoryGroup {
  beginHistoryGroup(description?: string): void;
  endHistoryGroup(): void;
}

/**
 * One agent request is one undo step. Every action the request runs sits
 * inside a single history group, including when the request throws.
 */
export async function runAsOneUndoStep<T>(
  history: HistoryGroup,
  description: string,
  work: () => Promise<T>,
): Promise<T> {
  history.beginHistoryGroup(description);
  try {
    return await work();
  } finally {
    history.endHistoryGroup();
  }
}
