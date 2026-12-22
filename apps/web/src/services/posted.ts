/**
 * "I posted it" (prompt 21): the days a person marked a video as posted, from the end screen. Kept in this browser
 * only (`cobble-posted`), like the journey; Home's streak grid shows a posted day a little stronger than a made one.
 */
import { useSyncExternalStore } from "react";

export interface PostedMark {
  projectId: string;
  /** The local calendar day, YYYY-MM-DD. */
  day: string;
  /** When it was ticked. */
  at: number;
}

const KEY = "cobble-posted";
const LIMIT = 500;
const listeners = new Set<() => void>();

/** A time's local calendar day as YYYY-MM-DD. */
export function dayKey(at: number | Date): string {
  const date = at instanceof Date ? at : new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const isMark = (value: unknown): value is PostedMark => {
  const mark = value as Partial<PostedMark> | null;
  return Boolean(mark) && typeof mark!.projectId === "string" && typeof mark!.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(mark!.day) && typeof mark!.at === "number";
};

export function postedMarks(): PostedMark[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter(isMark) : [];
  } catch {
    return [];
  }
}

function write(marks: readonly PostedMark[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(marks.slice(-LIMIT))); } catch { /* a nicety; nothing breaks without it */ }
  for (const listener of listeners) listener();
}

export function isPosted(projectId: string, day: string, marks: readonly PostedMark[] = postedMarks()): boolean {
  return marks.some((mark) => mark.projectId === projectId && mark.day === day);
}

/** Ticks the day as posted for this project, or unticks it when it already is. Returns whether it is posted now. */
export function togglePosted(projectId: string, day: string, now = Date.now()): boolean {
  const marks = postedMarks();
  if (isPosted(projectId, day, marks)) {
    write(marks.filter((mark) => !(mark.projectId === projectId && mark.day === day)));
    return false;
  }
  write([...marks, { projectId, day, at: now }]);
  return true;
}

export function subscribePosted(listener: () => void): () => void {
  listeners.add(listener);
  const fromOtherTab = (event: StorageEvent) => { if (event.key === KEY) listener(); };
  window.addEventListener("storage", fromOtherTab);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", fromOtherTab);
  };
}

const snapshot = () => {
  try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; }
};

/** The posted marks, re-read whenever one is ticked or unticked. */
export function usePostedMarks(): PostedMark[] {
  return marksOf(useSyncExternalStore(subscribePosted, snapshot, snapshot));
}

/** Parsed once per stored value, so the hook returns the same array between writes. */
let cache: { raw: string; marks: PostedMark[] } | null = null;
function marksOf(raw: string): PostedMark[] {
  if (cache?.raw !== raw) cache = { raw, marks: postedMarks() };
  return cache.marks;
}
