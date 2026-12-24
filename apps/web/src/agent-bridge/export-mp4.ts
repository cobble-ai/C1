import {
  getExportEngine,
  setEncoderBackendFactory,
  WebCodecsBackend,
  webCodecsEncoderOptions,
  type Project,
} from "@openreel/core";
import type { ExportProgress, ExportResult, VideoExportSettings } from "@openreel/core/export/types";
import type { LoudnessExportReport } from "@openreel/core";
import { createMemoryWritable } from "../services/memory-writable";
import { NativeFFmpegBackend } from "../services/native-ffmpeg-backend";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";
import { projectOfVersion, rememberVersion, withSpeedsOf } from "./version-timeline";
import { overlayErrors as errorsIn, prepareOverlay } from "./overlay-renderer";

/**
 * Real video for versions. Each version is exported off screen through the
 * same video engine as the preview, overlays and captions included. What is
 * on screen does not change. The files are offered as
 * downloads, and the last ones are kept here so read_export_frames can look
 * at what was actually written.
 */

export interface ExportedFile {
  name: string;
  blob: Blob;
  /** Overlays that failed while this file was made; the export went on without them. */
  overlayErrors: string[];
}

const kept = new Map<string, ExportedFile>();
let lastName = "";

export function exportedFile(name?: string): ExportedFile | undefined {
  return kept.get(name || lastName);
}

/** Keep a file that was exported, so read_export_frames can look at it. */
export function keepExport(name: string, blob: Blob, overlayErrors: string[] = []): void {
  kept.set(name, { name, blob, overlayErrors });
  lastName = name;
}

export function exportedNames(): string[] {
  return [...kept.keys()];
}

function nativeBackend() {
  return new NativeFFmpegBackend(() => (window as { __openreelExportPath?: string }).__openreelExportPath ?? "");
}

async function drain(run: AsyncGenerator<ExportProgress, ExportResult>): Promise<ExportResult> {
  let step = await run.next();
  while (!step.done) step = await run.next();
  return step.value;
}

/** Export the project as it is now to an MP4 in memory. `overrides` change the settings (size, frame rate, bitrates, loudness). */
export async function exportProjectMp4(project: Project, overrides: Partial<VideoExportSettings> = {}): Promise<{ blob: Blob; overlayErrors: string[]; loudness?: LoudnessExportReport }> {
  const overlayErrors: string[] = [];
  // Drawn beside the export, not before it: a frame that is not ready yet is waited for where it is painted.
  const drawing = Promise.all((project.codeOverlays ?? []).map(async (overlay) => {
    const error = await prepareOverlay(overlay, project);
    if (error) overlayErrors.push(`${overlay.id}: ${error}`);
  }));
  const settings: Partial<VideoExportSettings> = {
    format: "mp4",
    codec: "h264",
    width: project.settings.width,
    height: project.settings.height,
    frameRate: project.settings.frameRate,
    bitrate: 8000,
    bitrateMode: "vbr",
    quality: 80,
    keyframeInterval: 1,
    ...overrides,
  };
  setEncoderBackendFactory((mediabunny) =>
    mediabunny
      ? new WebCodecsBackend(mediabunny, { ...webCodecsEncoderOptions(settings.encoderChoice), videoCodecs: ["avc"], clampResolution: false })
      : nativeBackend(),
  );
  const sink = createMemoryWritable();
  let result: ExportResult;
  try {
    result = await drain(getExportEngine().exportVideo(project, settings, sink.writable));
  } finally {
    setEncoderBackendFactory(() => nativeBackend());
  }
  if (!result.success) throw new Error(result.error?.message ?? "The video export failed.");
  const blob = result.blob ?? sink.getBlob("video/mp4");
  if (!blob.size) throw new Error("The video export wrote nothing.");
  await drawing;
  // A long overlay's later frames are drawn during the export: what failed there is said too.
  for (const [id, error] of errorsIn(project)) if (!overlayErrors.some((line) => line.startsWith(`${id}: `))) overlayErrors.push(`${id}: ${error}`);
  return { blob, overlayErrors, loudness: result.stats?.loudness };
}

export function offerDownload(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Export the named versions as MP4 files plus the text of what differs, and
 * offer each as a download. Returns the files in order.
 */
export async function exportVersionsAsVideo(
  ids: string[],
  options: { names?: string[]; notes?: { name: string; text: string; type?: string } } = {},
): Promise<ExportedFile[]> {
  rememberVersion();
  const projectName = useProjectStore.getState().project.name || "project";
  const bundle = useVersions.getState().exportFiles(projectName, ids);
  // Taken now, so an edit made while the files render is not in them.
  const projects = ids.map((id) => projectOfVersion(id));
  const files: ExportedFile[] = [];
  for (let index = 0; index < ids.length; index += 1) {
    const name = options.names?.[index] ?? bundle[index].name.replace(/\.[a-z0-9]+$/i, "") + ".mp4";
    const { blob, overlayErrors } = await withSpeedsOf(projects[index], () => exportProjectMp4(projects[index]));
    const file = { name, blob, overlayErrors };
    kept.set(name, file);
    lastName = name;
    files.push(file);
  }
  const notes = bundle[bundle.length - 1];
  const text: ExportedFile = options.notes
    ? { name: options.notes.name, blob: new Blob([options.notes.text], { type: options.notes.type ?? "text/plain" }), overlayErrors: [] }
    : { name: notes.name, blob: new Blob([Uint8Array.from(notes.bytes)], { type: "text/plain" }), overlayErrors: [] };
  for (const file of [...files, text]) offerDownload(file.name, file.blob);
  return [...files, text];
}

/** Frames of an exported file at the given seconds, decoded from the file itself, as JPEGs. */
export async function framesOfFile(blob: Blob, times: number[]): Promise<{ images: Array<{ mimeType: string; data: string }>; notes: string[] }> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = url;
  const images: Array<{ mimeType: string; data: string }> = [];
  const notes: string[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("The exported file could not be decoded."));
    });
    notes.push(`The file is ${video.duration.toFixed(2)} s, ${video.videoWidth}×${video.videoHeight}.`);
    for (const time of times) {
      if (time < 0 || time > video.duration + 0.01) {
        notes.push(`No frame at ${time.toFixed(2)} s: the file is ${video.duration.toFixed(2)} s long.`);
        continue;
      }
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        video.currentTime = Math.min(time, Math.max(0, video.duration - 0.001));
      });
      const scale = Math.min(1, 640 / video.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
      images.push({ mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.72).split(",")[1] ?? "" });
      notes.push(`Frame of the file at ${time.toFixed(2)} s.`);
    }
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
  return { images, notes };
}
