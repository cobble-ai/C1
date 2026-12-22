/**
 * The journey of each video through Cobble, kept in this browser next to the projects: how it started (Plan a video,
 * I've filmed it, a blank editor, the sample shoot), when the script was done, when New video was first opened, and
 * each export. Also "my numbers": the optional answer after an export, with the video's length and the time from New
 * video to export as measured here. Nothing leaves this browser unless the person exports the numbers themselves.
 */

export type JourneyStart = "plan" | "filmed" | "blank" | "sample";

export interface ExportRecord {
  at: number;
  /** The file's name (download) or full path (desktop). */
  file: string;
  delivery: "download" | "file";
  /** Length of the exported video, in seconds. */
  seconds: number;
}

export interface Journey {
  start?: JourneyStart;
  /** The person left the script for Film ("I'm ready to film"). */
  scriptDoneAt?: number;
  /** New video was first opened for this project (or the project was made there). */
  newVideoAt?: number;
  /** The newest export first. */
  exports?: ExportRecord[];
}

export type Speed = "much-faster" | "a-bit-faster" | "about-the-same" | "slower";
export const SPEEDS: readonly Speed[] = ["much-faster", "a-bit-faster", "about-the-same", "slower"];

/** The answer to "Was this one faster than the last?" (asked from the second video on, prompt 21). */
export type VsLast = "faster" | "about-the-same" | "slower";
export const VS_LAST: readonly VsLast[] = ["faster", "about-the-same", "slower"];

/**
 * One answer after an export: "Compared with how you usually make a video, this was…" (`answer`, the first video) or
 * "Was this one faster than the last?" (`vsLast`, from the second video on). Entries saved before prompt 21 have only
 * `answer`; an entry has at least one of the two.
 */
export interface NumberEntry {
  /** ISO date and time of the answer. */
  date: string;
  projectId: string;
  /** Length of the exported video. */
  videoSeconds: number;
  /** From New video to the export finishing, measured by the app; null when New video was never opened. */
  minutesNewVideoToExport: number | null;
  answer?: Speed;
  vsLast?: VsLast;
}

const JOURNEY_KEY = "cobble-journey";
const NUMBERS_KEY = "cobble-numbers";
const LIMIT = 200;
const listeners = new Set<() => void>();

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* the journey is a nicety; nothing breaks without it */ }
  for (const listener of listeners) listener();
}

export function allJourneys(): Record<string, Journey> {
  return read<Record<string, Journey>>(JOURNEY_KEY, {});
}

export function journeyOf(projectId: string | undefined): Journey {
  return projectId ? allJourneys()[projectId] ?? {} : {};
}

export function updateJourney(projectId: string, change: (journey: Journey) => Journey): void {
  const all = allJourneys();
  const entries = Object.entries({ ...all, [projectId]: change(all[projectId] ?? {}) });
  write(JOURNEY_KEY, Object.fromEntries(entries.slice(-LIMIT)));
}

/** How the video started. Set once: a later screen never changes it. */
export function noteStart(projectId: string, start: JourneyStart): void {
  updateJourney(projectId, (journey) => (journey.start ? journey : { ...journey, start }));
}

export function noteScriptDone(projectId: string, at = Date.now()): void {
  updateJourney(projectId, (journey) => ({ ...journey, scriptDoneAt: journey.scriptDoneAt ?? at }));
}

export function noteNewVideo(projectId: string, at = Date.now()): void {
  updateJourney(projectId, (journey) => ({ ...journey, newVideoAt: journey.newVideoAt ?? at }));
}

export function noteExport(projectId: string, record: ExportRecord): void {
  updateJourney(projectId, (journey) => ({ ...journey, exports: [record, ...(journey.exports ?? [])].slice(0, 20) }));
}

export function lastExport(projectId: string | undefined): ExportRecord | undefined {
  return journeyOf(projectId).exports?.[0];
}

export function forgetJourney(projectId: string): void {
  const { [projectId]: _gone, ...rest } = allJourneys();
  write(JOURNEY_KEY, rest);
}

export function subscribeJourney(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function myNumbers(): NumberEntry[] {
  const value = read<unknown>(NUMBERS_KEY, []);
  return Array.isArray(value) ? (value as NumberEntry[]) : [];
}

/** Saves the answer for this export (one entry per project export; answering again replaces it). */
export function saveNumber(projectId: string, answer: Speed, now = Date.now()): NumberEntry {
  return saveEntry(projectId, { answer }, now);
}

/** Saves "Was this one faster than the last?" for this export, in the same entry as any other answer to it. */
export function saveVsLast(projectId: string, vsLast: VsLast, now = Date.now()): NumberEntry {
  return saveEntry(projectId, { vsLast }, now);
}

function saveEntry(projectId: string, answers: Pick<NumberEntry, "answer" | "vsLast">, now: number): NumberEntry {
  const journey = journeyOf(projectId);
  const exported = journey.exports?.[0];
  const sameExport = (known: NumberEntry) => known.projectId === projectId && Boolean(exported) && Date.parse(known.date) >= exported!.at;
  const earlier = myNumbers().find(sameExport);
  const entry: NumberEntry = {
    date: new Date(now).toISOString(),
    projectId,
    videoSeconds: Math.round((exported?.seconds ?? 0) * 10) / 10,
    minutesNewVideoToExport: journey.newVideoAt !== undefined && exported ? Math.max(0, Math.round(((exported.at - journey.newVideoAt) / 60_000) * 10) / 10) : null,
    ...(earlier?.answer ? { answer: earlier.answer } : {}),
    ...(earlier?.vsLast ? { vsLast: earlier.vsLast } : {}),
    ...answers,
  };
  const others = myNumbers().filter((known) => !sameExport(known));
  write(NUMBERS_KEY, [...others, entry].slice(-LIMIT));
  return entry;
}

/** Every export of every project, newest first, with its project. */
export function allExports(journeys: Record<string, Journey> = allJourneys()): (ExportRecord & { projectId: string })[] {
  return Object.entries(journeys)
    .flatMap(([projectId, journey]) => (journey.exports ?? []).map((record) => ({ ...record, projectId })))
    .sort((a, b) => b.at - a.at);
}

/**
 * The newest export of another project, before this project's own last export (or before now, when this one has
 * none yet). Undefined when this is the first video.
 */
export function previousExport(projectId: string | undefined, journeys: Record<string, Journey> = allJourneys()): (ExportRecord & { projectId: string }) | undefined {
  const own = projectId ? journeys[projectId]?.exports?.[0]?.at : undefined;
  return allExports(journeys).find((record) => record.projectId !== projectId && (own === undefined || record.at < own));
}

/** The small JSON file "Export my numbers" saves. Names and footage are never in it. */
export function numbersFile(entries: readonly NumberEntry[] = myNumbers(), now = Date.now()): string {
  return `${JSON.stringify({ app: "Cobble", kind: "my-numbers", version: 1, exportedAt: new Date(now).toISOString(), videos: entries }, null, 2)}\n`;
}

export function downloadNumbers(): void {
  const blob = new Blob([numbersFile()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "cobble-my-numbers.json";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
