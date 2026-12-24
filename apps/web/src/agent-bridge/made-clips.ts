/**
 * Made clips (prompt 27): clips on the timeline whose picture is drawn by code. They are the editor's own code
 * overlays with their settings named (`made`), so the sandbox, the renderer, the timeline, undo, checkpoints and
 * exports are the ones that were there. Shared by the agent's tools and the Edit panel.
 */
import {
  ASSUMED_FACE, drawnRect, figuresIn, madeTemplate, MADE_FONTS, MADE_LOOK, MADE_LOOK_FIELDS, PLAN_LINE_META_KEY, readLayoutFromTracks, STILL_TO_FILM,
  type CodeOverlay, type MadeField, type MadeLook, type OverlayParam, type Project,
} from "@openreel/core";
import { knownLines } from "../services/buddy/knows";
import { numbersIn } from "../services/buddy/words";
import { journeyOf } from "../services/journey";
import { useProfileStore } from "../stores/profile-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { activeStyle } from "../stores/style-store";
import { usePanel } from "./agent-panel";
import { madeSetup } from "./made-fonts";
import { renderInSandbox } from "./overlay-sandbox";
import { cutWords } from "./style-cut";

export const madeClips = (project: Project): CodeOverlay[] => (project.codeOverlays ?? []).filter((overlay) => overlay.made);
export const madeById = (project: Project, id: string | undefined): CodeOverlay | undefined => madeClips(project).find((overlay) => overlay.id === id);

