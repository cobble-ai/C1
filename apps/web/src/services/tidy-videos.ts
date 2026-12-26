/**
 * Your videos without gaps (prompt 30): a video nobody named gets a name from its own words, and one with clips and no
 * picture gets the best picture its clips have. Done when Home is open, once for each save, on this computer only. A
 * name the person typed is never changed, and none of it is an edit: dates and saves stay as they were.
 */
import type { Project } from "@openreel/core";
import { DEFAULTS, nameForHome } from "../video-plan/journey-actions";
import { isDefaultName, nameFromPlan } from "../video-plan/video-name";
import { useProjectStore } from "../stores/project-store";
import { autoSaveManager, summarisePlan } from "./auto-save";
import { loadProjectMedia } from "./media-storage";
import type { SavedProject } from "./projects";

export const unnamed = (project: Pick<SavedProject, "name">): boolean => isDefaultName(project.name, DEFAULTS());

/** Saved before Cobble noted what is in a save: read once, then known. */
const unread = (project: SavedProject): boolean => project.planLines === undefined && project.clipCount === undefined;
/** No script, no words, no clips, nothing on the timeline, and nobody gave it a name. */
export const isEmptyDraft = (project: SavedProject): boolean =>
  !unread(project) && unnamed(project) && !project.planLines && !project.clipCount && !project.timelineClips && !((project.duration ?? 0) > 0) && !project.words;

export interface Look { mean: number; spread: number }
/** How bright a small picture is and how much is in it. */
export function lookOf(pixels: Uint8ClampedArray): Look {
  let sum = 0;
  let squares = 0;
  const count = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    const light = (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
    sum += light;
    squares += light * light;
  }
  const mean = count ? sum / count : 0;
  return { mean, spread: count ? Math.sqrt(Math.max(0, squares / count - mean * mean)) : 0 };
}
/** Higher is a better card: neither dark nor washed out, with something in it. Below 0.1 there is nothing to see. */
export const lookScore = ({ mean, spread }: Look): number => Math.min(1, spread / 0.2) * Math.max(0, 1 - Math.abs(mean - 0.45) / 0.45);
const NOTHING = 0.1;

async function scoreOf(url: string): Promise<number> {
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return 0;
    context.drawImage(image, 0, 0, 32, 32);
    return lookScore(lookOf(context.getImageData(0, 0, 32, 32).data));
  } catch { return 0; }
}

/** The best of what its clips already show, else a frame from the middle of its first clips. */
async function bestPicture(project: Project, had: string | undefined): Promise<string | undefined> {
  if (had && (await scoreOf(had)) >= NOTHING) return undefined;
  const ready = project.mediaLibrary.items.flatMap((item) => (item.type !== "audio" && item.thumbnailUrl ? [item.thumbnailUrl] : [])).slice(0, 24);
  const best = { url: undefined as string | undefined, score: NOTHING };
  const offer = async (url: string) => { const score = await scoreOf(url); if (score > best.score) Object.assign(best, { url, score }); };
  for (const url of ready) await offer(url);
  if (best.url) return best.url;
  const clips = (await loadProjectMedia(project.id)).filter((item) => item.blob?.type.startsWith("video/")).slice(0, 4);
  for (const clip of clips) for (const url of await framesOf(clip.blob!)) await offer(url);
  return best.url;
}

/** Three small frames of a clip, a quarter, a half and three quarters in. */
async function framesOf(blob: Blob): Promise<string[]> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  const out: string[] = [];
  const until = (event: string) => new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("slow")), 6_000);
    video.addEventListener(event, () => { window.clearTimeout(timer); resolve(); }, { once: true });
    video.addEventListener("error", () => { window.clearTimeout(timer); reject(new Error("unreadable")); }, { once: true });
  });
  try {
    video.muted = true;
    video.preload = "auto";
    const loaded = until("loadeddata");
    video.src = url;
    await loaded;
    for (const part of [0.25, 0.5, 0.75]) {
      const there = until("seeked");
      video.currentTime = (Number.isFinite(video.duration) ? video.duration : 1) * part;
      await there;
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = Math.round((240 * video.videoHeight) / Math.max(1, video.videoWidth));
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      out.push(canvas.toDataURL("image/jpeg", 0.72));
    }
  } catch { /* the ones it got */ } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
  return out;
}

/** What is said in it: its captions, else the first clip somebody already had transcribed on this computer. */
async function saidIn(project: Project): Promise<string> {
  const captions = [...(project.timeline.subtitles ?? [])].sort((a, b) => a.startTime - b.startTime).map((cue) => cue.text).join(" ").trim();
  if (captions) return captions;
  const [{ hashMediaBlob }, { getSourceTranscriptStorage }] = await Promise.all([import("./source-transcripts/media-hash"), import("./source-transcripts/storage")]);
  for (const item of (await loadProjectMedia(project.id)).filter((one) => one.blob && !one.blob.type.startsWith("image/")).slice(0, 8)) {
    const { record } = await getSourceTranscriptStorage().get(await hashMediaBlob(item.blob!));
    const words = record?.cues.map((cue) => cue.text).join(" ").trim();
    if (words) return words;
  }
  return "";
}

/** A name from its plan, its story or what is said in it. "" when there is nothing to go on yet. */
export async function nameOf(project: Project): Promise<string> {
  const plan = project.videoPlan?.plan;
  return nameForHome(nameFromPlan(plan)) || nameForHome(plan?.brief?.story?.text ?? "") || nameForHome(await saidIn(project));
}

/** Looked at already, by save: it isn't read again until it is changed. */
const looked = new Map<string, number>();

/** True when something was filled in, so the list is read again. */
export async function tidyVideos(projects: readonly SavedProject[]): Promise<boolean> {
  let changed = false;
  for (const project of projects) {
    const wants = unread(project) || unnamed(project) || (!project.words && Boolean(project.planLines)) || (Boolean(project.clipCount) && !project.thumbnailUrl) || (isEmptyDraft(project) && project.words === undefined);
    if (!wants || looked.get(project.id) === project.editedAt) continue;
    looked.set(project.id, project.editedAt);
    try {
      const record = await autoSaveManager.latestRecord(project.id);
      if (!record) continue;
      const saved = JSON.parse(record.data) as Project;
      const name = unnamed(project) ? await nameOf(saved) : "";
      const plan = summarisePlan(saved);
      const words = project.words ? "" : plan.words ?? "";
      const thumbnailUrl = saved.mediaLibrary.items.length ? await bestPicture(saved, project.thumbnailUrl) : undefined;
      if (!name && !words && !thumbnailUrl && !unread(project)) continue;
      const { project: open, hasOpenProject, renameProject } = useProjectStore.getState();
      // The open one is named where it lives, or its next save would bring the old name back.
      if (name && hasOpenProject && open.id === project.id) await renameProject(name).catch(() => undefined);
      await autoSaveManager.patchSaves(project.id, { ...(name ? { name } : {}), ...(words ? { words } : {}), ...(unread(project) ? { plan } : {}), ...(thumbnailUrl ? { thumbnailUrl } : {}) });
      changed = true;
    } catch { /* it keeps what it has */ }
  }
  return changed;
}
