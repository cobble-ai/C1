/**
 * What the clip kind rule needs besides words and the file name: whether the file names a camera, and whether one
 * frame looks like a user interface. Read once per media item and kept for the session.
 */
import { hasCameraInfo, looksLikeUiFrame, type MediaItem } from "@openreel/core";

export interface ClipLook {
  readonly hasCameraInfo: boolean;
  readonly frameLooksLikeUi: boolean;
}

const looks = new Map<string, Promise<ClipLook>>();
/** Bytes read from each end of the file: camera keys sit in the moov box, at either end of a movie. */
const SNIFF_BYTES = 512 * 1024;
const FRAME_WIDTH = 192;

async function sniffCamera(blob: Blob | null): Promise<boolean> {
  if (!blob || blob.size === 0) return false;
  try {
    const head = new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer());
    if (hasCameraInfo(head)) return true;
    if (blob.size <= SNIFF_BYTES) return false;
    return hasCameraInfo(new Uint8Array(await blob.slice(Math.max(SNIFF_BYTES, blob.size - SNIFF_BYTES)).arrayBuffer()));
  } catch {
    return false;
  }
}

async function sniffFrame(url: string | null): Promise<boolean> {
  if (!url || typeof document === "undefined") return false;
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const width = Math.min(FRAME_WIDTH, image.naturalWidth);
    const height = Math.max(1, Math.round((image.naturalHeight * width) / Math.max(1, image.naturalWidth)));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0, width, height);
    return looksLikeUiFrame(context.getImageData(0, 0, width, height).data, width, height);
  } catch {
    return false;
  }
}

/** The look of one clip, read at most once. Never rejects: what cannot be read counts as "no camera, no UI". */
export function clipLook(item: MediaItem): Promise<ClipLook> {
  let pending = looks.get(item.id);
  if (!pending) {
    pending = Promise.all([sniffCamera(item.blob), item.type === "video" ? sniffFrame(item.thumbnailUrl) : Promise.resolve(false)]).then(
      ([camera, ui]) => ({ hasCameraInfo: camera, frameLooksLikeUi: ui }),
    );
    looks.set(item.id, pending);
  }
  return pending;
}
