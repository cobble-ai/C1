import type { Subtitle } from "../types/timeline";
import type { TextClip } from "../text/types";
import { DEFAULT_TEXT_STYLE } from "../text/types";
import type { SeqCaption, SeqTitle } from "./model";
import { fpsOf, secondsToFrames, type FrameRate } from "./timecode";

/**
 * Shared title / caption helpers: the project -> neutral conversions, colour text parsing, and the
 * SubRip (.srt) writer and reader the xmeml sidecar uses.
 */

const hex2 = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");

/** `#rgb`, `#rrggbb`, `rgb(...)` or `rgba(...)` as `#rrggbb`; undefined when it is something else (named, gradient...). */
export function toHexColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const v = value.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) return `#${m[1].split("").map((c) => c + c).join("").toLowerCase()}`;
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(v);
  if (m) return `#${m[1].toLowerCase()}`;
  m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)/i.exec(v);
  if (m) return `#${hex2(Number(m[1]))}${hex2(Number(m[2]))}${hex2(Number(m[3]))}`;
  return undefined;
}

/** `#rrggbb` as 0..255 channels. */
export function hexChannels(hex: string | undefined): [number, number, number] | undefined {
  const h = toHexColor(hex);
  if (!h) return undefined;
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

export const channelsToHex = (r: number, g: number, b: number): string => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** Fraction (0..1, y down) as written by the formats, kept to 4 decimals. */
export const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Plain-words list of what a text clip has that the interchange formats do not carry. */
export function titleLosses(clip: TextClip): string[] {
  const lost: string[] = [];
  if (clip.animation && clip.animation.preset !== "none") lost.push("animation");
  if (clip.emphasisAnimation) lost.push("emphasis animation");
  if (clip.scroll) lost.push("scrolling");
  if (clip.text3d?.enabled) lost.push("3D extrusion");
  const s = clip.style;
  if (s.strokes?.length || (s.strokeColor && s.strokeWidth && (s.strokeColor !== DEFAULT_TEXT_STYLE.strokeColor || s.strokeWidth !== DEFAULT_TEXT_STYLE.strokeWidth))) lost.push("outline");
  if (s.shadowColor && (s.shadowBlur || s.shadowOffsetX || s.shadowOffsetY)) lost.push("shadow");
  if (s.backgroundColor || s.backgroundBox) lost.push("background box");
  if (s.fill && s.fill.type !== "solid") lost.push("gradient fill");
  if ((clip.runs?.length ?? 0) > 1) lost.push("per-letter styling");
  if (clip.effects?.length) lost.push("effects");
  if (clip.keyframes?.length) lost.push("keyframes");
  if (clip.blendMode && clip.blendMode !== "normal") lost.push("blend mode");
  const t = clip.transform;
  if (Math.abs(t.scale.x - 1) > 1e-6 || Math.abs(t.scale.y - 1) > 1e-6 || Math.abs(t.rotation) > 1e-6) lost.push("scale and rotation");
  if (t.opacity !== undefined && Math.abs(t.opacity - 1) > 1e-6) lost.push("opacity");
  return lost;
}

export function titleFromTextClip(clip: TextClip, rate: FrameRate): SeqTitle {
  const s = clip.style;
  const solid = s.fill && s.fill.type === "solid" ? s.fill.color : undefined;
  const color = toHexColor(solid ?? s.color);
  const startFrame = Math.max(0, secondsToFrames(clip.startTime, rate));
  const endFrame = Math.max(startFrame + 1, secondsToFrames(clip.startTime + clip.duration, rate));
  const weight = s.fontWeight;
  const bold = weight === "bold" || (typeof weight === "number" && weight >= 600);
  const lost = titleLosses(clip);
  return {
    id: clip.id,
    text: clip.text,
    startFrame,
    endFrame,
    position: { x: round4(clip.transform.position.x), y: round4(clip.transform.position.y) },
    ...(color ? { color } : {}),
    fontFamily: s.fontFamily,
    fontSize: s.fontSize,
    ...(bold ? { bold } : {}),
    ...(s.fontStyle === "italic" ? { italic: true } : {}),
    ...(s.textAlign === "left" || s.textAlign === "right" || s.textAlign === "center" ? { align: s.textAlign } : {}),
    ...(lost.length ? { lost } : {}),
  };
}

export function captionFromSubtitle(sub: Subtitle, rate: FrameRate): SeqCaption {
  const startFrame = Math.max(0, secondsToFrames(sub.startTime, rate));
  const endFrame = Math.max(startFrame + 1, secondsToFrames(sub.endTime, rate));
  const styled = !!(sub.words?.length || sub.style || sub.animationStyle);
  return {
    text: sub.text,
    startFrame,
    endFrame,
    ...(sub.language ? { language: sub.language } : {}),
    ...(sub.speaker ? { speaker: sub.speaker } : {}),
    ...(styled ? { styleLost: true } : {}),
  };
}

/** Plain text of a caption or title in its XML / JSON form: CR and LF normalised to "\n". */
export const normalizeText = (text: string): string => text.replace(/\r\n?/g, "\n");

// ── SubRip ────────────────────────────────────────────────────────────────

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

export function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor((ms % 3600000) / 60000))}:${pad(Math.floor((ms % 60000) / 1000))},${pad(ms % 1000, 3)}`;
}

/** SubRip text for the captions, cues in time order. */
export function captionsToSrt(captions: readonly SeqCaption[], rate: FrameRate): string {
  const fps = fpsOf(rate);
  return [...captions]
    .sort((a, b) => a.startFrame - b.startFrame)
    .map((c, i) => `${i + 1}\n${srtTime(c.startFrame / fps)} --> ${srtTime(c.endFrame / fps)}\n${normalizeText(c.text).trim()}\n`)
    .join("\n");
}

const SRT_TIME = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/;

const srtSeconds = (m: RegExpExecArray): number => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000;

/** Cues of a SubRip file as captions in frames of `rate`. */
export function parseSrt(text: string, rate: FrameRate, language?: string): SeqCaption[] {
  const fps = fpsOf(rate);
  const out: SeqCaption[] = [];
  const blocks = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((l, i, all) => !(i === all.length - 1 && l === ""));
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const [from, to] = lines[at].split("-->");
    const a = SRT_TIME.exec(from.trim());
    const b = SRT_TIME.exec(to.trim());
    if (!a || !b) continue;
    const body = lines.slice(at + 1).join("\n").trim();
    if (!body) continue;
    const startFrame = Math.max(0, Math.round(srtSeconds(a) * fps));
    const endFrame = Math.max(startFrame + 1, Math.round(srtSeconds(b) * fps));
    out.push({ text: body, startFrame, endFrame, ...(language ? { language } : {}) });
  }
  return out;
}

/** The language tag in a sidecar file name: "talk.es.srt" -> "es". Undefined when there is none. */
export function languageOfSrtName(filename: string): string | undefined {
  const m = /\.([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.srt$/i.exec(filename);
  return m ? m[1] : undefined;
}

/** Captions grouped by language, "" for cues without one; groups keep first-seen order. */
export function groupByLanguage(captions: readonly SeqCaption[]): Map<string, SeqCaption[]> {
  const groups = new Map<string, SeqCaption[]>();
  for (const c of captions) {
    const key = c.language ?? "";
    const list = groups.get(key) ?? [];
    list.push(c);
    groups.set(key, list);
  }
  return groups;
}