const hex = (color: string | undefined): string | undefined => {
  if (!color) return undefined;
  if (/^#[\da-f]{6}$/i.test(color)) return color.toUpperCase();
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(color);
  return rgb ? `#${rgb.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`.toUpperCase() : undefined;
};

/** The video's own look: its captions' font and colours, else the person's style, else plain white. */
export function videoLook(project: Project): Record<string, OverlayParam> {
  const cue = (project.timeline.subtitles ?? []).find((item) => item.style)?.style;
  const style = activeStyle()?.values;
  const color = hex(cue?.color) ?? hex(style?.captionColor) ?? "#FFFFFF";
  const font = cue?.fontFamily.split(",")[0].replace(/["']/g, "").trim() ?? "";
  const boxed = cue ? hex(cue.backgroundColor) : undefined;
  return {
    color,
    accent: hex(cue?.highlightColor) ?? color,
    ...((MADE_FONTS as readonly string[]).includes(font) ? { font } : {}),
    ...(boxed && cue?.backgroundColor !== "transparent" ? { backgroundColor: boxed === "#000000" ? "#101010" : boxed } : {}),
  };
}

/** Light text on a light card, or dark on dark, reads as nothing: the card turns the other way. */
export function readable(params: Record<string, OverlayParam>): Record<string, OverlayParam> {
  const light = (value: OverlayParam | undefined) => {
    const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(value));
    if (!parts) return 0;
    const [r, g, b] = parts.slice(1).map((part) => { const v = parseInt(part, 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  if (params.background === "none") return params;
  const [a, b] = [light(params.color), light(params.backgroundColor)].sort((x, y) => y - x);
  if ((a + 0.05) / (b + 0.05) >= 3) return params;
  return { ...params, backgroundColor: light(params.color) > 0.3 ? "#101010" : "#F4F4F4" };
}

const lookKeys = new Set(MADE_LOOK_FIELDS.map((field) => field.key));

/** Each setting as its field says: "1,200" for a number field is 1200, a list is lines. A string says what is wrong. */
export function settingsFor(fields: readonly MadeField[], given: Record<string, OverlayParam>): { params: Record<string, OverlayParam> } | { error: string } {
  const params: Record<string, OverlayParam> = {};
  for (const [key, raw] of Object.entries(given)) {
    const field = fields.find((item) => item.key === key);
    if (!field) return { error: `There is no setting ${key}. The settings are ${fields.map((item) => item.key).join(", ")}.` };
    let value = raw;
    if (field.type === "number") {
      const parsed = typeof raw === "number" ? raw : Number(String(raw).replace(/[,\s]/g, "").replace("−", "-"));
      if (!Number.isFinite(parsed)) return { error: `${key} must be a number.` };
      if ((field.min !== undefined && parsed < field.min) || (field.max !== undefined && parsed > field.max)) return { error: `${key} must be ${field.min ?? "anything"} to ${field.max ?? "anything"}.` };
      value = parsed;
    } else if (field.type === "lines") value = (Array.isArray(raw) ? raw : String(raw).split("\n")).map((row) => row.trim()).filter(Boolean);
    else if (field.type === "color") {
      const color = hex(String(raw));
      if (!color) return { error: `${key} must be a colour such as #FF8A00.` };
      value = color;
    } else if (field.type === "choice" && !field.options?.includes(String(raw))) return { error: `${key} is one of ${field.options?.join(", ")}.` };
    else if (field.type === "font" && !(MADE_FONTS as readonly unknown[]).includes(raw)) return { error: `font is one of ${MADE_FONTS.join(", ")}.` };
    else if (field.type === "switch") value = raw === true || raw === "true";
    else if (field.type === "text") value = String(raw);
    params[key] = value;
  }
  return { params };
}

/** Whether these settings can be drawn, and what the finished picture says: drawn at the frame's own size. */
export interface MadeReading { error?: string; texts: Array<{ text: string; px: number }>; box?: { x: number; y: number; w: number; h: number } }

export const frameOf = (project: Project) => ({ width: Math.max(2, Math.round(project.settings.width || 1080)), height: Math.max(2, Math.round(project.settings.height || 1920)) });
const fpsOf = (project: Project) => (Number(project.settings.frameRate) > 0 ? Number(project.settings.frameRate) : 30);

/** The moment everything has arrived and nothing has left: just before the end's fade. */
export const settledAt = (duration: number): number => Math.max(0, duration - Math.min(0.35, duration * 0.2));

export async function readMade(overlay: CodeOverlay, project: Project): Promise<MadeReading> {
  const times = [0, overlay.duration / 2, settledAt(overlay.duration)];
  let frames;
  try {
    frames = await renderInSandbox({ code: overlay.code, params: overlay.params ?? {}, size: frameOf(project), times, seed: `${overlay.id}|${overlay.code}`, ...(await madeSetup(overlay, fpsOf(project))), compact: true, read: true });
  } catch (error) {
    return { error: error instanceof Error ? error.message : "It could not be drawn.", texts: [] };
  }
  const bad = frames.find((frame) => "error" in frame);
  if (bad && "error" in bad) return { error: bad.error, texts: [] };
  const last = frames[2];
  if (!last || "error" in last) return { error: "It drew nothing.", texts: [] };
  const box = { x: last.x ?? 0, y: last.y ?? 0, w: last.bitmap.width, h: last.bitmap.height };
  for (const bitmap of new Set(frames.flatMap((frame) => ("bitmap" in frame ? [frame.bitmap] : [])))) bitmap.close();
  return { texts: last.texts ?? [], box };
}

/** One frame of a made clip alone, on grey so white shows, as a JPEG. */
export async function aloneFrames(overlay: CodeOverlay, project: Project, times: readonly number[], width = 480): Promise<Array<{ mimeType: string; data: string }>> {
  const size = frameOf(project);
  const frames = await renderInSandbox({ code: overlay.code, params: overlay.params ?? {}, size, times: [...times], seed: `${overlay.id}|${overlay.code}`, ...(await madeSetup(overlay, fpsOf(project))) });
  return frames.flatMap((frame) => {
    if ("error" in frame) return [];
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round((width * size.height) / size.width);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#6b6b6b";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(frame.bitmap, 0, 0, canvas.width, canvas.height);
    frame.bitmap.close();
    return [{ mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "" }];
  });
}

/* ---- Numbers: from the person, or from Cobble's own measurements ---- */

/** What Cobble measured about this video, in words the agent can use as they are. */
export function measuredFacts(project: Project, now = Date.now()): string[] {
  const clips = project.timeline.tracks.filter((track) => !track.hidden && (track.type === "video" || track.type === "image")).flatMap((track) => track.clips);
  const seconds = Math.max(0, ...clips.map((clip) => clip.startTime + clip.duration));
  const used = new Set(clips.map((clip) => clip.mediaId));
  const footage = project.mediaLibrary.items.filter((item) => used.has(item.id)).reduce((sum, item) => sum + (item.metadata.duration || 0), 0);
  const spell = (value: number) => (value < 90 ? `${Math.round(value * 10) / 10} seconds` : `${Math.round((value / 60) * 10) / 10} minutes`);
  const journey = journeyOf(project.id);
  const facts: string[] = [];
  if (seconds > 0) facts.push(`the cut is ${spell(seconds)} long, ${clips.length} clip${clips.length === 1 ? "" : "s"}`);
  if (footage > 0) facts.push(`it was cut from ${spell(footage)} of footage in ${used.size} file${used.size === 1 ? "" : "s"}`);
  const made = journey.exports?.[0]?.at ?? now;
  if (journey.newVideoAt && made > journey.newVideoAt && made - journey.newVideoAt < 24 * 3600_000) facts.push(`from opening New video to ${journey.exports?.[0] ? "the last export" : "now"}: ${spell((made - journey.newVideoAt) / 1000)}`);
  const captions = project.timeline.subtitles?.length ?? 0;
  if (captions) facts.push(`${captions} caption${captions === 1 ? "" : "s"}`);
  return facts;
}

/** The figures a made clip may show, and whether there is a chat to check them against. */
export function givenFigures(project: Project): { figures: Set<string>; checkable: boolean } {
  const cards = usePanel.getState().cards.filter((card) => !card.fromTerminal && !card.apply);
  const words = cutWords(project).map((word) => word.text).join(" ");
  const files = getSourceTranscriptStore().getState().entries;
  const spoken = project.mediaLibrary.items.map((item) => files[item.id]?.transcript?.words?.map((word) => word.text).join(" ") ?? "");
  const sources = [
    ...cards.map((card) => `${card.prompt} ${card.context ?? ""}`),
    ...(project.videoPlan?.plan.lines ?? []).map((line) => `${line.text} ${line.shotNote ?? ""}`),
    ...knownLines().filter((line) => line.kind !== "creator").map((line) => `${line.text} ${line.said ?? ""}`),
    useProfileStore.getState().makes.join(" "),
    project.name, words, ...spoken, ...measuredFacts(project),
    ...madeClips(project).filter((clip) => clip.made?.numbersFrom?.startsWith(TYPED)).flatMap((clip) => Object.values(clip.params ?? {}).map(String)),
  ];
  // "Six hours" is also 360 minutes: the same figure, so a chart can put it beside "40 minutes".
  const inOtherUnits = (source: string) => [...source.matchAll(/([\p{L}\d.,]+)\s*(hours?|hrs?|h|minutes?|mins?)\b/giu)].flatMap((match) => numbersIn(match[1], true).flatMap((value) => (/^h/i.test(match[2]) ? [String(Number(value) * 60)] : [String(Number(value) * 60), String(+(Number(value) / 60).toFixed(3))])));
  return { figures: new Set(sources.flatMap((source) => [...numbersIn(source, true), ...inOtherUnits(source)])), checkable: cards.length > 0 };
}

export const TYPED = "You typed";

/** Figures drawn that nobody gave: the words on the finished picture, less what is only the clip's own counting. */
export function unprovenFigures(overlay: CodeOverlay, texts: readonly { text: string }[], known: ReadonlySet<string>): string[] {
  if (overlay.template === "progress") return [];
  const counted = overlay.template === "building-list" && overlay.params?.marks !== "ticks" ? new Set(texts.flatMap((item) => (/^\d{1,2}$/.test(item.text) ? [item.text] : []))) : new Set<string>();
  // The settings too: a figure can hide behind a count that has not finished, or an axis too tight to name it.
  const facts = (overlay.made?.fields ?? []).filter((field) => !lookKeys.has(field.key) && (field.type === "text" || field.type === "lines" || (overlay.template && field.key === "value")) && field.key !== "moveTo");
  const shown = [...texts.map((item) => item.text), ...facts.flatMap((field) => { const value = overlay.params?.[field.key]; return Array.isArray(value) ? value : [String(value ?? "")]; })];
  const known2 = new Set([...known].flatMap((value) => [value, String(Math.abs(Number(value)))]));
  return [...new Set(shown.flatMap((text) => numbersIn(text)))].filter((value) => value !== "0" && !known2.has(value) && !counted.has(value));
}

const REGION = new Set(["x", "y", "w", "h", "moveTo"]);
/** Whether a change alters a figure the picture states. Moving, resizing or timing a clip does not. */
export const changesFigures = (before: Record<string, OverlayParam> | undefined, after: Record<string, OverlayParam>, fields: readonly MadeField[], template?: string): boolean =>
  fields.some((field) => !lookKeys.has(field.key) && !REGION.has(field.key) && (field.type !== "number" || !template || field.key === "value" || field.key === "from")
    && JSON.stringify(figuresIn(before?.[field.key])) !== JSON.stringify(figuresIn(after[field.key])));

/* ---- Where a made clip goes, and what the review sees ---- */

/** The new clip's settings: the template's, the video's own look, then what was asked for. */
export function startParams(templateId: string | undefined, project: Project, given: Record<string, OverlayParam>, own: Record<string, OverlayParam> = {}): Record<string, OverlayParam> {
  const base: Record<string, OverlayParam> = { ...MADE_LOOK, ...(madeTemplate(templateId)?.params ?? own), ...videoLook(project) };
  // A bar goes across the top; a countdown there would sit on the speaker's forehead.
  if (templateId === "progress" && given.mode === "countdown") base.place = "top right";
  // An asked-for colour with no word on the accent colours both when the video has one colour anyway.
  return readable({ ...base, ...given });
}

/** Cuts already on the timeline where a plan line's graphic goes: its clips, or its "Still to film" space. */
export function placeOfLine(project: Project, lineId: string, label: string): { start: number; duration: number; markerId?: string } | null {
  const name = label === "Hook" ? "The hook" : label === "End" ? "The end" : `Line ${label}`;
  const marker = (project.timeline.markers ?? []).find((item) => item.label === `${STILL_TO_FILM} · ${name}`);
  if (marker && (marker.duration ?? 0) > 0) return { start: marker.time, duration: marker.duration!, markerId: marker.id };
  const clips = project.timeline.tracks.flatMap((track) => track.clips).filter((clip) => clip.metadata?.[PLAN_LINE_META_KEY] === lineId);
  if (!clips.length) return null;
  const start = Math.min(...clips.map((clip) => clip.startTime));
  return { start, duration: Math.max(...clips.map((clip) => clip.startTime + clip.duration)) - start };
}

/** Half the width and height of a talking head's face in its own footage: there is no face detector, so it is taken to be where the layouts take it to be. */
const FACE_HALF = { x: 0.16, y: 0.1 };

/** How much of the speaker's face a box covers, 0 to 1; null when no speaker is on screen. */
export function faceCovered(project: Project, at: number, box: { x: number; y: number; w: number; h: number }): number | null {
  const canvas = frameOf(project);
  const sizes = Object.fromEntries(project.mediaLibrary.items.map((item) => [item.id, { width: item.metadata.width ?? 0, height: item.metadata.height ?? 0 }]));
  const files = getSourceTranscriptStore().getState().entries;
  const chosen = project.videoPlan?.mediaKinds ?? {};
  const kinds = Object.fromEntries(project.mediaLibrary.items.map((item) => [item.id, chosen[item.id]?.kind ?? ((files[item.id]?.transcript?.words?.length ?? 0) >= 2 ? "talking" as const : "broll" as const)]));
  const read = readLayoutFromTracks({ tracks: project.timeline.tracks, start: at, end: at, canvas, sizes, kinds });
  if (!read.speakerClipId || read.layout === "screen-only" || read.layout === "broll-over-voice") return null;
  const clip = project.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === read.speakerClipId);
  const size = clip && sizes[clip.mediaId];
  if (!clip || !size?.width) return null;
  const { rect, window } = drawnRect(clip.transform, size, canvas);
  const region = clip.transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  void window;
  const X = (x: number) => rect.x + ((x - region.x) / region.width) * rect.width;
  const Y = (y: number) => rect.y + ((y - region.y) / region.height) * rect.height;
  const face = { x0: X(ASSUMED_FACE.x - FACE_HALF.x), x1: X(ASSUMED_FACE.x + FACE_HALF.x), y0: Y(ASSUMED_FACE.y - FACE_HALF.y), y1: Y(ASSUMED_FACE.y + FACE_HALF.y) };
  const w = Math.min(face.x1, box.x + box.w) - Math.max(face.x0, box.x);
  const h = Math.min(face.y1, box.y + box.h) - Math.max(face.y0, box.y);
  return w > 0 && h > 0 ? (w * h) / ((face.x1 - face.x0) * (face.y1 - face.y0)) : 0;
}

/** A clip that is the whole picture, or a box round part of it, is not "over the face". */
const takesOver = (overlay: CodeOverlay) => overlay.params?.background === "solid" || overlay.template === "highlight-box";

/** A moment in the middle of each shot a made clip runs over: what is clear in one shot can be on the face in the next. */
export function shotsUnder(project: Project, overlay: Pick<CodeOverlay, "start" | "duration">): number[] {
  const end = overlay.start + overlay.duration;
  const cuts = project.timeline.tracks.flatMap((track) => track.clips.flatMap((clip) => [clip.startTime, clip.startTime + clip.duration])).filter((time) => time > overlay.start && time < end);
  const edges = [overlay.start, ...cuts.sort((a, b) => a - b), end];
  return edges.slice(1).flatMap((edge, i) => (edge - edges[i] > 0.1 ? [(edge + edges[i]) / 2] : []));
}

const drawnBox = (read: MadeReading) => read.box && { x: read.box.x + 24, y: read.box.y + 24, w: Math.max(1, read.box.w - 48), h: Math.max(1, read.box.h - 48) };

/** The other made clips this one sits on top of, or under, while both are on screen. */
export async function overlapping(overlay: CodeOverlay, project: Project): Promise<CodeOverlay[]> {
  const mine = takesOver(overlay) ? undefined : drawnBox(await readMade(overlay, project));
  if (!mine) return [];
  const out: CodeOverlay[] = [];
  for (const other of madeClips(project)) {
    const shared = Math.min(overlay.start + overlay.duration, other.start + other.duration) - Math.max(overlay.start, other.start);
    if (other.id === overlay.id || shared < 0.15 || takesOver(other)) continue;
    const box = drawnBox(await readMade(other, project));
    if (!box) continue;
    const w = Math.min(mine.x + mine.w, box.x + box.w) - Math.max(mine.x, box.x), h = Math.min(mine.y + mine.h, box.y + box.h) - Math.max(mine.y, box.y);
    if (w > 0 && h > 0 && (w * h) / Math.min(mine.w * mine.h, box.w * box.h) > 0.08) out.push(other);
  }
  return out;
}

export async function lookOne(overlay: CodeOverlay, project: Project, reading?: MadeReading): Promise<MadeLook> {
  const read = reading ?? (await readMade(overlay, project));
  // The box is the drawn part with room for its shadow; what counts is what is inside that.
  const box = drawnBox(read);
  const faces = box && !takesOver(overlay) ? shotsUnder(project, overlay).flatMap((at) => { const face = faceCovered(project, at, box); return face === null ? [] : [{ at, face }]; }) : [];
  const worst = faces.sort((a, b) => b.face - a.face)[0];
  return {
    id: overlay.id, name: overlay.made?.name ?? "Made clip", start: overlay.start, seconds: overlay.duration, texts: read.texts, frame: frameOf(project),
    face: worst?.face ?? null, ...(worst && worst.face > 0 ? { faceAt: worst.at } : {}),
    ...(read.error ? { error: read.error } : {}),
  };
}

export async function lookAtMade(project: Project): Promise<MadeLook[]> {
  const out: MadeLook[] = [];
  for (const overlay of madeClips(project)) out.push(await lookOne(overlay, project));
  return out;
}
