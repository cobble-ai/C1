/**
 * The measured half of Cobble's judge (prompt 31): the rules of docs/taste/README.md that a computer can check, on what
 * is really on screen and when. It takes plain numbers, so it works the same on a cut from the timeline and on a
 * finished video somebody read off the screen. No opinion here: every finding has a time and what was measured.
 */
import { momentText, round1, type Finding } from "../cut-review/review-types";
import { normaliseText, normaliseWords, wordSimilarity, type MatchToken } from "../video-plan/plan-match-normalise";
import { longestStill, PHONE_SAFE, stillFor, TASTE, type TasteFor } from "./rules";

export interface TasteBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface TasteWord { readonly text: string; readonly start: number; readonly end: number }

/** Words drawn on the picture that are not captions. */
export interface TasteText {
  readonly id: string;
  /** A title is a heading; a graphic is a number, a list, a name; a chart has bars or a line. */
  readonly kind: "title" | "graphic" | "chart";
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /** Seconds it takes to arrive and to leave: it is not still then. */
  readonly arrive?: number;
  readonly leave?: number;
  /** Values a chart draws. */
  readonly values?: number;
  /** The person asked for this one: only what makes it unreadable is a finding. */
  readonly asked?: boolean;
  /** Shares of the frame. */
  readonly box?: TasteBox;
}

export interface TasteCaption { readonly start: number; readonly end: number; readonly text: string; readonly box?: TasteBox }

export interface TasteShot {
  readonly start: number;
  readonly end: number;
  /** Someone in it is talking to the camera. */
  readonly speaker: boolean;
  /** The voice heard is this shot's own. False for a picture over somebody else's words. */
  readonly own: boolean;
  /** It fills the frame with a drawn card, so there is nothing to frame. */
  readonly drawn?: boolean;
  /** The largest head at the middle of the shot, hair and chin included, in shares of the frame. It may run past the edge. */
  readonly face?: TasteBox | null;
  /** The share of the head above the picture's top edge, or above the footage's own. */
  readonly headCut?: number;
  /** Mean brightness, 0 to 1: the picture, and the face. */
  readonly light?: number;
  /** How bright the brightest fifth of it is. */
  readonly lit?: number;
  readonly faceLight?: number;
  /** A slow push, a pan, or anything else that really changes the picture. */
  readonly moves?: boolean;
  /** Times its own pixels. */
  readonly enlarged?: number;
  /** One of several shots inside one file: a finished video brought in whole, where the timeline can't tell who talks. */
  readonly inside?: boolean;
  /** Somebody looked and the head is well placed: their word goes over the numbers, in a video they finished themselves. */
  readonly headGood?: boolean;
  /** Someone talks in it, and no face was found. */
  readonly noFace?: boolean;
  /** What footage it is, to tell two shots of the same thing apart. */
  readonly source?: string;
  /** Meant to be held: a joke, something heartfelt. */
  readonly held?: boolean;
  /** The speaker's own shot under it is dark, cut off or without a face: it hides nothing worth seeing. */
  readonly better?: boolean;
  /** When the word that brings this picture in is said. */
  readonly wordAt?: number;
}

export interface TasteInput {
  readonly seconds: number;
  readonly frame: { readonly width: number; readonly height: number };
  readonly words: readonly TasteWord[];
  readonly captions: readonly TasteCaption[];
  readonly texts: readonly TasteText[];
  readonly shots: readonly TasteShot[];
  /** Whether there is footage that isn't somebody talking to the camera. */
  readonly hasBroll: boolean;
  readonly style?: TasteFor;
}

export interface TasteNumbers {
  readonly longestStill: number;
  /** Share of the time something other than the speaker is on screen. */
  readonly broll: number;
  readonly mostWords: number;
  readonly shots: number;
  /** Shots of someone talking whose face is where and as large as it should be, out of all of them. */
  readonly faces: { readonly good: number; readonly of: number };
}
export interface TasteReport { readonly findings: readonly Finding[]; readonly numbers: TasteNumbers }

