/**
 * Prompt 23: a draft video before filming, "<title> (draft).mp4": the placeholder cards as they play in "See it as a
 * video" (the line's words as captions, the shot drawn, the shot note) with the radio edit's voice under them, made
 * in this browser. It is a draft to share or check the pacing; it never goes in the media library or the timeline.
 */
import { captionAt, cardAt, type LayoutId, type PlaceholderTimeline } from "@openreel/core";
import { toast } from "../stores/notification-store";
import { useProjectStore } from "../stores/project-store";
import { currentPlaceholderTimeline, radioAudio } from "./preview";

const FRAME_RATE = 24;
const LONG_EDGE = 960;
const AUDIO_RATE = 48_000;

export const draftName = (title: string) => `${(title || "Untitled video").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Untitled video"} (draft).mp4`;

/** The draft's frame size: the video's shape, its long edge at 960, both sides even. */
export function draftSize(width: number, height: number): { width: number; height: number } {
  const w = width > 0 ? width : 1080;
  const h = height > 0 ? height : 1920;
  const scale = LONG_EDGE / Math.max(w, h);
  return { width: Math.max(2, Math.round((w * scale) / 2) * 2), height: Math.max(2, Math.round((h * scale) / 2) * 2) };
}

function token(name: string, fallback: string): string {
  const value = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** The shot, drawn as a frame (the same pictures as the layout icons, larger). */
function drawLayout(ctx: OffscreenCanvasRenderingContext2D, layout: LayoutId, cx: number, cy: number, w: number) {
  const h = w * 0.7;
  const x = cx - w / 2;
  const y = cy - h / 2;
  const u = w / 20;
  ctx.lineWidth = Math.max(2, u * 0.6);
  ctx.strokeRect(x, y, w, h);
  const circle = (px: number, py: number, r: number) => { ctx.beginPath(); ctx.arc(x + px * u, y + py * u, r * u, 0, Math.PI * 2); ctx.fill(); };
  switch (layout) {
    case "face-close": circle(10, 7, 4); break;
    case "face-full": circle(10, 5, 2); ctx.fillRect(x + 6 * u, y + 9 * u, 8 * u, 4 * u); break;
    case "face-top-screen-bottom": circle(10, 4, 2); ctx.strokeRect(x + 3.5 * u, y + 8 * u, 13 * u, 3.5 * u); break;
    case "screen-only": ctx.strokeRect(x + 3.5 * u, y + 3 * u, 13 * u, 8 * u); break;
    case "broll-over-voice": ctx.beginPath(); ctx.moveTo(x + 8 * u, y + 4.5 * u); ctx.lineTo(x + 13 * u, y + 7 * u); ctx.lineTo(x + 8 * u, y + 9.5 * u); ctx.closePath(); ctx.fill(); break;
    default: ctx.beginPath(); ctx.moveTo(x + 4 * u, y + 7 * u); ctx.lineTo(x + 16 * u, y + 7 * u); ctx.stroke();
  }
}

function wrap(ctx: OffscreenCanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export function drawDraftFrame(ctx: OffscreenCanvasRenderingContext2D, timeline: PlaceholderTimeline, time: number, colors: { bg: string; fg: string }) {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);
  const card = cardAt(timeline, time);
  if (!card) return;
  ctx.fillStyle = colors.fg;
  ctx.strokeStyle = colors.fg;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.globalAlpha = 0.7;
  ctx.font = `${Math.round(width * 0.035)}px system-ui, sans-serif`;
  ctx.fillText(`${card.label} · ${card.roll === "a" ? "A-roll" : "B-roll"} · draft`, width * 0.05, width * 0.05);
  ctx.globalAlpha = 1;
  drawLayout(ctx, card.layout, width / 2, height * 0.4, width * 0.45);
  ctx.textAlign = "center";
  if (card.shotNote) {
    ctx.globalAlpha = 0.8;
    ctx.font = `${Math.round(width * 0.038)}px system-ui, sans-serif`;
    wrap(ctx, card.shotNote, width * 0.85).slice(0, 3).forEach((l, i) => ctx.fillText(l, width / 2, height * 0.4 + width * 0.24 + i * width * 0.05));
    ctx.globalAlpha = 1;
  }
  const caption = captionAt(timeline, time);
  if (caption) {
    ctx.font = `700 ${Math.round(width * 0.06)}px system-ui, sans-serif`;
    ctx.lineWidth = Math.max(3, width * 0.008);
    ctx.strokeStyle = colors.bg;
    wrap(ctx, caption.text, width * 0.88).forEach((l, i) => {
      const y = height * 0.74 + i * width * 0.075;
      ctx.strokeText(l, width / 2, y);
      ctx.fillText(l, width / 2, y);
    });
  }
}

/** The radio edit laid out on the cards' times, as one mono track. Null when no line was read. */
async function voiceTrack(timeline: PlaceholderTimeline): Promise<AudioBuffer | null> {
  const spoken = timeline.cards.filter((card) => card.timing === "spoken");
  if (!spoken.length) return null;
  const length = Math.max(1, Math.ceil(timeline.seconds * AUDIO_RATE));
  const mix = new OfflineAudioContext(1, length, AUDIO_RATE);
  let any = false;
  for (const card of spoken) {
    const blob = await radioAudio(card.lineId);
    if (!blob) continue;
    try {
      const buffer = await mix.decodeAudioData(await blob.arrayBuffer());
      const source = mix.createBufferSource();
      source.buffer = buffer;
      source.connect(mix.destination);
      source.start(card.start, 0, Math.min(buffer.duration, card.seconds));
      any = true;
    } catch {
      // A recording the browser cannot decode is left out; its card still shows.
    }
  }
  return any ? mix.startRendering() : null;
}

export interface DraftResult {
  readonly blob: Blob;
  readonly name: string;
  readonly seconds: number;
  readonly withVoice: boolean;
}

export async function renderDraftVideo(onProgress?: (fraction: number) => void): Promise<DraftResult> {
  const project = useProjectStore.getState().project;
  const timeline = currentPlaceholderTimeline();
  if (!timeline.cards.length) throw new Error("Write a line first: the draft is made from the plan's cards.");
  const size = draftSize(project.settings.width, project.settings.height);
  const mb = await import("mediabunny");
  const format = new mb.Mp4OutputFormat({ fastStart: "in-memory" });
  const codec = await mb.getFirstEncodableVideoCodec(format.getSupportedVideoCodecs(), size);
  if (!codec) throw new Error("This browser cannot make a video file.");
  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create a drawing surface.");
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format, target });
  const video = new mb.CanvasSource(canvas, { codec, bitrate: mb.QUALITY_MEDIUM, keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: FRAME_RATE });
  const voice = await voiceTrack(timeline);
  let audio: InstanceType<typeof mb.AudioBufferSource> | null = null;
  if (voice) {
    const audioCodec = await mb.getFirstEncodableAudioCodec(format.getSupportedAudioCodecs(), { numberOfChannels: 1, sampleRate: AUDIO_RATE });
    if (audioCodec) {
      audio = new mb.AudioBufferSource({ codec: audioCodec, bitrate: mb.QUALITY_MEDIUM });
      output.addAudioTrack(audio);
    }
  }
  await output.start();
  const colors = { bg: token("--footage-bg", "#0b0b0c"), fg: token("--bone", "#f2efe6") };
  const frames = Math.max(1, Math.ceil(timeline.seconds * FRAME_RATE));
  for (let i = 0; i < frames; i++) {
    drawDraftFrame(ctx, timeline, i / FRAME_RATE, colors);
    await video.add(i / FRAME_RATE, 1 / FRAME_RATE);
    if (i % 24 === 0) onProgress?.(i / frames);
  }
  if (audio && voice) await audio.add(voice);
  await output.finalize();
  const buffer = target.buffer;
  if (!buffer) throw new Error("The draft came out empty. Try again.");
  onProgress?.(1);
  return { blob: new Blob([buffer], { type: "video/mp4" }), name: draftName(project.name), seconds: timeline.seconds, withVoice: Boolean(audio) };
}

/** "Export a draft": render, then save it as a download. */
export async function exportDraftVideo(): Promise<DraftResult | null> {
  try {
    const result = await renderDraftVideo();
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = result.name;
    link.dataset.testid = "draft-download";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return result;
  } catch (error) {
    toast.error("The draft could not be made.", error instanceof Error ? error.message : undefined);
    return null;
  }
}
