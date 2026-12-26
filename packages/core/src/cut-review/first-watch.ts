/**
 * Prompt 25, part 1b: the first watch. A fresh agent run that knows nothing about the plan watches the cut and answers
 * a few questions. These are the pure parts: what it is given, and turning its answer into findings. An answer that
 * points outside the video, or that predicts views or retention, is refused here whatever the agent was told.
 *
 * Prompt 31 made it Cobble's judge: it first writes down what each shot and each text shows, and only then answers
 * docs/taste/README.md as a checklist, so a fault always stands on something it saw.
 */
import type { SoundReport } from "./sound-measure";
import type { TasteCaption, TasteShot, TasteText } from "../taste/measure";
import { TASTE } from "../taste/rules";
import { momentText, round1, type Finding } from "./review-types";

export interface WatchWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface WatchPack {
  readonly seconds: number;
  /** Times of the frames, in the order the pictures are given. */
  readonly frames: readonly number[];
  readonly words: readonly WatchWord[];
  readonly captions: readonly { readonly start: number; readonly end: number; readonly text: string }[];
  readonly sound: SoundReport | null;
}

/**
 * When to look: four times a second in the first 3 s and in a short video, twice a second after that, and never more
 * than `most` in all. A title that is up for a second and a half has to be in several pictures to be read at all.
 */
export function watchTimes(seconds: number, most = 100): number[] {
  const end = Math.max(0, seconds - 0.1);
  const times: number[] = [];
  const dense = seconds <= 16 ? end : Math.min(3, end);
  for (let t = 0; t < dense; t += 0.25) times.push(t);
  if (end > dense) {
    const step = Math.max(0.5, (end - dense) / Math.max(1, most - times.length - 1));
    for (let t = dense; t < end - step / 2; t += step) times.push(t);
  }
  times.push(end);
  return [...new Set(times.map((time) => Math.round(time * 100) / 100))];
}

/** How the pictures are laid out on a sheet: small enough to send many, large enough to read a caption. */
export function sheetShape(frame: { width: number; height: number }): { columns: number; rows: number; width: number; height: number } {
  const shape = frame.width / frame.height;
  const [columns, rows, width] = shape > 1.2 ? [3, 3, 500] : shape > 0.8 ? [4, 2, 380] : [5, 2, 300];
  return { columns, rows, width, height: Math.round(width / shape) };
}

/** Everything a viewer gets, in words. The frames go beside it as pictures. No name, plan, script or brief. */
export function watchText(pack: WatchPack): string {
  const lines: string[] = [];
  let line: WatchWord[] = [];
  const flush = () => {
    if (line.length) lines.push(`${round1(line[0].start)}-${round1(line[line.length - 1].end)} s: ${line.map((w) => w.text.trim()).join(" ")}`);
    line = [];
  };
  for (const word of pack.words) {
    const last = line[line.length - 1];
    if (last && (word.start - last.end > 0.5 || line.length >= 14 || /[.!?]$/.test(last.text.trim()))) flush();
    line.push(word);
  }
  flush();
  const s = pack.sound;
  return [
    `The video is ${round1(pack.seconds)} seconds long. Every time you give must be between 0 and ${round1(pack.seconds)}.`,
    `The pictures are sheets of frames, read left to right, then down. The time is written above each frame. There are ${pack.frames.length} frames, from ${pack.frames[0] ?? 0} s to ${pack.frames[pack.frames.length - 1] ?? 0} s.`,
    lines.length ? `What is said:\n${lines.join("\n")}` : "Nothing is said.",
    pack.captions.length ? `Captions as shown:\n${pack.captions.map((c) => `${round1(c.start)}-${round1(c.end)} s: ${c.text.replace(/\s+/g, " ").trim()}`).join("\n")}` : "There are no captions.",
    s ? [
      "Sound, measured:",
      s.lufs === null ? "it is silent." : `overall ${s.lufs} LUFS, peaks ${s.truePeak} dBTP.`,
      s.clips.filter((c) => c.role === "voice" && c.lufs !== null).map((c) => `voice from ${round1(c.start)} to ${round1(c.end)} s at ${c.lufs} LUFS.`).join(" "),
      s.silences.map((g) => `silence from ${round1(g.start)} to ${round1(g.end)} s.`).join(" "),
      s.clipping.map((c) => `crackling from ${round1(c.start)} to ${round1(c.end)} s.`).join(" "),
      s.music.map((m) => `music ${m.voiceOver} dB under the voice at ${round1(m.at)} s.`).join(" "),
    ].filter(Boolean).join(" ") : "",
  ].filter(Boolean).join("\n\n");
}

