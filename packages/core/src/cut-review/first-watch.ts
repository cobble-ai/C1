/**
 * Prompt 25, part 1b: the first watch. A fresh agent run that knows nothing about the plan watches the cut and answers
 * a few questions. These are the pure parts: what it is given, and turning its answer into findings. An answer that
 * points outside the video, or that predicts views or retention, is refused here whatever the agent was told.
 */
import type { SoundReport } from "./sound-measure";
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

/** When to look: every half second for the first 3 s, then evenly, at most `most` in all. */
export function watchTimes(seconds: number, most = 24): number[] {
  const end = Math.max(0, seconds - 0.1);
  const times: number[] = [];
  for (let t = 0; t < Math.min(3, end); t += 0.5) times.push(t);
  const left = most - times.length - 1;
  if (end > 3) {
    const step = Math.max(1, (end - 3) / Math.max(1, left));
    for (let t = 3; t < end - step / 2; t += step) times.push(t);
  }
  times.push(end);
  return [...new Set(times.map(round1))];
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
    `The pictures are frames at: ${pack.frames.map((t) => `${t} s`).join(", ")}.`,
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

export interface FirstWatch {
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
  const clean = (text: string) => (PREDICTS.test(text) ? (refused += 1, "") : text);
  const paidAt = time(payoff.at);
  if (paidAt !== null && !inside(paidAt)) refused += 1;
  return {
    about,
    opening: { keep: opening.keep !== false, why: clean(words(opening.why)) },
    scroll,
    unclear,
    payoff: { paid: payoff.paid !== false, at: inside(paidAt) ? paidAt : Math.max(0, seconds - 1), why: clean(words(payoff.why)) },
    refused,
  };
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * Findings from a first watch. `meant` is the brief's angle; `matches` says whether the viewer's sentence is the same
 * idea (null when it was not judged), and only a judged mismatch is a finding.
 */
export function viewerFindings(watch: FirstWatch, seconds: number, options: { meant?: string; matches?: boolean | null; words?: readonly WatchWord[] } = {}): Finding[] {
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
