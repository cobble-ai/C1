/**
 * A person's style: the few things about how they cut that Cobble can repeat. This file is only
 * the maths and the words: gaps between speech, cuts a minute, how a video opens, and what changed
 * between two cuts. It reads no media and touches no store, so every number can be tested.
 */

export type HookPattern = "question" | "bold-claim" | "number" | "straight-in";
export type CaptionEdge = "shadow" | "outline" | "box";
export type CaptionPosition = "top" | "center" | "bottom";
export type CaptionWeight = "bold" | "regular";

/** Where a value came from. Everything on screen says which. */
export type Basis = "measured" | "estimated" | "assumed" | "not-detected" | "edited" | "from-cut";

export interface StyleValues {
  /** Most words in one caption. */
  wordsPerCaption: number;
  captionWeight: CaptionWeight;
  /** #rrggbb */
  captionColor: string;
  captionEdge: CaptionEdge;
  /** Text height as a percent of the picture height, so it fits any frame size. */
  captionSize: number;
  captionPosition: CaptionPosition;
  /** A pause longer than this is tightened to it, in seconds. */
  pauseSeconds: number;
  cutsPerMinute: number;
  hook: HookPattern;
  /** 0 to 1: the share of the time the picture is not the speaker. null: not worked out. */
  brollShare: number | null;
  /** On-screen graphics a minute. null: not detected. */
  overlaysPerMinute: number | null;
}

export type StyleKey = keyof StyleValues;

export const STYLE_KEYS: readonly StyleKey[] = [
  "wordsPerCaption", "captionWeight", "captionColor", "captionEdge", "captionSize", "captionPosition",
  "pauseSeconds", "cutsPerMinute", "hook", "brollShare", "overlaysPerMinute",
];

export const DEFAULT_STYLE: StyleValues = {
  wordsPerCaption: 3,
  captionWeight: "bold",
  captionColor: "#ffffff",
  captionEdge: "shadow",
  captionSize: 5,
  captionPosition: "bottom",
  pauseSeconds: 0.5,
  cutsPerMinute: 10,
  hook: "straight-in",
  brollShare: null,
  overlaysPerMinute: null,
};

export const HOOK_LABEL: Record<HookPattern, string> = {
  question: "a question",
  "bold-claim": "a bold claim",
  number: "a number",
  "straight-in": "straight into the point",
};

export const KEY_LABEL: Record<StyleKey, string> = {
  wordsPerCaption: "Words in a caption",
  captionWeight: "Caption weight",
  captionColor: "Caption colour",
  captionEdge: "Caption edge",
  captionSize: "Caption size",
  captionPosition: "Caption position",
  pauseSeconds: "Longest pause",
  cutsPerMinute: "Cuts a minute",
  hook: "How it opens",
  brollShare: "Footage that is not you",
  overlaysPerMinute: "Graphics a minute",
};

export const BASIS_LABEL: Record<Basis, string> = {
  measured: "measured",
  estimated: "estimated",
  assumed: "assumed",
  "not-detected": "not detected",
  edited: "set by you",
  "from-cut": "from your edits",
};

const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export interface TimedWord {
  text: string;
  start: number;
  end: number;
}

/** A gap this long or longer between two spoken words is a pause. Shorter ones are the rhythm of speech. */
export const PAUSE_MIN = 0.2;

export interface PauseStats {
  /** Every pause, in seconds. */
  pauses: number[];
  /** The average pause, or null when there is none. */
  average: number | null;
  longest: number;
  /** Words spoken in all. */
  words: number;
}

/** The gaps between consecutive words that are long enough to be a pause. */
export function pauseStats(words: readonly TimedWord[], minPause = PAUSE_MIN): PauseStats {
  const sorted = [...words].filter((word) => word.end > word.start).sort((a, b) => a.start - b.start);
  const pauses: number[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const gap = sorted[index].start - sorted[index - 1].end;
    if (gap >= minPause) pauses.push(gap);
  }
  const total = pauses.reduce((sum, gap) => sum + gap, 0);
  return { pauses, average: pauses.length ? round(total / pauses.length) : null, longest: pauses.length ? round(Math.max(...pauses)) : 0, words: sorted.length };
}