const SMALL = new Set("a an the and or but of to in on at for by with from is are was were be been am it its this that these those i you we they he she my your our their me us them so as if then than not no do does did have has had will would can could just only very too".split(" "));
const countWords = (text: string): number => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
const isNumber = (word: string) => /^\d+(\.\d+)?$/.test(word);
/** A graphic's words without its numbers. */
const labelWords = (text: string): number => text.split(/\s+/).filter((word) => /\p{L}/u.test(word) && !/^[^\p{L}]*\d/u.test(word)).length;
/** The words that carry the meaning, numbers included. */
const meaning = (text: string): string[] => normaliseText(text).filter((word) => !SMALL.has(word));
const same = (a: string, b: string) => wordSimilarity(a, b, 4, 0.72, 0.9) > 0 || (a.length > 4 && b.length > 4 && a.slice(0, 5) === b.slice(0, 5));
const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.min(a.end, b.end) - Math.max(a.start, b.start);

/** When each meaningful word of a text is first said, near where the text is on screen. */
function saidAt(text: string, tokens: readonly MatchToken[], from: number, to: number): Array<{ word: string; at: number | null }> {
  return meaning(text).map((word) => {
    const near = tokens.filter((token) => same(token.norm, word)).sort((a, b) => away(a.start, from, to) - away(b.start, from, to))[0];
    return { word, at: near ? near.start : null };
  });
}
const away = (at: number, from: number, to: number) => (at < from ? from - at : at > to ? at - to : 0);

/**
 * The numbers for a tall and a wide frame: in a wide one a head and shoulders fill more of the height, and the eyes sit
 * a little higher.
 */
export function faceBounds(frame: { width: number; height: number }) {
  const wide = frame.width > frame.height;
  return wide ? { ...TASTE.face, least: 0.22, most: 0.62, good: 0.42 } : TASTE.face;
}

export type FaceFault = "low" | "high" | "small" | "large" | "cut" | "side";
/** What is wrong with where a face is, the worst first; empty when nothing is. */
export function faceFaults(face: TasteBox, frame: { width: number; height: number }, headCut = 0): FaceFault[] {
  const limit = faceBounds(frame);
  const middle = face.y + face.h / 2;
  const across = face.x + face.w / 2;
  const out: FaceFault[] = [];
  if (headCut > 0.15) out.push("cut");
  if (middle > limit.lowest) out.push("low");
  if (face.h < limit.least) out.push("small");
  else if (face.h > limit.most && headCut <= 0.15) out.push("large");
  if (middle < limit.highest && headCut <= 0.15) out.push("high");
  if (across < 0.2 || across > 0.8) out.push("side");
  return out;
}

const FACE_WORDS: Record<FaceFault, string> = {
  cut: "The top of the head is out of the picture",
  low: "The face sits low in the picture, with a lot of empty space above it",
  small: "The face is small, so on a phone nobody sees it",
  large: "The face fills too much of the picture",
  high: "The face is right at the top of the picture",
  side: "The face is at the edge of the picture",
};

/** Shots next to each other that no viewer would see as two: the same picture running on. */
export function joinShots(shots: readonly TasteShot[]): TasteShot[] {
  const out: TasteShot[] = [];
  for (const shot of shots) if (shot.end - shot.start > 0.04) out.push(shot);
  return out;
}

/** The same fault many times is one thing to say: the first two stay, and the first says how often it comes back. */
export function fewer(findings: readonly Finding[], most = 2): Finding[] {
  const count = new Map<string, number>();
  for (const item of findings) count.set(item.kind, (count.get(item.kind) ?? 0) + 1);
  const seen = new Map<string, number>();
  return findings.flatMap((item) => {
    const nth = (seen.get(item.kind) ?? 0) + 1, all = count.get(item.kind) ?? 1;
    seen.set(item.kind, nth);
    if (all <= most + 1) return [item];
    if (nth > 1) return [];
    return [{ ...item, text: `${item.text} It happens ${all - 1} more times.`, params: { ...item.params, more: all - 1 } }];
  });
}

