/**
 * Style notes (prompt 21, part 3): what the person changed in their last cuts, one plain line per pattern ("You trim
 * the start of lines short"), so the next video is made their way without them saying it again.
 *
 * A pattern becomes a note when it is seen at least twice (two lines, or two videos), or at once when they say it out
 * loud in the chat ("always make it vertical"). At most 5 notes show, newest first; the person deletes any in Your
 * style, and a deleted pattern is not learned again. The agent reads them (its context and read_style) and the cut
 * builder uses the ones it can (pauses, words per caption). Kept in this browser only.
 */
import type { Project } from "@openreel/core";
import { PLAN_LINE_META_KEY } from "@openreel/core";
import { wasDeleted } from "./buddy/memory";
import { hashWord } from "./buddy/words";

export type NoteKind = "trim-start" | "trim-end" | "keep-pauses" | "broll-part" | "caption-words" | "taste" | "said";

export interface StyleNote {
  readonly id: string;
  readonly kind: NoteKind;
  readonly text: string;
  /** For the cut builder: the words per caption, or the part of a B-roll clip ("middle", "last"). */
  readonly value?: string | number;
  /** Times seen (lines or videos); a note shows from 2, or at once when said. */
  readonly seen: number;
  /** The projects it was seen in, so one video's re-export does not count twice. */
  readonly projects: readonly string[];
  readonly said?: boolean;
  readonly at: number;
}

interface Stored {
  notes: StyleNote[];
  /** Patterns the person deleted: never learned again. */
  dropped: string[];
}

const KEY = "cobble-style-notes";
export const MAX_NOTES = 5;
const listeners = new Set<() => void>();

function read(): Stored {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Stored> | null;
    return { notes: Array.isArray(value?.notes) ? value!.notes : [], dropped: Array.isArray(value?.dropped) ? value!.dropped : [] };
  } catch {
    return { notes: [], dropped: [] };
  }
}
function write(value: Stored): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* a nicety */ }
  for (const listener of listeners) listener();
}

export const subscribeStyleNotes = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const patternId = (kind: NoteKind, value?: string | number, text?: string) => kind === "said" ? `said:${(text ?? "").toLowerCase()}` : `${kind}:${value ?? ""}`;

/** What is kept of a deleted note: a pattern's id, or for words they said only a hash of them. */
const dropKey = (id: string) => (id.startsWith("said:") ? `said#${hashWord(id)}` : id);
const isDropped = (stored: Stored, id: string) => stored.dropped.includes(dropKey(id)) || stored.dropped.includes(id);

/** The notes that show: seen twice or said, newest first, at most 5. */
export function styleNotes(): StyleNote[] {
  return read().notes.filter((note) => note.said || note.seen >= 2).sort((a, b) => b.at - a.at).slice(0, MAX_NOTES);
}

/** Every note that shows, not only the newest 5 (What Cobble knows about you, prompt 26). */
export function allStyleNotes(): StyleNote[] {
  return read().notes.filter((note) => note.said || note.seen >= 2).sort((a, b) => b.at - a.at);
}

/** The person rewrote a note: it is now their own words. The old pattern is not learned again. */
export function editStyleNote(id: string, words: string, now = Date.now()): boolean {
  const stored = read();
  const note = stored.notes.find((item) => item.id === id);
  const text = words.trim().slice(0, 140);
  if (!note || !text) return false;
  const next: StyleNote = { id: patternId("said", undefined, text), kind: "said", text, said: true, seen: 1, projects: [], at: now };
  write({ notes: [...stored.notes.filter((item) => item.id !== id && item.id !== next.id), next], dropped: [...new Set([...stored.dropped, dropKey(id)])].filter((key) => key !== dropKey(next.id)) });
  return true;
}

/** Forget everything: every note goes, and what was said or seen so far is not learned again. */
export function forgetStyleNotes(): void {
  const stored = read();
  write({ notes: [], dropped: [...new Set([...stored.dropped.map(dropKey), ...stored.notes.map((note) => dropKey(note.id))])] });
}

/** Count one sighting of a pattern (`times` lines in one video count as that many). */
export function observe(kind: Exclude<NoteKind, "said">, text: string, projectId: string, times = 1, value?: string | number, now = Date.now()): void {
  const stored = read();
  const id = patternId(kind, value);
  if (isDropped(stored, id)) return;
  const existing = stored.notes.find((note) => note.id === id);
  if (existing?.projects.includes(projectId)) return;
  const note: StyleNote = existing
    ? { ...existing, text, seen: existing.seen + times, projects: [...existing.projects, projectId].slice(-20), at: now }
    : { id, kind, text, ...(value !== undefined ? { value } : {}), seen: times, projects: [projectId], at: now };
  write({ ...stored, notes: [...stored.notes.filter((item) => item.id !== id), note] });
}

