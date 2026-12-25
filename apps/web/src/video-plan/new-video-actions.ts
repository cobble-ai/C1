/**
 * What the New video screen does to the project: make it, bring clips in, save the plan and the kinds, or skip to
 * the editor the way dropping footage on Home always has.
 */
import { emptyVideoPlan, type MediaKindTag, type VideoPlan } from "@openreel/core";
import { placeMainFootage } from "../services/footage";
import { createEditorProject } from "../services/project-creation";
import { nextCanvas } from "../services/last-canvas";
import { useProjectStore } from "../stores/project-store";
import { planAction, planState, runPlanActions } from "./plan-commands";

/** A file that could not be read, with the reason in plain words. */
export interface BrokenClip {
  readonly name: string;
  readonly reason: string;
}

const MEDIA_FILE = /^(video|audio|image)\//;
const MEDIA_EXTENSION = /\.(mp4|m4v|mov|mkv|webm|avi|mts|m2ts|mxf|ogv|3gp|mp3|m4a|aac|wav|aif|aiff|flac|ogg|opus|png|jpe?g|gif|webp|heic|avif|bmp|tiff?)$/i;

/** Why a file did not come in, as a sentence that says what to do next. */
export function plainImportReason(file: File, message?: string): string {
  if (!MEDIA_FILE.test(file.type) && !MEDIA_EXTENSION.test(file.name)) return "This is not a video, audio or image file. Add a clip instead.";
  if (file.size === 0) return "This file is empty. Check that it finished copying, then add it again.";
  const detail = message && /^[A-Z][^]{8,140}[.!?]$/.test(message.trim()) && !/error|exception|undefined|null/i.test(message) ? ` ${message.trim()}` : "";
  return `Cobble could not read this file.${detail} Check that it plays on your computer, or export it again, then add it.`;
}

/** What cameras, phones and screen recorders call their files: nothing to know a video by. */
const CAMERA_NAME = /^(?=.*\d)(img|dsc[a-z]?|mvi|mov|vid|video|clip|gopr|g[hx]|dji|pxl|a\d{3}|c\d{3,}|screen ?recording|rpreplay|trim|capcut|movie|untitled)?[\s\d_.:()+-]*(final|at|am|pm|c\d+|[a-z])?[\s\d_.:()+-]*$/i;

/** The name a new video starts with: the first clip's name without its extension, when a person gave it one. */
export const videoNameFrom = (files: readonly File[]): string => {
  const name = files[0]?.name.replace(/\.[^.]+$/, "") ?? "";
  return name && !CAMERA_NAME.test(name) ? name : "New video";
};

/**
 * Makes the project a new video lives in and returns its id. Its canvas is the last exported video's, else a vertical
 * reel (prompt 21: three cuts in a row came out 16:9 and the person asked for vertical each time).
 */
export async function createVideoProject(name: string): Promise<string> {
  const created = await createEditorProject({ name, settings: nextCanvas() });
  return created.id;
}

/**
 * Brings files into the open project's library one at a time, so a broken one does not stop the others. Returns the
 * ones that could not be read.
 */
export async function importClips(files: readonly File[], projectId: string, onStart?: (file: File) => void): Promise<BrokenClip[]> {
  const broken: BrokenClip[] = [];
  for (const file of files) {
    onStart?.(file);
    if (useProjectStore.getState().project.id !== projectId) {
      broken.push({ name: file.name, reason: "Another project was opened meanwhile. Add this clip again from the new video screen." });
      continue;
    }
    if (!MEDIA_FILE.test(file.type) && !MEDIA_EXTENSION.test(file.name)) {
      broken.push({ name: file.name, reason: plainImportReason(file) });
      continue;
    }
    let result: Awaited<ReturnType<ReturnType<typeof useProjectStore.getState>["importMedia"]>>;
    try {
      result = await useProjectStore.getState().importMedia(file);
    } catch (error) {
      broken.push({ name: file.name, reason: plainImportReason(file, error instanceof Error ? error.message : undefined) });
      continue;
    }
    if (!result.success) broken.push({ name: file.name, reason: plainImportReason(file, result.error?.message) });
  }
  return broken;
}

export type PlanChoice =
  /** Keep whatever plan the project has (a script written before). */
  | { readonly use: "existing" }
  /** The parsed paste replaces the plan. */
  | { readonly use: "pasted"; readonly plan: VideoPlan }
  /** No plan: the plan view drafts one from the clips. */
  | { readonly use: "none" };

/**
 * Saves what "Continue" means: the plan chosen, and the kind of each clip that has one, as one undo step. A project
 * with no plan gets an empty one to hold the kinds (it has no lines, so it still counts as having no plan).
 */
export async function savePlanAndKinds(choice: PlanChoice, kinds: Readonly<Record<string, MediaKindTag | null>>): Promise<void> {
  const actions = [];
  if (choice.use === "pasted") actions.push(planAction("plan/set", { plan: choice.plan }));
  else if (!planState()) actions.push(planAction("plan/set", { plan: emptyVideoPlan("written") }));
  const decided = Object.fromEntries(Object.entries(kinds).filter((entry): entry is [string, MediaKindTag] => entry[1] !== null));
  if (Object.keys(decided).length) {
    const before = planState()?.mediaKinds ?? {};
    // A kind the person set earlier is theirs, whatever the rule says now.
    const merged = { ...before, ...decided };
    for (const [id, tag] of Object.entries(before)) if (tag.chosenBy === "person" && decided[id]?.chosenBy !== "person") merged[id] = tag;
    actions.push(planAction("plan/setState", { patch: { mediaKinds: merged } }));
  }
  const result = await runPlanActions("New video: plan and clip kinds", actions);
  if (!result.success) throw new Error(result.error?.message ?? "The plan could not be saved. Try again.");
}

/** "Skip to editor": the clips are in; the main footage goes on the timeline as it does after a drop on Home. Nothing else. */
export async function skipToEditor(): Promise<void> {
  await placeMainFootage();
}