/** Cuts a minute: how many cuts, over how long. */
export function cutsPerMinute(cuts: number, seconds: number): number {
  return seconds > 0 ? round((cuts * 60) / seconds, 1) : 0;
}

const FILLER_START = /^(?:(?:um+|uh+|er+|ah+|hmm+|so|okay|ok|alright|right|hey|hi)[,.!\s]+)+/i;
const NUMBER_WORD = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fifteen|twenty|thirty|forty|fifty|hundred|thousand|million|billion|half|double|triple)$/i;
const QUESTION_START = /^(?:what if|what|why|how come|how (?:do|does|did|can|could|would|many|much|long)|who|when|where|which|did you|do you|does|are you|is it|is this|have you|has|can you|could you|would you|will you|ever wonder|want to|ready to|wanna)\b/i;
const CLAIM_WORD = /\b(?:never|always|nobody|no one|everyone|everything|nothing|best|worst|biggest|only|secret|truth|wrong|stop|mistake|mistakes|lie|lies|myth|impossible|easiest|fastest|forget|quit|ruin|ruining|killing|destroy|changed everything|game.?changer)\b/i;

/** The first sentence of what was said, without a spoken "um" or "so" in front. */
export function firstSentence(words: readonly Pick<TimedWord, "text">[] | string, limit = 30): string {
  const text = typeof words === "string" ? words : words.map((word) => word.text.trim()).filter(Boolean).join(" ");
  let rest = text.replace(/\s+/g, " ").trim().replace(FILLER_START, "");
  const taken: string[] = [];
  for (const word of rest.split(" ").filter(Boolean)) {
    taken.push(word);
    if (/[.!?…]["')\]”’]*$/.test(word) && !/^(?:mr|mrs|ms|dr|vs|e\.g|i\.e)\.$/i.test(word)) break;
    if (taken.length >= limit) break;
  }
  rest = taken.join(" ");
  return rest;
}

/** How a video opens, from its first sentence. A question beats a number, and a number beats a claim. */
export function classifyHook(sentence: string): HookPattern {
  const text = firstSentence(sentence).trim();
  if (!text) return "straight-in";
  if (/\?["')\]”’]*$/.test(text) || QUESTION_START.test(text)) return "question";
  const opening = text.split(/\s+/).slice(0, 4);
  if (opening.some((word) => /\d/.test(word) || NUMBER_WORD.test(word.replace(/[^a-z]/gi, "")))) return "number";
  if (/!["')\]”’]*$/.test(text) || CLAIM_WORD.test(text.split(/\s+/).slice(0, 12).join(" "))) return "bold-claim";
  return "straight-in";
}

// ─── Shots: where the picture changes, and how much of it is not the speaker ───

/** A normalised colour histogram of one small frame. */
export type Histogram = number[];

/** 0 for the same picture, 1 for nothing in common. */
export function histogramDistance(a: Histogram, b: Histogram): number {
  let sum = 0;
  for (let index = 0; index < a.length; index += 1) sum += Math.abs(a[index] - (b[index] ?? 0));
  return sum / 2;
}

/** Times at which the picture changed to another: the first sampled frame of the new shot. */
export function findCuts(times: readonly number[], hists: readonly Histogram[], options: { threshold?: number; minShot?: number } = {}): number[] {
  const threshold = options.threshold ?? 0.4;
  const minShot = options.minShot ?? 0.3;
  const cuts: number[] = [];
  let last = times[0] ?? 0;
  for (let index = 1; index < times.length; index += 1) {
    if (histogramDistance(hists[index - 1], hists[index]) >= threshold && times[index] - last >= minShot) {
      cuts.push(times[index]);
      last = times[index];
    }
  }
  return cuts;
}

export interface Shot {
  start: number;
  end: number;
  hist: Histogram;
}

/** The shots between cuts, each with the average colours of its frames. */
export function shotsFrom(times: readonly number[], hists: readonly Histogram[], cuts: readonly number[], duration: number): Shot[] {
  const edges = [0, ...cuts, duration];
  const shots: Shot[] = [];
  for (let index = 0; index < edges.length - 1; index += 1) {
    const inside = times.map((time, at) => ({ time, at })).filter(({ time }) => time >= edges[index] - 1e-6 && time < edges[index + 1] - 1e-6);
    if (!inside.length || edges[index + 1] <= edges[index]) continue;
    const hist = hists[0].map((_, bin) => inside.reduce((sum, { at }) => sum + hists[at][bin], 0) / inside.length);
    shots.push({ start: edges[index], end: edges[index + 1], hist });
  }
  return shots;
}

export interface BrollReading {
  /** 0 to 1, or null when the speaker could not be told from the other footage. */
  share: number | null;
  /** Shots that look like the main one. */
  speakerShots: number;
  shots: number;
}

/**
 * The speaker is the look that fills the most time: the same framing, the same colours, again and again. Whatever
 * looks different is other footage. A video that never returns to one look has no speaker to tell from the rest.
 */
export function brollShare(shots: readonly Shot[], sameLook = 0.3): BrollReading {
  const total = shots.reduce((sum, shot) => sum + (shot.end - shot.start), 0);
  if (!shots.length || total <= 0) return { share: null, speakerShots: 0, shots: shots.length };
  const looks: Array<{ hist: Histogram; time: number; count: number }> = [];
  for (const shot of [...shots].sort((a, b) => b.end - b.start - (a.end - a.start))) {
    const look = looks.find((item) => histogramDistance(item.hist, shot.hist) < sameLook);
    if (look) { look.time += shot.end - shot.start; look.count += 1; } else looks.push({ hist: shot.hist, time: shot.end - shot.start, count: 1 });
  }
  const main = looks.reduce((best, look) => (look.time > best.time ? look : best));
  if (shots.length > 1 && main.count < 2 && main.time < total * 0.5) return { share: null, speakerShots: main.count, shots: shots.length };
  return { share: round(1 - main.time / total), speakerShots: main.count, shots: shots.length };
}

// ─── The cut as it stands: what is measured from a timeline, for refining ───

/** What a cut says about its maker's style. Taken after a first cut and again later; the difference is the person's own edits. */
export interface CutMeasure {
  wordsPerCaption: number | null;
  captionWeight: CaptionWeight | null;
  captionColor: string | null;
  captionEdge: CaptionEdge | null;
  /** Percent of picture height. */
  captionSize: number | null;
  captionPosition: CaptionPosition | null;
  pauseSeconds: number | null;
  cutsPerMinute: number;
  hook: HookPattern | null;
  seconds: number;
}

export interface CutInput {
  /** Start of each clip on a video track, in timeline seconds. */
  clipStarts: number[];
  seconds: number;
  /** Words in timeline time. */
  words: TimedWord[];
  captions: Array<{ text: string; wordCount: number; style?: CaptionStyleLike }>;
  /** The opening title, when there is one. */
  openingTitle?: string;
  frameHeight: number;
}

export interface CaptionStyleLike {
  fontFamily?: string;
  fontWeight?: "normal" | "bold";
  fontSize?: number;
  color?: string;
  backgroundColor?: string;
  position?: CaptionPosition;
  strokeWidth?: number;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
}

/** The edge a caption style draws: a box if it has a dark fill, an outline if it has a stroke, otherwise a shadow. */
export function edgeOf(style: CaptionStyleLike | undefined): CaptionEdge {
  if (!style) return "shadow";
  if ((style.strokeWidth ?? 0) > 0) return "outline";
  if (style.backgroundColor && style.backgroundColor !== "transparent" && !/rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0\s*\)/.test(style.backgroundColor)) return "box";
  return "shadow";
}

export function measureCut(input: CutInput): CutMeasure {
  const cuts = new Set(input.clipStarts.filter((start) => start > 0.05).map((start) => Math.round(start * 20) / 20)).size;
  const counts = input.captions.map((caption) => caption.wordCount).filter((count) => count > 0);
  const style = input.captions.find((caption) => caption.style)?.style;
  const pauses = pauseStats(input.words);
  const opening = input.openingTitle?.trim() || firstSentence(input.words);
  return {
    wordsPerCaption: counts.length ? Math.max(1, Math.round(counts.reduce((a, b) => a + b, 0) / counts.length)) : null,
    captionWeight: style ? (style.fontWeight === "normal" ? "regular" : "bold") : null,
    captionColor: style?.color ? toHex(style.color) : null,
    captionEdge: style ? edgeOf(style) : null,
    captionSize: style?.fontSize && input.frameHeight > 0 ? round((style.fontSize / input.frameHeight) * 100, 1) : null,
    captionPosition: style?.position ?? null,
    pauseSeconds: pauses.average,
    cutsPerMinute: cutsPerMinute(cuts, input.seconds),
    hook: opening ? classifyHook(opening) : null,
    seconds: round(input.seconds),
  };
}

export interface StyleChange {
  key: StyleKey;
  from: StyleValues[StyleKey] | null;
  to: StyleValues[StyleKey];
}

/** How far a number may drift before it counts as the person's edit rather than noise. */
const TOLERANCE: Partial<Record<StyleKey, number>> = { pauseSeconds: 0.1, captionSize: 0.5, cutsPerMinute: 1.5 };

/** What the person changed by hand between a cut as it was left and the cut now. */
export function changesBetween(before: CutMeasure, after: CutMeasure): StyleChange[] {
  const changes: StyleChange[] = [];
  const compare = <K extends StyleKey>(key: K, was: StyleValues[K] | null, now: StyleValues[K] | null) => {
    if (now === null || was === null) return;
    const tolerance = TOLERANCE[key];
    const differs = typeof now === "number" && typeof was === "number" ? Math.abs(now - was) > (tolerance ?? 0) : now !== was;
    if (differs) changes.push({ key, from: was, to: now });
  };
  compare("wordsPerCaption", before.wordsPerCaption, after.wordsPerCaption);
  compare("captionWeight", before.captionWeight, after.captionWeight);
  compare("captionColor", before.captionColor, after.captionColor);
  compare("captionEdge", before.captionEdge, after.captionEdge);
  compare("captionSize", before.captionSize, after.captionSize);
  compare("captionPosition", before.captionPosition, after.captionPosition);
  compare("pauseSeconds", before.pauseSeconds, after.pauseSeconds);
  compare("cutsPerMinute", before.cutsPerMinute, after.cutsPerMinute);
  compare("hook", before.hook, after.hook);
  return changes;
}

const LIMITS: Partial<Record<StyleKey, [number, number]>> = { wordsPerCaption: [1, 12], captionSize: [1, 20], pauseSeconds: [0.15, 3], cutsPerMinute: [0, 120] };

/** A number taken from a cut, held to what a style can say. */
export function withinLimits<K extends StyleKey>(key: K, value: StyleValues[K]): StyleValues[K] {
  const limits = LIMITS[key];
  return (limits && typeof value === "number" ? clamp(value, limits[0], limits[1]) : value) as StyleValues[K];
}

/** The style with each change taken in. Nothing the person did not change is touched. */
export function refinedValues(values: StyleValues, changes: readonly StyleChange[]): StyleValues {
  const next: StyleValues = { ...values };
  for (const change of changes) (next as Record<StyleKey, unknown>)[change.key] = withinLimits(change.key, change.to);
  return next;
}

// ─── Plain words ───

const COLOURS: Array<[string, [number, number, number]]> = [
  ["white", [255, 255, 255]], ["yellow", [255, 230, 0]], ["black", [0, 0, 0]], ["red", [235, 50, 50]], ["orange", [255, 140, 0]],
  ["green", [60, 200, 90]], ["blue", [50, 120, 255]], ["pink", [255, 105, 180]], ["purple", [150, 90, 230]], ["cyan", [0, 220, 230]], ["grey", [160, 160, 160]],
];

export function rgbOf(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return [255, 255, 255];
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** #rrggbb from a hex or an rgb()/rgba() colour. */
export function toHex(colour: string): string {
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(colour.trim());
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((part) => clamp(Number(part), 0, 255).toString(16).padStart(2, "0")).join("")}`;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(colour.trim());
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  return /^#[0-9a-f]{6}$/i.test(colour.trim()) ? colour.trim().toLowerCase() : "#ffffff";
}

export function colourName(hex: string): string {
  const [r, g, b] = rgbOf(hex);
  let best = COLOURS[0];
  let distance = Infinity;
  for (const entry of COLOURS) {
    const d = (entry[1][0] - r) ** 2 + (entry[1][1] - g) ** 2 + (entry[1][2] - b) ** 2;
    if (d < distance) { best = entry; distance = d; }
  }
  return best[0];
}

const EDGE_WORDS: Record<CaptionEdge, string> = { shadow: "a soft shadow", outline: "an outline", box: "a dark box" };
const POSITION_WORDS: Record<CaptionPosition, string> = { top: "at the top", center: "in the middle", bottom: "at the bottom" };

function seconds(value: number): string {
  return `${round(value, 2)} s`;
}

/** The style in a few plain lines. */
export function describeStyle(values: StyleValues): string[] {
  return [
    `Captions show ${values.wordsPerCaption} ${values.wordsPerCaption === 1 ? "word" : "words"} at a time.`,
    `Caption look: ${values.captionWeight === "bold" ? "bold" : "regular"} ${colourName(values.captionColor)} text with ${EDGE_WORDS[values.captionEdge]}, ${values.captionSize}% of the picture height, ${POSITION_WORDS[values.captionPosition]}.`,
    `Pauses are kept to ${seconds(values.pauseSeconds)} at most.`,
    `About ${values.cutsPerMinute} cuts a minute.`,
    values.hook === "straight-in" ? "It opens straight into the point." : `It opens with ${HOOK_LABEL[values.hook]}.`,
    values.brollShare === null ? "Other footage than the speaker: not worked out." : `Other footage than the speaker: ${Math.round(values.brollShare * 100)}% of the time.`,
    values.overlaysPerMinute === null ? "Graphics on screen: not detected." : `About ${values.overlaysPerMinute} graphics a minute.`,
  ];
}

export function valueText(key: StyleKey, value: StyleValues[StyleKey]): string {
  if (value === null) return key === "overlaysPerMinute" ? "not detected" : "not worked out";
  switch (key) {
    case "captionColor": return `${colourName(String(value))} (${value})`;
    case "hook": return HOOK_LABEL[value as HookPattern];
    case "brollShare": return `${Math.round(Number(value) * 100)}%`;
    case "pauseSeconds": return seconds(Number(value));
    case "captionSize": return `${value}% of the height`;
    case "captionEdge": return EDGE_WORDS[value as CaptionEdge];
    case "captionPosition": return POSITION_WORDS[value as CaptionPosition];
    default: return String(value);
  }
}

/** Keep a hand-typed value inside what can be used. Returns the value, or an error in plain words. */
export function checkValue(key: StyleKey, raw: unknown): { value: StyleValues[StyleKey] } | { error: string } {
  const number = (low: number, high: number, label: string, whole = false) => {
    const value = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(value) || value < low || value > high || (whole && !Number.isInteger(value))) return { error: `${label} must be ${whole ? "a whole number " : "a number "}from ${low} to ${high}.` };
    return { value: whole ? value : round(value, 2) };
  };
  switch (key) {
    case "wordsPerCaption": return number(1, 12, "Words in a caption", true);
    case "captionSize": return number(1, 20, "Caption size");
    case "pauseSeconds": return number(0.15, 3, "Longest pause");
    case "cutsPerMinute": return number(0, 120, "Cuts a minute");
    case "brollShare":
    case "overlaysPerMinute":
      if (raw === null || raw === "") return { value: null };
      return key === "brollShare" ? number(0, 1, "Footage that is not you") : number(0, 60, "Graphics a minute");
    case "captionWeight": return raw === "bold" || raw === "regular" ? { value: raw } : { error: "Caption weight is bold or regular." };
    case "captionEdge": return raw === "shadow" || raw === "outline" || raw === "box" ? { value: raw } : { error: "Caption edge is shadow, outline or box." };
    case "captionPosition": return raw === "top" || raw === "center" || raw === "bottom" ? { value: raw } : { error: "Caption position is top, center or bottom." };
    case "hook": return raw === "question" || raw === "bold-claim" || raw === "number" || raw === "straight-in" ? { value: raw } : { error: "How it opens is question, bold-claim, number or straight-in." };
    case "captionColor": return typeof raw === "string" && /^#?[0-9a-f]{6}$/i.test(raw.trim()) ? { value: toHex(raw.startsWith("#") ? raw : `#${raw}`) } : { error: "Caption colour is a six-digit hex such as #ffffff." };
  }
}