export type ScrollKind = "slow" | "confusing" | "repeated" | "unreadable";
const SCROLL_KINDS: readonly ScrollKind[] = ["slow", "confusing", "repeated", "unreadable"];

/** The checklist of docs/taste/README.md, as the judge answers it. */
export const WATCH_RULES = ["two-things", "early", "too-much", "chart", "not-shown", "wrong-picture", "still", "framing", "dark", "alike", "movement", "looks"] as const;
export type WatchRule = (typeof WATCH_RULES)[number];
export interface WatchFault { readonly rule: WatchRule; readonly at: number; readonly end?: number; readonly why: string }
/** What it saw, before it said what it thought of it. */
export interface SeenShot { readonly start: number; readonly end: number; readonly shows: string; readonly speaker: boolean; readonly head: string; readonly fits: boolean }
export interface SeenText { readonly start: number; readonly end: number; readonly words: string; readonly kind: "caption" | "title" | "graphic" | "chart" | "scene"; readonly values?: number }
export type Post = "yes" | "after-fixes" | "no";

export interface FirstWatch {
  readonly shots?: readonly SeenShot[];
  readonly texts?: readonly SeenText[];
  readonly faults?: readonly WatchFault[];
  /** Whether it is ready to post, and how well made it is from 1 to 5. The number only compares two cuts; nobody is shown it. */
  readonly post?: Post;
  readonly made?: number;
  readonly about: string;
  readonly opening: { readonly keep: boolean; readonly why: string };
  readonly scroll: readonly { readonly at: number; readonly end?: number; readonly kind: ScrollKind; readonly why: string }[];
  readonly unclear: readonly { readonly at: number; readonly what: string }[];
  readonly payoff: { readonly paid: boolean; readonly at: number; readonly why: string };
  /** Moments it gave that are not in the video, or that predicted numbers. They are not shown. */
  readonly refused: number;
}

/** Predictions the first watch may not make: shares of viewers, retention, views. */
const PREDICTS = /\d\s?%|\bper ?cent\b|\bretention\b|\bviral\b|\b\d[\d,.]*\s?(k|m)?\s+(views|likes|followers)\b|\b(more|fewer|less|many|get|gets|lots of)\s+(views|likes)\b|\bdrop-?off\b/i;

