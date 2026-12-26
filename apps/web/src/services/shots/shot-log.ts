/**
 * The shot log in the app (prompt 31): every clip looked at once, in the background, and remembered by file. Where the
 * picture changes, the faces, the light and the shake are measured on this computer. What each moment shows is said by
 * the person's own Claude, from one small picture of each, all clips in one go, and only once there is a plan it serves.
 */
import { clipKindOf, momentAt, troubleOf, type MediaItem, type Project, type SeenHead, type ShotLog, type ShotMoment, TASTE } from "@openreel/core";
import { create } from "zustand";
import { getBridgeSnapshot, subscribeBridge } from "../../agent-bridge/client";
import { apart, CAMERA_WENT, changed, litBoxOf, litOf, moved, NEW_THING, shake, SHAKY } from "../../cut-review/glances";
import { getSourceTranscriptStore } from "../../stores/source-transcript-store";
import { useProjectStore } from "../../stores/project-store";
import { hasSound } from "../auto-transcribe";
import { setNobodyThere } from "../faces/face-boxes";
import { faceTime, looksAt, picturesAt, type Look } from "../faces/face-reader";
import { headOver } from "../faces/head-over";

/** A moment as it is kept: what was measured, and what Claude said. Its trouble depends on whether the clip is somebody talking, so that is told when it is read. */
export interface KeptMoment extends ShotMoment { readonly cut?: number; readonly said?: "good" | "cut" | "dark" | "none"; readonly setup?: boolean }
export interface KeptLog extends Omit<ShotLog, "moments"> { readonly moments: readonly KeptMoment[]; readonly at: number }

const MOST_SAMPLES = 60;
const MOST_MOMENTS = 6;
/** One picture says little about a longer moment than this: what somebody is doing in it has changed by then. */
const LONG_MOMENT = 10;
const PAIRS = 8;
const KEY = "cobble-shots-8";
const KEEP = 300;

type Kept = Record<string, KeptLog>;
/** The same file in another project, or after a reload, is not looked at again. */
export const fileKey = (media: Pick<MediaItem, "name" | "blob" | "metadata">): string => `${media.name}|${media.blob?.size ?? 0}|${Math.round((media.metadata.duration ?? 0) * 100)}`;
const read = (): Kept => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Kept; } catch { return {}; } };
let kept: Kept | null = null;
const memory = (): Kept => (kept ??= read());
function keep(key: string, log: KeptLog): void {
  const all = { ...memory(), [key]: log };
  const newest = Object.entries(all).sort(([, a], [, b]) => b.at - a.at).slice(0, KEEP);
  kept = Object.fromEntries(newest);
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* It holds until the page closes. */ }
  useShots.setState((state) => ({ version: state.version + 1 }));
}
/** Tests start with nothing looked at. */
export function forgetShots(): void { kept = {}; try { localStorage.removeItem(KEY); } catch { /* Nothing to forget. */ } }

interface ShotState { version: number; measuring: string | null; describing: boolean; /** What it took: for the report and the tests. */ spent: { measureMs: number; describeMs: number; pictures: number } }
export const useShots = create<ShotState>(() => ({ version: 0, measuring: null, describing: false, spent: { measureMs: 0, describeMs: 0, pictures: 0 } }));
const spend = (more: Partial<ShotState["spent"]>) => useShots.setState(({ spent }) => ({ spent: { measureMs: spent.measureMs + (more.measureMs ?? 0), describeMs: spent.describeMs + (more.describeMs ?? 0), pictures: spent.pictures + (more.pictures ?? 0) } }));

setNobodyThere((media, time) => (momentAt(memory()[fileKey(media as MediaItem)], time) as KeptMoment | undefined)?.said === "none");

const r3 = (value: number) => Math.round(value * 1000) / 1000;

