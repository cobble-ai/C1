/**
 * timeline_look (prompt 23): a picture of "See it as a video" for Claude. Every card as it plays (the same drawing as
 * the draft export) in order with its length, and the compared reel's beats above, on the same time scale.
 */
import { clockTime, type PacingComparison, type PlaceholderTimeline } from "@openreel/core";
import { drawDraftFrame, draftSize } from "./draft-export";

const token = (name: string, fallback: string) => (typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(name).trim()) || fallback;

export async function drawPacingFrame(timeline: PlaceholderTimeline, comparison: PacingComparison | null, settings: { width: number; height: number }): Promise<string> {
  const thumb = draftSize(settings.width, settings.height);
  const scale = 150 / thumb.width;
  const tw = 150;
  const th = Math.round(thumb.height * scale);
  const cards = timeline.cards.slice(0, 12);
  const perRow = Math.min(6, cards.length);
  const rows = Math.ceil(cards.length / perRow);
  const pad = 12;
  const width = pad + perRow * (tw + pad);
  const strip = comparison ? 110 : 60;
  const height = pad + rows * (th + 28 + pad) + strip;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d")!;
  const bg = token("--bg", "#111");
  const fg = token("--text", "#eee");
  const muted = token("--text-muted", "#999");
  const accent = token("--accent", "#f60");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  const cell = new OffscreenCanvas(thumb.width, thumb.height);
  const cellCtx = cell.getContext("2d")!;
  const colors = { bg: token("--footage-bg", "#0b0b0c"), fg: token("--bone", "#f2efe6") };
  cards.forEach((card, i) => {
    const x = pad + (i % perRow) * (tw + pad);
    const y = pad + Math.floor(i / perRow) * (th + 28 + pad);
    drawDraftFrame(cellCtx, timeline, card.start + Math.min(card.seconds / 2, 0.8), colors);
    ctx.drawImage(cell, x, y, tw, th);
    ctx.fillStyle = fg;
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillText(`${card.label} · ${clockTime(card.start)} · ${card.seconds.toFixed(1)} s${card.timing === "spoken" ? " read" : ""}`, x, y + th + 16);
  });
  // The strips: theirs above, yours below, one time scale.
  const top = height - strip + 8;
  const total = Math.max(timeline.seconds, comparison?.theirs.seconds ?? 0, 1);
  const x0 = pad;
  const w = width - pad * 2;
  const bar = (beats: readonly { start: number; end: number; kind: string }[], y: number, label: string) => {
    ctx.fillStyle = muted;
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText(label, x0, y - 3);
    for (const beat of beats) {
      ctx.fillStyle = beat.kind ? accent : muted;
      ctx.globalAlpha = beat.kind ? 0.9 : 0.5;
      ctx.fillRect(x0 + (beat.start / total) * w + 1, y, Math.max(2, ((beat.end - beat.start) / total) * w - 2), 16);
      ctx.globalAlpha = 1;
    }
  };
  if (comparison) {
    bar(comparison.theirs.beats, top + 10, "Theirs");
    bar(comparison.yours.beats, top + 60, "Yours");
    ctx.strokeStyle = fg;
    for (const link of comparison.links) {
      ctx.beginPath();
      ctx.moveTo(x0 + (link.theirs / total) * w, top + 26);
      ctx.lineTo(x0 + (link.yours / total) * w, top + 60);
      ctx.stroke();
    }
  } else {
    bar(timeline.cards.map((c) => ({ start: c.start, end: c.start + c.seconds, kind: c.role === "hook" ? "hook" : "" })), top + 14, "Yours");
  }
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
