/**
 * The shot log (prompt 31): what is in every clip, moment by moment. Where it changes, who is there and how large, how
 * bright and how steady is measured on the person's computer; what it shows is said by their own Claude, from one small
 * picture of each moment. B-roll is chosen from it by what it means, and a shot nobody could see is never chosen.
 */
import type { TasteBox } from "./measure";
import { TASTE } from "./rules";

export type ShotTrouble = "dark" | "shaky" | "cut-off" | "no-face" | "too-close" | "sideways" | "setting-up";
export interface ShotMoment {
  readonly start: number;
  readonly end: number;
  /** In a few plain words, from somebody who looked. Without it nobody has. */
  readonly shows?: string;
  /** The second of the picture they looked at: what it shows is sure there, and a guess further on. */
  readonly seenAt?: number;
  readonly size?: "close" | "medium" | "wide";
  /** Somebody in it talks to the camera. */
  readonly speaker?: boolean;
  /** Words that are really there, on a wall or a screen. */
  readonly words?: string;
  /** The middle of what the shot is about, 0 to 1 of the footage. */
  readonly focus?: { readonly x: number; readonly y: number };
  /** How much of the footage's width that takes. */
  readonly part?: number;
  /** The largest head, hair and chin included, 0 to 1 of the footage. */
  readonly head?: TasteBox;
  readonly light: number;
  /** How bright its brightest fifth is. */
  readonly lit?: number;
  /** Where that bright part is, 0 to 1 of the footage: in a dark room, what there is to see. */
  readonly litBox?: TasteBox;
  readonly faceLight?: number;
  /** The average camera shake between two pictures, as a share of the frame. */
  readonly shake: number;
  readonly moves?: boolean;
  readonly trouble?: readonly ShotTrouble[];
}
export interface ShotLog {
  readonly version: 1;
  readonly mediaId: string;
  readonly name: string;
  readonly seconds: number;
  readonly width: number;
  readonly height: number;
  readonly still?: boolean;
  readonly moments: readonly ShotMoment[];
  /** Pictures somebody looked at, and whether their words are in. */
  readonly looked: number;
  readonly described: boolean;
}

/** What is wrong with a moment, in the order a viewer would mind. */
export function troubleOf(moment: Pick<ShotMoment, "light" | "lit" | "faceLight" | "shake" | "head">, talking: boolean, shaky: number, headCut = 0): ShotTrouble[] {
  return [
    ...((moment.light < TASTE.dark.picture && (talking || (moment.lit ?? 0) < TASTE.dark.lit)) || (talking && moment.faceLight !== undefined && moment.faceLight < TASTE.dark.face) ? ["dark" as const] : []),
    ...(talking && !moment.head ? ["no-face" as const] : []),
    ...(headCut > 0.15 ? ["cut-off" as const] : []),
    ...(talking && moment.head && moment.head.h > TASTE.face.most * 1.3 ? ["too-close" as const] : []),
    ...(moment.shake > shaky ? ["shaky" as const] : []),
  ];
}

/** What is seen at a second. Where one moment ends and another begins, it is the one that begins. */
export const momentAt = (log: ShotLog | undefined, seconds: number): ShotMoment | undefined =>
  [...(log?.moments ?? [])].reverse().find((moment) => seconds >= moment.start - 0.01) ?? log?.moments[0];
/** How far it can go on from a second before something nobody should see. */
export function goodUntil(log: ShotLog, seconds: number): number {
  const from = momentAt(log, seconds);
  let end = from?.end ?? log.seconds;
  for (const moment of log.moments) if (from && moment.start >= from.end - 0.01) { if (moment.trouble?.length || moment.speaker) break; end = moment.end; }
  return end;
}

/**
 * Footage filmed the other way round shows only a slice of itself in a tall video. Where what it is about is wider than
 * that slice, or the slice has to be blown up to fill the frame, nobody would see it: trouble, like the dark.
 */
export function fitted(log: ShotLog, frame: { readonly width: number; readonly height: number }): ShotLog {
  const slice = (frame.width / frame.height) / (log.width / Math.max(1, log.height));
  if (slice >= 0.6) return log;
  const soft = Math.max(frame.width / Math.max(1, log.width), frame.height / Math.max(1, log.height)) > TASTE.enlarge * 1.1;
  return { ...log, moments: log.moments.map((moment) => (soft || (moment.part ?? 0) > slice * 1.35 ? { ...moment, trouble: [...(moment.trouble ?? []), "sideways" as const] } : moment)) };
}

/** One clip as lines of text: what an agent reads to choose from. */
export function logText(log: ShotLog, kind?: string, talking = false): string {
  // Somebody talking to the camera is one shot to choose by: the words choose the place in it.
  if (talking && log.moments.length > 1) return logText({ ...log, moments: [{ ...(log.moments.find((moment) => moment.shows) ?? log.moments[0]), start: 0, end: log.seconds }] }, kind);
  // A voice in a clip in which nobody is seen talking: a picture like any other.
  if (talking && log.described && log.moments.every((moment) => moment.speaker === false)) kind = "(a voice is heard, nobody is seen talking)";
  const head = `${log.mediaId} "${log.name}" ${kind ?? ""} ${log.still ? "a photo" : `${Math.round(log.seconds * 10) / 10} s`}, ${log.width}×${log.height}`.replace(/\s+/g, " ");
  // Without a speaker there is no face to miss.
  const trouble = (moment: ShotMoment) => (moment.trouble ?? []).filter((one) => one !== "no-face" || moment.speaker !== false);
  return [head, ...log.moments.map((moment) => {
    const facts = [
      moment.shows ?? "not looked at yet", moment.size, moment.speaker ? "talks to the camera" : "", moment.words ? `reads “${moment.words}”` : "",
      trouble(moment).length ? `TROUBLE: ${trouble(moment).join(", ")}` : "", moment.moves ? "the camera moves" : "",
      moment.seenAt !== undefined && moment.end - moment.start > 4 ? `seen at ${Math.round(moment.seenAt * 10) / 10} s` : "",
    ].filter(Boolean).join("; ");
    return `  ${Math.round(moment.start * 10) / 10}-${Math.round(moment.end * 10) / 10} s: ${facts}`;
  })].join("\n");
}