/** Where one moment ends and the next begins: the camera went somewhere else, or somebody came in, sat down or left. Never shorter than a second and a half. */
export function splitMoments(samples: ReadonlyArray<{ time: number; look: Look }>, seconds: number): Array<{ start: number; end: number }> {
  const edges = [0];
  let first = samples[0]?.look.glance;
  for (let i = 1; i < samples.length; i += 1) {
    const [before, now] = [samples[i - 1].look.glance, samples[i].look.glance];
    if (!first || !before || !now) { first ??= now; continue; }
    // From the picture on which it is there: half-way it is still sitting down.
    const at = samples[i].time;
    // It left the picture it began with, and has arrived: this one is like the next one.
    const next = samples[i + 1]?.look.glance;
    const other = (moved(first, now) && (!next || apart(now, next) < apart(first, now))) || (changed(first, now) > NEW_THING && (!next || changed(now, next) < changed(first, now) * 0.7));
    if (other && at - edges[edges.length - 1] >= 1.5 && seconds - at >= 1) { edges.push(at); first = now; }
  }
  while (edges.length > MOST_MOMENTS) {
    // The shortest one joins the one before it.
    const lengths = edges.slice(1).map((edge, i) => ({ i: i + 1, seconds: (edges[i + 2] ?? seconds) - edge }));
    edges.splice(lengths.sort((a, b) => a.seconds - b.seconds)[0].i, 1);
  }
  for (let i = 0; i < edges.length && edges.length < MOST_MOMENTS; i += 1) {
    const length = (edges[i + 1] ?? seconds) - edges[i];
    const parts = Math.min(Math.ceil(length / LONG_MOMENT), MOST_MOMENTS - edges.length + 1);
    if (parts > 1) { edges.splice(i + 1, 0, ...Array.from({ length: parts - 1 }, (_, k) => Math.round(edges[i] + (length * (k + 1)) / parts))); i += parts - 1; }
  }
  return edges.map((start, i) => ({ start: r3(start), end: r3(edges[i + 1] ?? seconds) }));
}

/** Everything about a clip that a computer can tell. Null when its pictures can't be read. */
export async function measureClip(media: MediaItem): Promise<KeptLog | null> {
  const still = media.type === "image";
  const seconds = still ? 0 : media.metadata.duration ?? 0;
  if (media.type === "audio" || !media.blob || (!still && !(seconds > 0))) return null;
  const step = Math.max(1, Math.ceil(seconds / MOST_SAMPLES));
  const times = still ? [0] : Array.from({ length: Math.max(1, Math.floor((seconds - 0.3) / step) + 1) }, (_, i) => faceTime(Math.min(seconds - 0.1, i * step + (i ? 0 : 0.2))));
  const looks = await looksAt(media, times);
  const samples = [...new Set(times)].flatMap((time) => { const look = looks.get(time); return look?.glance ? [{ time, look }] : []; });
  if (!samples.length) return null;
  // A fifth of a second apart tells how still the camera was held.
  const every = Math.max(1, Math.ceil(samples.length / PAIRS));
  const pairs = still ? [] : samples.filter((_, i) => i % every === 0).map(({ time }) => time).filter((time) => time + 0.2 < seconds);
  const after = pairs.length ? await looksAt(media, pairs.map((time) => time + 0.2), { faces: false }) : new Map<number, Look>();
  const moments = (still ? [{ start: 0, end: 0 }] : splitMoments(samples, seconds)).map(({ start, end }): KeptMoment => {
    const inside = still ? samples : samples.filter(({ time }) => time >= start - 0.01 && time < end + 0.01);
    const some = inside.length ? inside : [samples[0]];
    const seen = headOver(some.map(({ time, look }) => [time, look] as const));
    const glances = pairs.filter((time) => time >= start && time < end).flatMap((time) => { const [a, b] = [looks.get(time)?.glance, after.get(faceTime(time + 0.2))?.glance]; return a && b ? [[a, b] as const] : []; });
    const [a, b] = [some[0].look.glance!, some[some.length - 1].look.glance!];
    const lits = some.map(({ look }) => litOf(look.glance!)).sort((p, q) => p - q);
    const light = seen?.light ?? some[0].look.glance!.light;
    return {
      start, end, light, ...(light < TASTE.dark.picture ? { litBox: litBoxOf(some[Math.floor(some.length / 2)].look.glance!) } : {}), lit: lits[Math.floor(lits.length / 2)], shake: shake(glances),
      ...(seen?.head ? { head: { x: r3(seen.head.x), y: r3(seen.head.y), w: r3(seen.head.w), h: r3(seen.head.h) }, cut: r3(seen.cut ?? 0) } : {}),
      ...(seen?.faceLight === undefined ? {} : { faceLight: r3(seen.faceLight) }), ...(moved(a, b) && changed(a, b) > CAMERA_WENT ? { moves: true } : {}),
    };
  });
  return { version: 1, mediaId: media.id, name: media.name, seconds: r3(seconds), width: media.metadata.width, height: media.metadata.height, ...(still ? { still: true } : {}), moments, looked: 0, described: false, at: Date.now() };
}

