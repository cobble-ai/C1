/**
 * What a canvas is sent: the plan, read fresh every time it changes (the plan is the truth; a canvas keeps no copy),
 * with lengths from estimateLength, the done ticks, the brief, the person's style in words, studied reels (frames as
 * Blobs, which the canvas turns into its own blob: URLs) and the last video's lines for Compare.
 */
import {
  estimateLength,
  usableRadio,
  BREATH_SECONDS,
  LAYOUT_IDS,
  LAYOUT_NAMES,
  lineLabels,
  type LayoutId,
  type PlanLine,
  type Project,
  type ProjectVideoPlan,
  type SpeakingRate,
} from "@openreel/core";
import { describeStyle } from "../../services/style/style-profile";
import type { CanvasData, CanvasLine, CanvasReel } from "./canvas-types";
import { lineDoneKey } from "./canvas-validate";

/** A-roll: the speaker is the picture. B-roll: something else is, with the voice under it. */
export const rollOf = (layout: LayoutId): "a" | "b" => (layout === "face-close" || layout === "face-full" ? "a" : "b");

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface CanvasExtras {
  readonly style?: CanvasData["style"];
  readonly reels?: readonly CanvasReel[];
  readonly lastVideo?: CanvasData["lastVideo"];
  readonly beside?: CanvasData["beside"];
  readonly username?: string;
  readonly review?: CanvasData["review"];
  readonly memory?: CanvasData["memory"];
  /** Clip thumbnails by line id (Blobs, or data: URLs). */
  readonly thumbs?: Readonly<Record<string, string | Blob>>;
}

export function canvasLines(state: ProjectVideoPlan | undefined, rate: SpeakingRate, thumbs: CanvasExtras["thumbs"] = {}): CanvasLine[] {
  const lines = state?.plan.lines ?? [];
  const labels = lineLabels(lines);
  const ticks = state?.checklist ?? {};
  let start = 0;
  return lines.map((line: PlanLine, i) => {
    // Prompt 23: a line read out (the radio edit) runs as long as it was spoken; the rest are estimates.
    const heard = usableRadio(line, state?.radio);
    const seconds = round1(heard ? heard.seconds + BREATH_SECONDS : estimateLength([line], rate).seconds);
    const out: CanvasLine = {
      id: line.id,
      label: labels[i],
      role: line.role,
      text: line.text,
      layout: line.layout,
      layoutName: LAYOUT_NAMES[line.layout],
      shotNote: line.shotNote ?? "",
      seconds,
      start: round1(start),
      roll: rollOf(line.layout),
      done: Boolean(ticks[lineDoneKey(line.id)]),
      yours: line.editedByPerson,
      ...(thumbs[line.id] ? { thumb: thumbs[line.id] as string } : {}),
    };
    start += seconds;
    return out;
  });
}

export function buildCanvasData(input: {
  canvas: { id: string; title: string };
  project: Pick<Project, "name" | "videoPlan">;
  rate: SpeakingRate;
  theme: "light" | "dark";
  extras?: CanvasExtras;
}): CanvasData {
  const state = input.project.videoPlan;
  const extras = input.extras ?? {};
  const lines = canvasLines(state, input.rate, extras.thumbs);
  const last = lines.at(-1);
  const brief = state?.plan.brief;
  return {
    canvas: { id: input.canvas.id, title: input.canvas.title },
    video: { name: input.project.name },
    brief: {
      ...(brief?.story?.text ? { story: brief.story.text } : {}),
      ...(brief?.angle?.text ? { angle: brief.angle.text } : {}),
      ...(brief?.format?.text ? { format: brief.format.text } : {}),
      ...(brief?.hook?.text ? { hook: brief.hook.text } : {}),
    },
    lines,
    totalSeconds: last ? round1(last.start + last.seconds) : 0,
    wordsPerSecond: input.rate.wordsPerSecond,
    layouts: LAYOUT_IDS.map((id) => ({ id, name: LAYOUT_NAMES[id] })),
    ...(extras.style ? { style: extras.style } : {}),
    reels: extras.reels ?? [],
    ...(extras.lastVideo ? { lastVideo: extras.lastVideo } : {}),
    ...(extras.beside ? { beside: extras.beside } : {}),
    ...(extras.review ? { review: extras.review } : {}),
    ...(extras.memory ? { memory: extras.memory } : {}),
    ...(extras.username ? { username: extras.username } : {}),
    theme: input.theme,
  };
}

/** The person's style in words, for a canvas (captions first: Phone preview draws them). */
export function styleForCanvas(style: { name: string; values: Parameters<typeof describeStyle>[0] } | undefined): CanvasData["style"] | undefined {
  if (!style) return undefined;
  const words = describeStyle(style.values);
  return { name: style.name, captions: words.slice(0, 2).join(" "), notes: words.slice(2).join(" ") };
}

/** A transcript cut into timed pieces of about a sentence, spread over the reel's length. */
export function reelShots(transcript: string | undefined, seconds: number | undefined): CanvasReel["shots"] {
  const text = (transcript ?? "").trim();
  if (!text) return [];
  const pieces = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean).slice(0, 40);
  const words = pieces.map((p) => p.split(/\s+/).length);
  const total = words.reduce((a, b) => a + b, 0) || 1;
  const length = seconds && seconds > 0 ? seconds : total / 2.5;
  let at = 0;
  return pieces.map((piece, i) => {
    const span = (words[i] / total) * length;
    const shot = { start: round1(at), end: round1(at + span), text: piece };
    at += span;
    return shot;
  });
}
