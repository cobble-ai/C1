import type { MediaItem, Subtitle } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { notAdded, tellNotAdded, type NotAdded } from "./import-failures";
import { createEditorProject } from "./project-creation";

/**
 * Start a project from dropped files: they go in the library, and the longest one with sound goes on the timeline.
 * The canvas follows that first clip (see stores/project/first-clip-canvas), so nothing is asked about the format.
 */
export async function startFromFootage(files: readonly File[], options: {
  name?: string;
  onProgress?: (message: string) => void;
  /** Word times that are already known, by file name, so that file is not transcribed. */
  transcripts?: Record<string, readonly Subtitle[]>;
} = {}): Promise<void> {
  if (!files.length) throw new Error("No files were dropped.");
  const name = options.name ?? (files[0].name.replace(/\.[^.]+$/, "") || "New reel");
  const created = await createEditorProject({ name, settings: { width: 1920, height: 1080, frameRate: 30 } });
  const store = useProjectStore.getState;
  const problems: NotAdded[] = [];
  for (const [index, file] of files.entries()) {
    options.onProgress?.(files.length > 1 ? `Adding ${index + 1} of ${files.length}…` : "Adding your footage…");
    const result = await store().importMedia(file);
    if (store().project.id !== created.id) throw new Error("Another project was opened meanwhile.");
    if (!result.success) problems.push(await notAdded(file, result.error?.message));
  }
  if (!store().project.mediaLibrary.items.length) throw new Error(problems.map((file) => `${file.name}: ${file.reason}`).join(" ") || "None of those files could be read.");
  tellNotAdded(problems);
  await placeMainFootage(options.transcripts);
}

/**
 * Put the main footage (the longest clip with sound) on the project's Main track, as dropping footage on Home always
 * has. Nothing else is done. If a clip is already on the timeline, nothing is added. `transcripts` are word times
 * that are already known, by file name, so that file is not transcribed.
 */
export async function placeMainFootage(transcripts?: Record<string, readonly Subtitle[]>): Promise<void> {
  const store = useProjectStore.getState;
  const items = store().project.mediaLibrary.items;
  const speech = mainFootage(items);
  if (!speech) return;
  const words = transcripts?.[speech.name];
  if (words) await getSourceTranscriptStore().getState().adopt(speech, words, "whisper-words");
  if (store().project.timeline.tracks.some((track) => track.clips.length)) return;
  // The new project's own empty "Main" track, so the cut is where the person looks. A new track would be the sixth, out of sight.
  const main = store().project.timeline.tracks.find((track) => track.type === "video" && track.name === "Main" && !track.clips.length);
  const placed = main && speech.type === "video" ? await store().addClip(main.id, speech.id, 0) : await store().addClipToNewTrack(speech.id, 0);
  if (!placed.success) throw new Error(placed.error?.message ?? "The footage could not be put on the timeline.");
}

/** The take to cut: the longest file with sound. The rest is B-roll. */
export function mainFootage(items: readonly MediaItem[]): MediaItem | undefined {
  const audible = items.filter((item) => item.type === "audio" || (item.type === "video" && item.metadata.hasAudio !== false && item.metadata.channels > 0));
  return (audible.length ? audible : items.filter((item) => item.type === "video"))
    .reduce<MediaItem | undefined>((best, item) => (!best || item.metadata.duration > best.metadata.duration ? item : best), undefined);
}

const SAMPLE = ["talking-head.mp4", "broll-screen.mp4", "broll-battery.mp4", "broll-street.mp4"];

/** The sample shoot that ships with Cobble. Its word times ship with it, so nothing is downloaded. */
export async function openSampleShoot(onProgress?: (message: string) => void): Promise<void> {
  onProgress?.("Opening the sample…");
  const base = `${import.meta.env.BASE_URL}sample/`;
  const get = async (name: string) => {
    const response = await fetch(base + name);
    if (!response.ok) throw new Error("The sample shoot is missing from this copy of Cobble.");
    return response;
  };
  const files = await Promise.all(SAMPLE.map(async (name) => new File([await (await get(name)).blob()], name, { type: "video/mp4" })));
  const words = (await (await get("talking-head.words.json")).json()) as Subtitle[];
  await startFromFootage(files, { name: "Sample shoot", onProgress, transcripts: { [SAMPLE[0]]: words } });
}