/** Whether a clip is somebody talking, as far as is known. */
export function isTalking(media: MediaItem, project: Pick<Project, "videoPlan">): boolean {
  const entry = getSourceTranscriptStore().getState().entries[media.id];
  const words = entry?.status === "ready" ? entry.transcript?.words ?? [] : undefined;
  return clipKindOf(project.videoPlan?.mediaKinds?.[media.id], { name: media.name, duration: media.metadata.duration ?? 0, hasSound: hasSound(media), words: hasSound(media) ? words : [] }) === "talking";
}

const footage = (project: Project) => project.mediaLibrary.items.filter((item) => !item.isPlaceholder && item.type !== "audio" && !(item.metadata as { referenceOnly?: boolean }).referenceOnly);

/** The log of every clip looked at so far, with what is wrong with each moment. */
export function shotLogs(project: Project): Record<string, ShotLog> {
  const out: Record<string, ShotLog> = {};
  for (const media of footage(project)) {
    const log = memory()[fileKey(media)];
    if (!log) continue;
    const talking = isTalking(media, project);
    out[media.id] = {
      ...log, mediaId: media.id, name: media.name,
      moments: log.moments.map(({ cut, said, setup, ...moment }) => {
        const trouble = troubleOf(moment, talking, SHAKY, cut);
        const more = said === "cut" && (talking || moment.speaker) ? ["cut-off" as const] : said === "dark" ? ["dark" as const] : [];
        const all = [...new Set([...trouble.filter((one) => one !== "no-face" || said !== "good"), ...more, ...(setup ? ["setting-up" as const] : [])])];
        return { ...moment, ...(said === "none" ? { head: undefined, faceLight: undefined } : {}), ...(all.length ? { trouble: all } : {}) };
      }),
    };
  }
  return out;
}

/* ---- Looking ---- */

let line: Promise<unknown> = Promise.resolve();
const failed = new Set<string>();
/** Measures the clips nobody measured yet, one after the other. */
export function measureShots(project: Project = useProjectStore.getState().project): Promise<void> {
  const turn = line.then(async () => {
    for (const media of footage(project)) {
      const key = fileKey(media);
      if (memory()[key] || failed.has(key)) continue;
      const from = performance.now();
      useShots.setState({ measuring: media.id });
      const log = await measureClip(media).catch(() => null);
      spend({ measureMs: performance.now() - from });
      if (log) keep(key, log); else failed.add(key);
    }
  }).finally(() => useShots.setState({ measuring: null }));
  line = turn.catch(() => undefined);
  return turn;
}

/**
 * The pictures of each clip worth looking at: one of every moment. Of somebody talking only where the cut uses it
 * (`said`, seconds), because that is where it matters whether the head is in the picture; else one.
 */
export function picturesOf(log: KeptLog, talking: boolean, said: readonly number[] = []): Array<{ moment: number; time: number }> {
  const at = (index: number) => { const moment = log.moments[index]; return { moment: index, time: log.still ? 0 : faceTime(Math.min(log.seconds - 0.1, moment.start + (moment.end - moment.start) / 2)) }; };
  if (talking) {
    const used = [...new Map(said.map((time) => [log.moments.findIndex((one) => one === momentAt(log, time)), faceTime(time)])).entries()].filter(([moment]) => moment >= 0).slice(0, 4);
    return used.length ? used.map(([moment, time]) => ({ moment, time })) : [at(0)];
  }
  return log.moments.map((_, i) => at(i));
}

const CELL = { width: 264, height: 300, columns: 4, rows: 3, label: 24, gap: 6 };
const MOST_PICTURES = 120;

/** What Claude said about one picture, checked. */
export function readShown(raw: string): Map<string, Partial<KeptMoment>> {
  const out = new Map<string, Partial<KeptMoment>>();
  const text = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  let parsed: { pictures?: unknown };
  try { parsed = JSON.parse(text) as { pictures?: unknown }; } catch { return out; }
  for (const item of Array.isArray(parsed.pictures) ? parsed.pictures as Array<Record<string, unknown>> : []) {
    if (typeof item?.id !== "string" || typeof item.shows !== "string" || !item.shows.trim()) continue;
    const share = (value: unknown) => (typeof value === "number" && value >= 0 && value <= 1 ? value : undefined);
    const [x, y] = [share(item.x), share(item.y)];
    out.set(item.id.trim().toLowerCase(), {
      shows: item.shows.trim().slice(0, 160), speaker: item.speaker === true,
      ...(["close", "medium", "wide"].includes(item.size as string) ? { size: item.size as ShotMoment["size"] } : {}),
      ...(typeof item.words === "string" && item.words.trim() ? { words: item.words.trim().slice(0, 80) } : {}),
      ...(x !== undefined && y !== undefined ? { focus: { x, y } } : {}), ...(share(item.part) ? { part: share(item.part) } : {}),
      ...(["good", "cut", "dark", "none"].includes(item.head as string) ? { said: item.head as KeptMoment["said"] } : {}), ...(item.setup === true ? { setup: true } : {}),
    });
  }
  return out;
}