const words = (value: unknown, most = 240): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");
const time = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Reads the agent's answer. Throws in plain words when there is no answer to read. */
export function readFirstWatch(answer: string, seconds: number): FirstWatch {
  const from = answer.indexOf("{");
  const to = answer.lastIndexOf("}");
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(answer.slice(from, to + 1)) as Record<string, unknown>;
  } catch {
    throw new Error("The first watch gave no answer that could be read. Run it again.");
  }
  let refused = 0;
  const inside = (at: number | null): at is number => at !== null && at >= 0 && at <= seconds;
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null).slice(0, 8) : []);
  const about = words(raw.about);
  if (!about || PREDICTS.test(about)) throw new Error("The first watch did not say what the video is about. Run it again.");
  const scroll = list(raw.scroll).flatMap((item) => {
    const at = time(item.at);
    const why = words(item.why);
    const end = time(item.end);
    if (!inside(at) || !why || PREDICTS.test(why)) { refused += 1; return []; }
    return [{ at, ...(end !== null && end > at && end <= seconds ? { end } : {}), kind: SCROLL_KINDS.find((kind) => kind === item.kind) ?? "confusing", why }];
  });
  const unclear = list(raw.unclear).flatMap((item) => {
    const at = time(item.at);
    const what = words(item.what);
    if (!inside(at) || !what || PREDICTS.test(what)) { refused += 1; return []; }
    return [{ at, what }];
  });
  const opening = (typeof raw.opening === "object" && raw.opening ? raw.opening : {}) as Record<string, unknown>;
  const payoff = (typeof raw.payoff === "object" && raw.payoff ? raw.payoff : {}) as Record<string, unknown>;
  const span = (item: Record<string, unknown>) => {
    const at = time(item.at), end = time(item.end);
    return inside(at) ? { start: at, end: end !== null && end > at ? Math.min(end, seconds) : at } : null;
  };
  const many = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null).slice(0, 200) : []);
  const shots = many(raw.shots).flatMap((item): SeenShot[] => { const when = span(item); return when ? [{ ...when, shows: words(item.shows), speaker: item.speaker === true, head: words(item.head, 20) || "none", fits: item.fits !== false }] : []; });
  const texts = many(raw.texts).flatMap((item): SeenText[] => {
    const when = span(item), text = words(item.words), kind = (["caption", "title", "graphic", "chart", "scene"] as const).find((name) => name === item.kind);
    return when && text && kind ? [{ ...when, words: text, kind, ...(typeof item.values === "number" ? { values: item.values } : {}) }] : [];
  });
  const faults = many(raw.faults).slice(0, 16).flatMap((item): WatchFault[] => {
    const at = time(item.at), end = time(item.end), why = words(item.why), rule = WATCH_RULES.find((name) => name === item.rule);
    if (!inside(at) || !why || !rule || PREDICTS.test(why)) { refused += 1; return []; }
    // A picture is only still when it lasts: a short one is a cut like any other.
    if (rule === "still" && end !== null && end - at < TASTE.stillShot - 0.5) return [];
    return [{ rule, at, ...(end !== null && end > at ? { end: Math.min(end, seconds) } : {}), why }];
  });
  const post = raw.post === "yes" || raw.post === "no" ? raw.post : raw.post === "after-fixes" || raw.post === "after fixes" ? "after-fixes" : undefined;
  const made = typeof raw.made === "number" && raw.made >= 1 && raw.made <= 5 ? raw.made : undefined;
  const clean = (text: string) => (PREDICTS.test(text) ? (refused += 1, "") : text);
  const paidAt = time(payoff.at);
  if (paidAt !== null && !inside(paidAt)) refused += 1;
  return {
    ...(shots.length ? { shots } : {}), ...(texts.length ? { texts } : {}), ...(Array.isArray(raw.faults) ? { faults } : {}), ...(post ? { post } : {}), ...(made ? { made } : {}),
    about,
    opening: { keep: opening.keep !== false, why: clean(words(opening.why)) },
    scroll,
    unclear,
    payoff: { paid: payoff.paid !== false, at: inside(paidAt) ? paidAt : Math.max(0, seconds - 1), why: clean(words(payoff.why)) },
    refused,
  };
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** What the measured half already says about the same thing. */
const MEASURED_AS: Record<WatchRule, readonly string[]> = {
  "two-things": ["taste-captions-under", "taste-two-texts", "taste-title-differs"],
  early: ["taste-early", "taste-picture-early"],
  "too-much": ["taste-short", "taste-graphic-words", "taste-chart", "taste-captions-under", "made-short", "made-small"],
  chart: ["taste-chart"],
  "not-shown": [],
  "wrong-picture": ["taste-talking-under"],
  still: ["taste-still-shot"],
  framing: ["taste-face-low", "taste-face-high", "taste-face-small", "taste-face-large", "taste-face-cut", "taste-face-side", "taste-face-gone"],
  dark: ["taste-dark"],
  alike: ["taste-alike"],
  movement: [],
  looks: [],
};

/**
 * Words written into the footage itself, as the viewer read them: a finished video brought in as a file has its titles
 * in the picture, where the timeline can't see them. The times come from pictures a quarter of a second apart.
 */
export function readTexts(watch: FirstWatch, known: readonly TasteText[], captions: readonly TasteCaption[]): { texts: TasteText[]; captions: TasteCaption[] } {
  const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const has = (seen: SeenText) => known.some((item) => item.start < seen.end + 0.5 && item.end > seen.start - 0.5);
  const seen = (watch.texts ?? []).filter((item) => item.kind !== "scene" && item.end > item.start);
  return {
    texts: seen.filter((item) => item.kind !== "caption" && !has(item)).map((item, i) => ({ id: `seen-${i}`, kind: item.kind as TasteText["kind"], text: item.words, start: item.start, end: item.end + 0.2, ...(item.values === undefined ? {} : { values: item.values }) })),
    captions: captions.length ? [] : seen.filter((item) => item.kind === "caption" && norm(item.words)).map((item) => ({ start: item.start, end: item.end, text: item.words })),
  };
}

/**
 * Inside a finished video the timeline can't tell the speaker from the pictures over their voice, and a face finder can
 * take a bush for a face. Somebody who looked can: their word goes for who talks, and for a head that is cut off.
 */
export function seenShots(shots: readonly TasteShot[], watch: FirstWatch): TasteShot[] {
  return shots.map((shot) => {
    if (!shot.inside) return shot;
    const over = (seen: SeenShot) => Math.min(seen.end, shot.end) - Math.max(seen.start, shot.start);
    const seen = [...(watch.shots ?? [])].sort((a, b) => over(b) - over(a))[0];
    if (!seen || over(seen) <= 0) return shot;
    if (!seen.speaker) return { ...shot, speaker: false, own: false, face: null, noFace: false, headCut: 0 };
    return { ...shot, speaker: true, own: true, noFace: false, ...(seen.head === "good" ? { headGood: true } : {}), ...(seen.head === "cut" ? { face: shot.face ?? { x: 0.3, y: -0.1, w: 0.4, h: 0.3 }, headCut: Math.max(shot.headCut ?? 0, 0.3) } : {}) };
  });
}

