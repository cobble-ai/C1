/**
 * What Cobble knows about you (prompt 26, part 1). Kept in this browser only, next to the projects ("cobble-memory"),
 * and sent only to the person's own agent.
 *
 *   life         something they said about themselves, with the chat and the date
 *   preference   how they want things, said in a chat or by "Not for me"
 *   video        a video they made, read from the project each time (never copied); they can edit or hide its line
 *
 * Style notes (prompt 21) and saved creators keep their own stores and show in the same list (knows.ts).
 *
 * Only what they said: `remember` (agent-bridge/buddy-tools.ts) checks a line against their own words before it gets
 * here. A deleted line leaves only hashed words, enough to recognise it and refuse it, not to read it.
 */
import { useSyncExternalStore } from "react";
import { contentWords, hashWord, isNonAnswer, overlap, overlapOf } from "./words";

export type MemoryKind = "life" | "preference";

export interface MemoryFrom {
  /** The chat's video, or Home (a tiny question's answer, "Not for me"). */
  where: "chat" | "answer" | "idea" | "you";
  projectId?: string;
  project?: string;
  runId?: string;
}

export interface MemoryLine {
  id: string;
  kind: MemoryKind;
  /** In the second person: "You left your job in March". */
  text: string;
  /** Their words, exactly. */
  said: string;
  /** The tiny question it answers, when it was one. */
  question?: string;
  from: MemoryFrom;
  at: number;
  editedAt?: number;
}

export interface VideoNote {
  text?: string;
  hidden?: boolean;
}

interface Stored {
  lines: MemoryLine[];
  /** Each deleted line as hashed words. */
  gone: number[][];
  videos: Record<string, VideoNote>;
}

const KEY = "cobble-memory";
export const MAX_LINES = 200;
/** This much of a deleted line's words in a new one, and it is the same line. */
const SAME = 0.6;
const ALREADY = 0.85;
const EMPTY: Stored = { lines: [], gone: [], videos: {} };
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Stored } | null = null;

/**
 * "Is there someone you could make something for? Not right now" was once kept as a fact (Peter, 25 Dec). A line whose
 * answer says nothing is left out wherever it came from, and is gone for good the next time it is read.
 */
const saysSomething = (line: MemoryLine): boolean => typeof line?.text === "string" && (line.from?.where !== "answer" || !isNonAnswer(line.said || line.text.replace(/^.*\?\s*/, "")));

function read(): Stored {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { return EMPTY; }
  if (cache && cache.raw === raw) return cache.value;
  let value = EMPTY;
  try {
    const stored = JSON.parse(raw ?? "null") as Partial<Stored> | null;
    if (stored) value = { lines: Array.isArray(stored.lines) ? stored.lines.filter(saysSomething) : [], gone: Array.isArray(stored.gone) ? stored.gone : [], videos: stored.videos && typeof stored.videos === "object" ? stored.videos : {} };
    // Cleaned for good now, not with some later write.
    if (stored && value.lines.length < (stored.lines?.length ?? 0)) { raw = JSON.stringify(value); localStorage.setItem(KEY, raw); }
  } catch { /* unreadable: nothing is known */ }
  cache = { raw, value };
  return value;
}
function write(value: Stored): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* nothing is kept without storage */ }
  cache = null;
  for (const listener of [...listeners]) listener();
}

export const subscribeMemory = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useMemory = (): Stored => useSyncExternalStore(subscribeMemory, read, read);

/** Newest first. */
export const memoryLines = (): MemoryLine[] => [...read().lines].sort((a, b) => b.at - a.at);
export const memoryLine = (id: string): MemoryLine | undefined => read().lines.find((line) => line.id === id);
export const videoNotes = (): Record<string, VideoNote> => read().videos;

const hashes = (text: string) => [...new Set(contentWords(text).map(hashWord))];
/** True when the person deleted this line, or one that says the same. */
export function wasDeleted(text: string): boolean {
  const mine = new Set(hashes(text));
  return read().gone.some((gone) => overlapOf(mine, new Set(gone)) >= SAME);
}

export type Saved = { line: MemoryLine } | { error: "deleted" | "known" | "empty"; line?: MemoryLine };

const tidy = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "").slice(0, 200);
  return line.charAt(0).toUpperCase() + line.slice(1);
};

/** Save one line. `again`: they said "remember that", so a line they once deleted may come back, by their word. */
export function saveLine(input: { kind: MemoryKind; text: string; said: string; from: MemoryFrom; question?: string }, options: { again?: boolean; now?: number } = {}): Saved {
  const text = tidy(input.text);
  // "Skip", "not right now" and an empty answer say nothing about them (the last check, whoever calls it).
  if (!text || (input.kind === "life" && isNonAnswer(input.said))) return { error: "empty" };
  const stored = read();
  const known = stored.lines.find((line) => line.kind === input.kind && overlap(line.text, text) >= ALREADY && contentWords(line.text).length >= contentWords(text).length);
  if (known) return { error: "known", line: known };
  if (!options.again && (wasDeleted(text) || wasDeleted(input.said))) return { error: "deleted" };
  const at = options.now ?? Date.now();
  const line: MemoryLine = { id: `m-${at.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, kind: input.kind, text, said: input.said.trim().slice(0, 300), ...(input.question ? { question: input.question } : {}), from: input.from, at };
  const mine = new Set(hashes(text));
  write({ ...stored, lines: [...stored.lines, line].slice(-MAX_LINES), gone: options.again ? stored.gone.filter((gone) => overlapOf(mine, new Set(gone)) < SAME) : stored.gone });
  return { line };
}

export function editLine(id: string, text: string, now = Date.now()): boolean {
  const next = tidy(text);
  const stored = read();
  if (!next || !stored.lines.some((line) => line.id === id)) return false;
  // Their own edit: what they wrote is now what they said.
  write({ ...stored, lines: stored.lines.map((line) => (line.id === id ? { ...line, text: next, said: next, editedAt: now } : line)) });
  return true;
}

const goneOf = (line: MemoryLine): number[][] => [hashes(line.text), hashes(line.said)].filter((words) => words.length > 0);
/** Delete a line for good: gone from the next run, and not learned again. */
export function deleteLine(id: string): boolean {
  const stored = read();
  const line = stored.lines.find((item) => item.id === id);
  if (!line) return false;
  write({ ...stored, lines: stored.lines.filter((item) => item.id !== id), gone: [...stored.gone, ...goneOf(line)].slice(-1000) });
  return true;
}

/** Undo a delete, while the list is still open: the line is back and may be learned again. */
export function restoreLine(line: MemoryLine): void {
  const stored = read();
  const back = goneOf(line).map((words) => words.join());
  if (!stored.lines.some((item) => item.id === line.id)) write({ ...stored, lines: [...stored.lines, line], gone: stored.gone.filter((words) => !back.includes(words.join())) });
}

/** A video's line: edit its words, or leave it out. The project itself is not touched. */
export function noteVideo(projectId: string, note: VideoNote): void {
  const stored = read();
  write({ ...stored, videos: { ...stored.videos, [projectId]: { ...stored.videos[projectId], ...note } } });
}

/** Forget everything here; `videos` are the ones known now, which stay out. What was deleted stays deleted. */
export function forgetMemory(videos: readonly string[] = []): void {
  const stored = read();
  write({
    lines: [],
    gone: [...stored.gone, ...stored.lines.flatMap(goneOf)].slice(-1000),
    videos: Object.fromEntries([...new Set([...Object.keys(stored.videos), ...videos])].map((id) => [id, { hidden: true }])),
  });
}