/** Claude was here since the page opened: a screen change drops the connection for a moment, which is worth waiting for. */
let met = false;
/** Whether Claude can be asked something now. */
export async function claudeHere(): Promise<boolean> {
  const { watchBlocked } = await import("../../cut-review/first-watch-run");
  for (let waited = 0; met && watchBlocked() && waited < 5000; waited += 200) await new Promise((resolve) => setTimeout(resolve, 200));
  return !watchBlocked();
}

const asked = new Set<string>();
let describing: Promise<void> | null = null;

/** Claude looks at every clip that has no words yet, all in one go. Quietly does nothing without Claude. */
export function describeShots(project: Project = useProjectStore.getState().project, options: { again?: boolean } = {}): Promise<void> {
  if (describing) return describing;
  describing = describe(project, options.again ?? false).catch((error: unknown) => { console.warn("[cobble] the clips were not looked at:", error); }).finally(() => { describing = null; useShots.setState({ describing: false }); });
  return describing;
}

async function describe(project: Project, again: boolean): Promise<void> {
  if (!(await claudeHere())) return;
  const { askBlind } = await import("../../cut-review/first-watch-run");
  const waiting = footage(project).flatMap((media) => {
    const key = fileKey(media), log = memory()[key];
    if (!log) return [];
    const said = (project.videoPlan?.matches ?? []).flatMap(({ speech }) => (speech?.mediaId === media.id ? [(speech.sourceIn + speech.sourceOut) / 2] : []));
    const talking = isTalking(media, project);
    const pictures = picturesOf(log, talking, said).filter(({ moment }) => !log.moments[moment].shows && (!log.described || (talking && said.length > 0)) && (again || !asked.has(`${key}|${moment}`)));
    return pictures.length ? [{ media, key, pictures }] : [];
  });
  if (!waiting.length) return;
  useShots.setState({ describing: true });
  const from = performance.now();
  const wanted: Array<{ id: string; key: string; moment: number; time: number; picture: ImageBitmap }> = [];
  for (const [index, { media, key, pictures }] of waiting.entries()) {
    pictures.forEach(({ moment }) => asked.add(`${key}|${moment}`));
    if (wanted.length + pictures.length > MOST_PICTURES) break;
    const seen = await picturesAt(media, pictures.map(({ time }) => time));
    seen.forEach(({ picture }, i) => pictures[i] && wanted.push({ id: `${index + 1}${"abcdefgh"[i]}`, key, moment: pictures[i].moment, time: pictures[i].time, picture }));
  }
  if (!wanted.length) return;
  const sheets: Array<{ mimeType: string; data: string }> = [];
  const each = CELL.columns * CELL.rows;
  for (let at = 0; at < wanted.length; at += each) {
    const part = wanted.slice(at, at + each);
    const sheet = document.createElement("canvas");
    sheet.width = Math.min(CELL.columns, part.length) * (CELL.width + CELL.gap) - CELL.gap;
    sheet.height = Math.ceil(part.length / CELL.columns) * (CELL.height + CELL.label + CELL.gap) - CELL.gap;
    const context = sheet.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, sheet.width, sheet.height);
    context.fillStyle = "#000000";
    context.font = "600 18px sans-serif";
    part.forEach(({ id, picture }, i) => {
      const x = (i % CELL.columns) * (CELL.width + CELL.gap), y = Math.floor(i / CELL.columns) * (CELL.height + CELL.label + CELL.gap);
      const by = Math.min(CELL.width / picture.width, CELL.height / picture.height);
      context.fillText(id, x + 4, y + 18);
      context.drawImage(picture, x, y + CELL.label, picture.width * by, picture.height * by);
      picture.close();
    });
    const data = sheet.toDataURL("image/jpeg", 0.75).split(",")[1];
    if (data) sheets.push({ mimeType: "image/jpeg", data });
  }
  // An answer that never came leaves the clips as they were, to be asked about again when they are needed.
  const shown = readShown(await askBlind("shots", `The pictures: ${wanted.map(({ id }) => id).join(", ")}.`, sheets).catch((error: unknown) => { wanted.forEach(({ key, moment }) => asked.delete(`${key}|${moment}`)); throw error; }));
  spend({ describeMs: performance.now() - from, pictures: wanted.length });
  const byFile = new Map<string, Array<{ moment: number; id: string; time: number }>>();
  for (const { key, id, moment, time } of wanted) byFile.set(key, [...(byFile.get(key) ?? []), { id, moment, time }]);
  for (const [key, list] of byFile) {
    const log = memory()[key];
    const words = list.flatMap(({ id, moment, time }) => { const said = shown.get(id); return said ? [{ moment, said: { ...said, seenAt: time } }] : []; });
    if (!log || !words.length) continue;
    keep(key, { ...log, looked: list.length, described: true, moments: log.moments.map((moment, i) => ({ ...moment, ...(words.find((item) => item.moment === i)?.said ?? {}) })) });
  }
}

