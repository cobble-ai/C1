import { resolveCanvasFitDimensions, type Clip } from "@openreel/core";

/**
 * Which layers nobody can see because a clip above them fills the whole picture. B-roll over a talking head is
 * this case in every video: both clips are 4K, a 16 GB Mac has room for one 4K decoder, and opening the hidden
 * one first left the clip on top out of the preview. A hidden layer never needs a decoder.
 */

/** Codecs that carry no transparency. Anything else (VP9, ProRes 4444, images) may show what is under it. */
const OPAQUE_CODEC = /^(hevc|hvc1|hev1|h\.?265|avc|h\.?264|av0?1)/i;

export interface LayerMedia {
  type?: string;
  metadata?: { width?: number; height?: number; codec?: string };
}

/** Half a preview pixel: the same rounding the drawn edge has. */
const EDGE = 0.5;

/** True when this clip is an opaque video whose drawn box reaches past every edge of the canvas. */
export function fillsCanvas(clip: Clip, media: LayerMedia | undefined, canvasWidth: number, canvasHeight: number, hasMask = false): boolean {
  if (hasMask || media?.type !== "video") return false;
  const { width = 0, height = 0, codec = "" } = media.metadata ?? {};
  if (!(width > 0) || !(height > 0) || !OPAQUE_CODEC.test(codec)) return false;
  if (clip.keyframes?.length || clip.effects?.length || clip.chromaKey) return false;
  if (clip.blendMode && clip.blendMode !== "normal") return false;
  if (clip.blendOpacity !== undefined && clip.blendOpacity !== 1) return false;
  if (clip.stabilization?.enabled || clip.objectRemoval?.enabled) return false;
  if (clip.emphasisAnimation && clip.emphasisAnimation.type !== "none") return false;
  if (clip.metadata?.motionClip || clip.metadata?.motionCompositionId) return false;
  const t = clip.transform;
  if ((t?.opacity ?? 1) !== 1 || t?.rotation || t?.borderRadius || t?.rotate3d || t?.perspective) return false;
  const crop = t?.crop;
  const box = resolveCanvasFitDimensions(t?.fitMode, width * (crop?.width ?? 1), height * (crop?.height ?? 1), canvasWidth, canvasHeight);
  const w = box.width * (t?.scale?.x ?? 1);
  const h = box.height * (t?.scale?.y ?? 1);
  if (!(w > 0) || !(h > 0)) return false;
  const left = canvasWidth / 2 + (t?.position?.x ?? 0) - w * (t?.anchor?.x ?? 0.5);
  const top = canvasHeight / 2 + (t?.position?.y ?? 0) - h * (t?.anchor?.y ?? 0.5);
  return left <= EDGE && top <= EDGE && left + w >= canvasWidth - EDGE && top + h >= canvasHeight - EDGE;
}

/** Ids of the layers under the topmost one that fills the canvas. Track 0 is on top. */
export function coveredLayers<T extends { clip: { id: string }; trackIndex: number }>(layers: readonly T[], fills: (layer: T) => boolean): Set<string> {
  const topDown = [...layers].sort((a, b) => a.trackIndex - b.trackIndex);
  const cover = topDown.find(fills);
  if (!cover) return new Set();
  return new Set(topDown.filter((layer) => layer.trackIndex > cover.trackIndex).map((layer) => layer.clip.id));
}
