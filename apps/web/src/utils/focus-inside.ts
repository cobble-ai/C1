import type { MouseEvent } from "react";

/** A press anywhere in a box you type in puts the keys in it, not only a press on the words. Its buttons keep theirs. */
export function focusInside(event: MouseEvent<HTMLElement>): void {
  if ((event.target as Element).closest("button, a, input, textarea, select, label, summary, [role=menu], [role=listbox], [contenteditable]")) return;
  const input = event.currentTarget.querySelector<HTMLTextAreaElement>("textarea");
  if (!input || input.disabled) return;
  event.preventDefault();
  input.focus();
}