/** "Always …" / "never …" said in the chat: a note at once, in their words. Returns the note, or null. */
export function noteSaid(message: string, now = Date.now()): StyleNote | null {
  const sentence = message.split(/(?<=[.!?])\s+|\n/).map((part) => part.trim()).find((part) => /\b(always|never|from now on|every time)\b/i.test(part));
  if (!sentence || sentence.length > 140) return null;
  const text = sentence.charAt(0).toUpperCase() + sentence.slice(1).replace(/[.!]*$/, ".");
  const stored = read();
  const id = patternId("said", undefined, text);
  if (isDropped(stored, id) || wasDeleted(text)) return null;
  const note: StyleNote = { id, kind: "said", text, said: true, seen: 1, projects: [], at: now };
  write({ ...stored, notes: [...stored.notes.filter((item) => item.id !== id), note] });
  return note;
}

/** "Always" after a correction: a note at once (prompt 31). `against`: the ones it contradicts, which go. */
export function addTasteNote(value: string, text: string, projectId: string, against: readonly string[] = [], now = Date.now()): StyleNote {
  const stored = read();
  const id = patternId("taste", value);
  const note: StyleNote = { id, kind: "taste", text, value, said: true, seen: 1, projects: [projectId], at: now };
  const gone = new Set([id, ...against.map((other) => patternId("taste", other))]);
  write({ notes: [...stored.notes.filter((item) => !gone.has(item.id)), note], dropped: stored.dropped.filter((key) => key !== dropKey(id)) });
  return note;
}
export const tasteNotes = (): StyleNote[] => read().notes.filter((note) => note.kind === "taste").sort((a, b) => a.at - b.at);

/** The person deleted a note in Your style: gone, and that pattern is not learned again. */
export function deleteStyleNote(id: string): void {
  const stored = read();
  write({ notes: stored.notes.filter((note) => note.id !== id), dropped: [...new Set([...stored.dropped, dropKey(id)])] });
}

/** For the agent: the notes as one paragraph, or "" with none. */
export function styleNotesContext(): string {
  const notes = styleNotes();
  return notes.length ? `What this person changed in their last cuts (their style notes; follow them unless they ask otherwise): ${notes.map((note) => note.text).join(" ")}` : "";
}

/** What the cut builder takes from the notes. */
export function buildPreferences(): { keepPauses: boolean; wordsPerCaption?: number } {
  const notes = styleNotes();
  const words = notes.find((note) => note.kind === "caption-words")?.value;
  return { keepPauses: notes.some((note) => note.kind === "keep-pauses"), ...(typeof words === "number" ? { wordsPerCaption: words } : {}) };
}

const LONGER = 0.4;

/**
 * What the person changed in this cut against what Cobble built, seen at export. Plain counts only; nothing about
 * what was said. Returns the patterns, for `learnFromExport` and tests.
 */
export function cutChanges(project: Project): Array<{ kind: Exclude<NoteKind, "said">; text: string; times: number; value?: string | number }> {
  const state = project.videoPlan;
  if (!state?.built) return [];
  const out: Array<{ kind: Exclude<NoteKind, "said">; text: string; times: number; value?: string | number }> = [];
  const clips = project.timeline.tracks.flatMap((track) => track.clips);
  let startTrims = 0;
  let endTrims = 0;
  for (const match of state.matches) {
    const speech = match.speech;
    if (!speech) continue;
    const mine = clips.filter((clip) => clip.metadata?.[PLAN_LINE_META_KEY] === match.lineId && clip.metadata?.planPart === "speech" && clip.mediaId === speech.mediaId);
    if (!mine.length) continue;
    const first = Math.min(...mine.map((clip) => clip.inPoint));
    const last = Math.max(...mine.map((clip) => clip.outPoint));
    if (first > speech.sourceIn + LONGER) startTrims += 1;
    if (last < speech.sourceOut - LONGER) endTrims += 1;
  }
  if (startTrims) out.push({ kind: "trim-start", text: "You trim the start of lines short.", times: startTrims });
  if (endTrims) out.push({ kind: "trim-end", text: "You end lines a little early.", times: endTrims });
  const keptPauses = state.autoChanges.filter((change) => change.kind === "pauses-cut" && change.status === "undone").length;
  if (keptPauses) out.push({ kind: "keep-pauses", text: "You keep your pauses in.", times: keptPauses });
  const parts = state.decisions.filter((decision) => decision.kind === "picture-longer" && decision.answeredBy === "person" && decision.answer && decision.answer !== "first");
  for (const answer of ["middle", "last"]) {
    const times = parts.filter((decision) => decision.answer === answer).length;
    if (times) out.push({ kind: "broll-part", text: answer === "middle" ? "You use the middle of a B-roll clip." : "You use the end of a B-roll clip.", times, value: answer });
  }
  const cues = project.timeline.subtitles ?? [];
  if (cues.length >= 4) {
    const words = Math.round(cues.reduce((n, cue) => n + cue.text.trim().split(/\s+/).length, 0) / cues.length);
    if (words !== 3 && words >= 1 && words <= 8) out.push({ kind: "caption-words", text: words === 1 ? "You like one word per caption." : `You like ${words} words per caption.`, times: 1, value: words });
  }
  return out;
}

/** An export finished: count what the person changed in this cut. */
export function learnFromExport(project: Project, now = Date.now()): void {
  for (const change of cutChanges(project)) observe(change.kind, change.text, project.id, change.times, change.value, now);
}