/**
 * Findings from a first watch. `meant` is the brief's angle; `matches` says whether the viewer's sentence is the same
 * idea (null when it was not judged), and only a judged mismatch is a finding.
 */
export function viewerFindings(watch: FirstWatch, seconds: number, options: { meant?: string; matches?: boolean | null; words?: readonly WatchWord[]; measured?: readonly Finding[] } = {}): Finding[] {
  const out: Finding[] = [];
  const ask = (request: string): Finding["fix"] => ({ kind: "ask", request: `A first-time viewer said this about my cut. ${request} Make one change, and only that.` });
  if (options.meant && options.matches === false) {
    out.push({ id: "viewer:about", lens: "viewer", kind: "about", at: 0, top: true, text: `You meant: ${sentence(options.meant)} A first-time viewer got: ${sentence(watch.about)}`, params: { meant: options.meant, got: watch.about }, fix: ask(`I meant "${options.meant}"; they got "${watch.about}". What one change would make it clear?`) });
  }
  if (!watch.opening.keep && watch.opening.why) out.push({ id: "viewer:opening", lens: "viewer", kind: "opening", at: 0, end: Math.min(3, seconds), text: sentence(watch.opening.why), fix: ask(`On the first 3 seconds: "${watch.opening.why}"`) });
  watch.scroll.forEach((moment) => {
    const span = moment.kind === "repeated" && moment.end !== undefined ? toWords(moment.at, moment.end, options.words ?? []) : null;
    out.push({
      id: `viewer:${moment.kind}:${Math.round(moment.at)}`, lens: "viewer", kind: moment.kind, at: moment.at, ...(moment.end === undefined ? {} : { end: moment.end }), text: sentence(moment.why),
      // Something said twice can go in one step. Everything else needs judgement.
      fix: span && span.end - span.start < seconds * 0.35 ? { kind: "trim", start: span.start, end: span.end } : ask(`At ${momentText(moment.at)}: "${moment.why}"`),
    });
  });
  // The same moment said twice is one finding.
  const said = (at: number) => watch.scroll.some((moment) => at >= moment.at - 1 && at <= Math.max(moment.at + 1, moment.end ?? 0));
  watch.unclear.filter((moment) => !said(moment.at)).forEach((moment) => out.push({ id: `viewer:unclear:${Math.round(moment.at)}`, lens: "viewer", kind: "unclear", at: moment.at, text: sentence(moment.what), fix: ask(`At ${momentText(moment.at)} they didn't understand something: "${moment.what}"`) }));
  // The checklist. What was measured is said by the measurement, with its number; the rest is the viewer's own.
  (watch.faults ?? []).filter((fault) => !(options.measured ?? []).some((finding) => MEASURED_AS[fault.rule].includes(finding.kind) && fault.at < (finding.end ?? finding.at + 1) + 0.5 && (fault.end ?? fault.at) > finding.at - 0.5))
    .forEach((fault) => out.push({ id: `viewer:look-${fault.rule}:${Math.round(fault.at)}`, lens: "viewer", kind: `look-${fault.rule}`, at: fault.at, ...(fault.end === undefined ? {} : { end: fault.end }), text: sentence(fault.why), fix: ask(`At ${momentText(fault.at)}: "${fault.why}"`) }));
  if (!watch.payoff.paid && watch.payoff.why) out.push({ id: "viewer:payoff", lens: "viewer", kind: "payoff", at: watch.payoff.at, text: sentence(watch.payoff.why), fix: ask(`On the ending: "${watch.payoff.why}"`) });
  const seen = new Set<string>();
  return out.filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true))).sort((a, b) => Number(b.top ?? false) - Number(a.top ?? false) || a.at - b.at);
}

/** The whole words a stretch covers: a cut never lands inside one. null when it covers none. */
function toWords(start: number, end: number, all: readonly WatchWord[]): { start: number; end: number } | null {
  const inside = all.filter((w) => (w.start + w.end) / 2 >= start - 0.05 && (w.start + w.end) / 2 <= end + 0.05);
  if (!inside.length) return null;
  const first = inside[0];
  const last = inside[inside.length - 1];
  const before = all[all.indexOf(first) - 1];
  const after = all[all.indexOf(last) + 1];
  return { start: before ? Math.max(before.end, first.start - 0.05) : first.start, end: after ? Math.max(last.end, after.start - 0.05) : last.end };
}