/** Everything known about the footage now, looked at first where nobody has. `waitMs`: the person is waiting, so no longer than this. */
export async function readyShots(project: Project, options: { describe?: boolean; waitMs?: number } = {}): Promise<Record<string, ShotLog>> {
  const work = measureShots(project).then(() => (options.describe ? describeShots(project) : undefined));
  await (options.waitMs === undefined ? work : Promise.race([work, new Promise((resolve) => setTimeout(resolve, options.waitMs))]));
  return shotLogs(project);
}

/* ---- The face over any stretch of a file ---- */

const EVERY = 0.5;
/** What a face reader can say, at once, about any part of these stretches: the cut builder frames by it. */
export async function headsOver(project: Project, spans: ReadonlyArray<{ mediaId: string; from: number; to: number }>): Promise<(mediaId: string, from: number, to: number) => SeenHead | undefined> {
  const wanted = new Map<string, Set<number>>();
  for (const { mediaId, from, to } of spans) {
    const times = wanted.get(mediaId) ?? new Set<number>();
    for (let time = Math.ceil(from / EVERY) * EVERY; time < to; time += EVERY) times.add(faceTime(time));
    if (to - from < EVERY * 2) times.add(faceTime((from + to) / 2));
    wanted.set(mediaId, times);
  }
  const looks = new Map<string, Map<number, Look>>();
  for (const [id, times] of wanted) {
    const media = project.mediaLibrary.items.find((item) => item.id === id);
    if (media && media.type !== "audio") looks.set(id, await looksAt(media, [...times]));
  }
  const logs = memory();
  return (mediaId, from, to) => {
    const all = [...(looks.get(mediaId) ?? [])].filter(([, look]) => look.heads || look.glance);
    if (!all.length) return undefined;
    let some = all.filter(([time]) => time >= from - 0.06 && time <= to + 0.06);
    if (!some.length) some = [all.reduce((best, one) => (Math.abs(one[0] - (from + to) / 2) < Math.abs(best[0] - (from + to) / 2) ? one : best))];
    const seen = headOver(some);
    const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
    const said = media ? (momentAt(logs[fileKey(media)], (from + to) / 2) as KeptMoment | undefined)?.said : undefined;
    return seen && { ...seen, ...(said === "cut" ? { cut: Math.max(0.3, seen.cut ?? 0) } : {}) };
  };
}

/* ---- In the background ---- */

let started = false;
/** Looks at new clips a moment after they come in. Claude only looks once there is a plan. */
export function startShotLog(): void {
  if (started) return;
  started = true;
  const meet = () => { met ||= getBridgeSnapshot().status === "paired"; };
  meet();
  subscribeBridge(meet);
  let timer: ReturnType<typeof setTimeout> | undefined, last: unknown[] = [];
  const run = async () => {
    const { project, hasOpenProject } = useProjectStore.getState();
    if (!hasOpenProject || !footage(project).length) return;
    await measureShots(project);
    // Claude looks at all of them together, so not while clips are still being heard: what kind each is says how many pictures it needs.
    const { entries } = getSourceTranscriptStore().getState();
    const waiting = footage(project).some((media) => hasSound(media) && !["ready", "error", "none", "offline"].includes(entries[media.id]?.status ?? ""));
    if (!project.videoPlan?.plan.lines.length || waiting) return;
    await describeShots(useProjectStore.getState().project);
    (await import("./visual-plan")).prepareVisuals();
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => void run(), 2000); };
  useProjectStore.subscribe((state) => {
    const now = [state.project.id, state.project.mediaLibrary.items, state.project.videoPlan?.plan.lines];
    if (now.some((value, i) => value !== last[i])) { last = now; soon(); }
  });
  getSourceTranscriptStore().subscribe((state, before) => { if (state.entries !== before.entries) soon(); });
  soon();
}
