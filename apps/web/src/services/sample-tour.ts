/**
 * The sample shoot as a guided first video: it opens a sample project and runs it through the real flow, New video
 * with the sample clips and a sample plan pasted, then Plan, Make the cut, the editor, the check, Export and the end
 * screen. At most five coach marks, one per screen, each one short line pointing at the one thing to press. Works with
 * no agent connected: the sample's words ship with it and the cut builder is Cobble's own code.
 */
import type { Subtitle } from "@openreel/core";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";
import { useProjectStore } from "../stores/project-store";
import { createVideoProject, importClips } from "../video-plan/new-video-actions";
import { noteNewVideo, noteStart } from "./journey";
import { leavePlanTextForNewVideo } from "./new-video-handoff";

/** The sample's plan: a Pick one (the end line has words the speaker never said, so both clips are offered) and a layout with a screen. */
export const SAMPLE_PLAN = `COBBLE PLAN
HOOK | "The camera has a very bright screen that you can read outside." | face-close
1 | "The battery lasts for about nine hours of normal recording." | face-top-screen-bottom | screen: the camera's screen
END | "The microphone picks up my voice, clearly even next to a busy road, all day long." | broll-over-voice | the street`;

export const SAMPLE_FILES = ["talking-head.mp4", "broll-screen.mp4", "broll-battery.mp4", "broll-street.mp4"] as const;

export type TourMark = "new-video" | "plan" | "cut" | "editor" | "done";
export const TOUR_MARKS: readonly TourMark[] = ["new-video", "plan", "cut", "editor", "done"];

export interface TourState {
  projectId: string;
  /** Marks the person closed (or pressed through). */
  dismissed: TourMark[];
  skipped: boolean;
  startedAt: number;
}

const KEY = "cobble-sample-tour";
const listeners = new Set<() => void>();

export function tourState(): TourState | null {
  try {
    const raw = localStorage.getItem(KEY);
    const value = raw ? (JSON.parse(raw) as TourState) : null;
    return value && typeof value.projectId === "string" ? { ...value, dismissed: Array.isArray(value.dismissed) ? value.dismissed : [] } : null;
  } catch {
    return null;
  }
}

function save(state: TourState | null): void {
  try {
    if (state) localStorage.setItem(KEY, JSON.stringify(state));
    else localStorage.removeItem(KEY);
  } catch { /* the tour is a nicety */ }
  for (const listener of listeners) listener();
}

export function subscribeTour(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dismissMark(mark: TourMark): void {
  const state = tourState();
  if (!state || state.dismissed.includes(mark)) return;
  save({ ...state, dismissed: [...state.dismissed, mark] });
}

export function skipTour(): void {
  const state = tourState();
  if (state) save({ ...state, skipped: true });
}

/** The mark due on this screen for this project, if any. */
export function markDue(mark: TourMark, projectId: string | undefined, state: TourState | null = tourState()): boolean {
  return Boolean(state && !state.skipped && projectId && state.projectId === projectId && !state.dismissed.includes(mark));
}

async function fetchSample(): Promise<{ files: File[]; words: Subtitle[] }> {
  const base = `${import.meta.env.BASE_URL}sample/`;
  const get = async (name: string) => {
    const response = await fetch(base + name);
    if (!response.ok) throw new Error("The sample shoot is missing from this copy of Cobble.");
    return response;
  };
  const files = await Promise.all(SAMPLE_FILES.map(async (name) => new File([await (await get(name)).blob()], name, { type: "video/mp4" })));
  const words = (await (await get("talking-head.words.json")).json()) as Subtitle[];
  return { files, words };
}

/** "Try the sample shoot": a sample video with its clips in, its words known and its plan pasted, on New video. */
export async function startSampleTour(): Promise<string> {
  const { files, words } = await fetchSample();
  const id = await createVideoProject("Sample shoot");
  noteStart(id, "sample");
  noteNewVideo(id);
  const broken = await importClips(files, id);
  if (broken.length) throw new Error(broken.map((clip) => `${clip.name}: ${clip.reason}`).join(" "));
  const talking = useProjectStore.getState().project.mediaLibrary.items.find((item) => item.name === SAMPLE_FILES[0]);
  if (talking) await getSourceTranscriptStore().getState().adopt(talking, words, "whisper-words");
  await useProjectStore.getState().forceSave().catch(() => undefined);
  save({ projectId: id, dismissed: [], skipped: false, startedAt: Date.now() });
  leavePlanTextForNewVideo(SAMPLE_PLAN);
  window.location.hash = `#/new-video?projectId=${encodeURIComponent(id)}`;
  return id;
}