export function measureTaste(input: TasteInput): TasteReport {
  const { style = {}, frame } = input;
  const pace = style.pace ?? 1;
  const tokens = normaliseWords(input.words);
  const shots = joinShots(input.shots);
  const out: Finding[] = [];
  const add = (kind: string, key: string, at: number, end: number | undefined, text: string, change: string, more: Partial<Finding> = {}) => {
    const from = Math.max(0, Math.min(at, input.seconds));
    out.push({
      id: `viewer:taste-${kind}:${key}`, lens: "viewer", kind: `taste-${kind}`, at: from, ...(end === undefined ? {} : { end: Math.min(input.seconds, Math.max(from, end)) }), text,
      fix: { kind: "ask", request: `At ${momentText(from)} in my cut: ${text} ${change} Make one change, and only that.` }, ...more,
      params: { when: momentText(from), ...more.params },
    });
  };
  const texts = [...input.texts].filter((item) => item.text.trim() && item.end > item.start).sort((a, b) => a.start - b.start);

  // Rules 2 to 5: what there is to read.
  for (const item of texts) {
    const named = item.text.replace(/\s+/g, " ").trim();
    const short = named.length > 40 ? `${named.slice(0, 38)}…` : named;
    const words = countWords(item.text);
    const still = Math.max(0, item.end - item.start - (item.arrive ?? 0) - (item.leave ?? 0));
    const need = stillFor(words, pace);
    if (still < need - 0.1) add("short", item.id, item.start, item.end, `“${short}” holds still for ${round1(still)} s. ${words === 1 ? "One word needs" : `${words} words need`} ${round1(need)} s.`, "Keep it up longer, or use fewer words.", { number: { value: round1(still), unit: "s", target: round1(need) }, params: { words: short, still: round1(still), need: round1(need) } });
    const under = input.captions.filter((cue) => cue.text.trim() && overlap(cue, item) > 0.1);
    if (under.length) add("captions-under", item.id, Math.max(item.start, under[0].start), Math.min(item.end, under[under.length - 1].end), `The captions keep going while “${short}” is on screen, so there are two things to read at once.`, "Stop the captions while it is up.", { top: item.start < 3, params: { words: short } });
    if (item.asked) continue;
    if (item.kind !== "title" && labelWords(item.text) > (style.graphicWords ?? TASTE.graphicWords)) {
      const count = labelWords(item.text);
      add("graphic-words", item.id, item.start, item.end, `“${short}” has ${count} words on top of its number. A viewer takes in ${style.graphicWords ?? TASTE.graphicWords}.`, "Use fewer words.", { number: { value: count, unit: "words", target: style.graphicWords ?? TASTE.graphicWords }, params: { words: short, count, most: style.graphicWords ?? TASTE.graphicWords } });
    }
    if (item.kind === "chart" && item.values !== undefined && item.values < 3) add("chart", item.id, item.start, item.end, `A chart for ${item.values === 1 ? "one number" : "two numbers"} takes longer to read than the ${item.values === 1 ? "number" : "numbers"}.`, "Show the one number that matters, when it is said, or nothing.", { params: { values: item.values } });
    if (!tokens.length) continue;
    // Rule 4: a graphic waits for its word. A number counts most: nothing gives a point away like the number itself.
    const said = saidAt(item.text, tokens, item.start, item.end);
    const heard = said.filter((word) => word.at !== null) as Array<{ word: string; at: number }>;
    const numbers = heard.filter((word) => isNumber(word.word));
    const later = (numbers.length ? numbers : item.kind === "title" ? [] : heard).filter((word) => word.at > item.start + TASTE.earliest + 0.1 && word.at < item.end + 6).sort((a, b) => b.at - a.at);
    const first = heard.length ? Math.min(...heard.map((word) => word.at)) : null;
    const early = numbers.length ? later[0] : item.kind !== "title" && first !== null && first > item.start + TASTE.earliest + 0.1 ? later[later.length - 1] : undefined;
    if (early) add("early", item.id, item.start, early.at, `“${short}” is up ${round1(early.at - item.start)} s before “${early.word}” is said, so it gives the point away.`, "Start it on the word.", { top: numbers.length > 0, number: { value: round1(early.at - item.start), unit: "s", target: TASTE.earliest }, params: { words: short, word: early.word, early: round1(early.at - item.start) } });
    // Rule 2: a title says what is being said now.
    const now = said.filter((word) => word.at !== null && word.at > item.start - 1.2 && word.at < item.end + 1.2).length;
    if (item.kind === "title" && said.length && now / said.length < 0.5 && tokens.some((token) => overlap(token, item) > 0)) add("title-differs", item.id, item.start, item.end, `The title says “${short}” while something else is being said.`, "Take the title away, or make it the words being said.", { top: item.start < 3, params: { words: short } });
  }
  for (let i = 1; i < texts.length; i += 1) {
    const [a, b] = [texts[i - 1], texts[i]];
    if (overlap(a, b) > 0.15) add("two-texts", `${a.id}-${b.id}`, b.start, Math.min(a.end, b.end), "Two graphics are on screen at the same time.", "Show one, then the other.");
  }

  // Rules 6 to 11: the pictures.
  const longest = longestStill(style);
  let stillest = 0;
  // A finished video that cuts quickly all the way does it on purpose; only a picture much shorter than its own others is a flash.
  const lengths = shots.filter((shot) => shot.inside && !shot.own).map((shot) => shot.end - shot.start).sort((a, b) => a - b);
  const flash = lengths.length > 5 ? Math.min(TASTE.brollSeconds, lengths[Math.floor(lengths.length / 2)] * 0.4) : TASTE.brollSeconds;
  shots.forEach((shot, i) => {
    const key = String(Math.round(shot.start * 10));
    const length = shot.end - shot.start;
    if (!shot.moves) {
      stillest = Math.max(stillest, length);
      if (length > longest + 0.25 && !shot.held) add("still-shot", key, shot.start, shot.end, `Nothing new to see for ${round1(length)} s: one shot that doesn't change.`, "Show what is being said there, or push in slowly.", { number: { value: round1(length), unit: "s", target: longest }, params: { seconds: round1(length), most: longest } });
    }
    if (!shot.own && !shot.drawn) {
      if (length < flash - 0.05 && !(length >= 0.8 && shot.end > input.seconds - 0.1)) add("broll-short", key, shot.start, shot.end, `A picture that is up for ${round1(length)} s is only a flash.`, "Hold it longer, or leave it out.", { number: { value: round1(length), unit: "s", target: TASTE.brollSeconds }, params: { seconds: round1(length) } });
      if (shot.speaker) add("talking-under", key, shot.start, shot.end, "You are talking to the camera in this shot, but the voice is saying something else.", "Use a shot where nobody talks to the camera.");
      if (shot.wordAt !== undefined && shot.wordAt - shot.start > TASTE.earliest + 0.2) add("picture-early", key, shot.start, shot.wordAt, `The picture comes ${round1(shot.wordAt - shot.start)} s before the words it belongs to.`, "Start it on the word.", { number: { value: round1(shot.wordAt - shot.start), unit: "s", target: TASTE.earliest }, params: { seconds: round1(shot.wordAt - shot.start) } });
    }
    if (shot.drawn) return;
    if (shot.speaker && shot.own && shot.face && !shot.headGood) {
      const faults = faceFaults(shot.face, frame, shot.headCut);
      if (faults.length) add(`face-${faults[0]}`, key, shot.start, shot.end, `${FACE_WORDS[faults[0]]}.`, "Frame it on the face.", { detail: `the head is ${Math.round(shot.face.h * 100)}% of the height, its middle ${Math.round((shot.face.y + shot.face.h / 2) * 100)}% down`, top: faults[0] === "cut" });
    }
    if (shot.own && shot.noFace) add("face-gone", key, shot.start, shot.end, "Somebody is talking here and their face can't be seen.", "Use a shot that shows the face, or cover it with what is being talked about.");
    const dark = shot.faceLight !== undefined && shot.speaker && shot.faceLight < TASTE.dark.face ? "face" : shot.light !== undefined && shot.light < TASTE.dark.picture && (shot.speaker || (shot.lit ?? 0) < TASTE.dark.lit) && !(shot.inside && length < 1.5) ? "picture" : null;
    if (dark) add("dark", key, shot.start, shot.end, dark === "face" ? "The face is too dark to see." : "The shot is too dark to see.", "Use a brighter shot, or lift the shadows a little.", { top: shot.start < 0.5, number: { value: Math.round((dark === "face" ? shot.faceLight! : shot.light!) * 100) / 100, unit: "", target: dark === "face" ? TASTE.dark.face : TASTE.dark.picture }, params: { what: dark } });
    if (shot.enlarged !== undefined && shot.enlarged > TASTE.enlarge + 0.02) add("enlarged", key, shot.start, shot.end, `This shot is blown up to ${round1(shot.enlarged)} times its own size, so it looks soft.`, "Show more of it.", { number: { value: Math.round(shot.enlarged * 100) / 100, unit: "×", target: TASTE.enlarge }, params: { times: Math.round(shot.enlarged * 100) / 100 } });
    // Rule 11: two shots of the same person, the same size and place, look like a mistake.
    const before = shots[i - 1];
    if (before && !before.drawn && before.speaker && shot.speaker && before.face && shot.face && Math.abs(before.end - shot.start) < 0.1) {
      const size = Math.abs(shot.face.h - before.face.h) / Math.max(shot.face.h, before.face.h);
      const moved = Math.hypot(shot.face.x + shot.face.w / 2 - before.face.x - before.face.w / 2, shot.face.y + shot.face.h / 2 - before.face.y - before.face.h / 2);
      if (size < TASTE.differ && moved < 0.06 && shot.source !== undefined && shot.source === before.source) add("alike", key, shot.start, undefined, "This cut goes to almost the same picture, so it looks like a mistake.", "Make one of the two closer.");
    }
  });

  // Rule 7: how much of the video shows something else than the speaker talking.
  const talked = shots.some((shot) => shot.speaker && shot.own);
  const covered = shots.filter((shot) => !shot.own && !shot.drawn).reduce((sum, shot) => sum + shot.end - shot.start, 0) / Math.max(0.001, input.seconds);
  const hiding = shots.filter((shot) => !shot.own && !shot.drawn && !shot.better).reduce((sum, shot) => sum + shot.end - shot.start, 0) / Math.max(0.001, input.seconds);
  const target = style.broll ?? TASTE.broll.good;
  const least = style.broll !== undefined ? style.broll * 0.6 : TASTE.broll.least;
  const most = (style.broll ?? 0) >= TASTE.broll.most ? 1 : style.broll !== undefined ? Math.max(style.broll * 1.6, style.broll + 0.15) : TASTE.broll.most;
  if (talked && !style.noBroll && input.seconds > 6) {
    const share = Math.round(covered * 100);
    if (input.hasBroll && covered < least - 0.01) add("broll-little", "all", 0, undefined, `Something other than the speaker is on screen for ${share}% of the video. About ${Math.round(target * 100)}% is right when there is footage.`, "Show what is being said on one more line.", { number: { value: share, unit: "%", target: Math.round(target * 100) }, params: { share, target: Math.round(target * 100) } });
    else if (hiding > most + 0.03 && !shots.some((shot) => shot.inside)) add("broll-much", "all", 0, undefined, `The speaker is hidden for ${share}% of the video.`, "Show the face on one more line.", { number: { value: share, unit: "%", target: Math.round(target * 100) }, params: { share, target: Math.round(target * 100) } });
  }

  // The phone's own buttons sit over the bottom and the right of a tall video.
  const safe = frame.height > frame.width ? PHONE_SAFE.tall : PHONE_SAFE.wide;
  const outside = [...texts.filter((item) => !item.asked), ...input.captions.map((cue, i) => ({ ...cue, id: `caption-${i}` }))].find((item) => item.box && (item.box.x < safe.left - 0.01 || item.box.x + item.box.w > safe.right + 0.03 || item.box.y < safe.top - 0.02 || item.box.y + item.box.h > safe.bottom + 0.01));
  if (outside) add("unsafe", outside.id, outside.start, outside.end, "Some words sit where a phone puts its own buttons.", "Move them in.");

  const at = [...new Set([...texts, ...input.captions].flatMap((item) => [item.start + 0.05, item.end - 0.05]))];
  const mostWords = Math.max(0, ...at.map((time) => [...texts, ...input.captions].filter((item) => item.start <= time && item.end > time).reduce((sum, item) => sum + countWords(item.text), 0)));
  const faces = shots.filter((shot) => shot.speaker && shot.own && shot.face);
  return {
    findings: out.sort((a, b) => Number(b.top ?? false) - Number(a.top ?? false) || a.at - b.at),
    numbers: { longestStill: round1(stillest), broll: Math.round(covered * 100) / 100, mostWords, shots: shots.length, faces: { good: faces.filter((shot) => shot.headGood || !faceFaults(shot.face!, frame, shot.headCut).length).length, of: faces.length } },
  };
}
