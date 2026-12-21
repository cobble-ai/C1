/**
 * Media added while planning (prompt 20, part 6) is information for Claude, never clips. Each file becomes a
 * reference in usePlanRefs: an image as one small JPEG; a video as its length, a thumbnail, a few frames and a
 * transcript, made on this device with the same tools as studying a reel. The agent sees them with read_reference.
 * Nothing here imports media, adds clips or touches the plan's shots: footage only comes in through Ready to edit.
 */
import { attachmentOf, fileOf, findRef, keepFile, usePlanRefs, type MessageAttachment, type PlanRef, type PlanRefFrame } from "../../stores/plan-refs-store";
import { frameTimes, grabFrames, studyFile, timedTranscript, type StudyDeps } from "../instagram/study";
import { transcribeHere } from "../style/style-analysis";
import type { TimedWord } from "../style/style-profile";

/** Frames a video reference gets: the opening and a spread after it. */
export const REF_FRAMES = 8;
/** Only this much of a long video is listened to. */
export const REF_LISTEN_SECONDS = 180;
const IMAGE_MAX = 1280;
const THUMB = 160;

export interface PlanRefDeps {
  /** A picture as a JPEG at most `max` px on its longer side (base64, no prefix). */
  imageJpeg?: (file: File, max: number) => Promise<string>;
  duration?: (file: File) => Promise<number>;
  grab?: typeof grabFrames;
  transcribe?: (file: File, onProgress: (fraction: number) => void) => Promise<TimedWord[]>;
}

export const isPlanMedia = (file: File): boolean => /^(image|video)\//.test(file.type) || /\.(png|jpe?g|gif|webp|heic|mp4|mov|m4v|webm)$/i.test(file.name);
const isVideo = (file: File): boolean => file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
const plainName = (file: File) => file.name.replace(/[\r\n]+/g, " ").slice(0, 120) || "file";

async function imageJpeg(file: File, max: number): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("the picture could not be drawn");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "";
  } finally {
    bitmap.close();
  }
}

async function videoDuration(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "metadata";
  video.muted = true;
  video.src = url;
  try {
    return await new Promise<number>((done, fail) => {
      video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : 0);
      video.onerror = () => fail(new Error("the video could not be opened"));
    });
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

let queue: Promise<void> = Promise.resolve();

/** Add files as references for this project. Returns them at once; each is read in the background, one at a time. */
export function addPlanFiles(input: FileList | readonly File[], projectId: string, deps: PlanRefDeps = {}): PlanRef[] {
  const added: PlanRef[] = [];
  for (const file of Array.from(input).filter(isPlanMedia)) {
    const ref = usePlanRefs.getState().add({ projectId, name: plainName(file), kind: isVideo(file) ? "video" : "image", step: "Waiting" });
    keepFile(ref.id, file);
    added.push(ref);
    queue = queue.then(() => readRef(ref.id, file, deps)).catch(() => undefined);
  }
  return added;
}

/** Wait until every reference added so far has been read (for tests and Send). */
export function planRefsSettled(): Promise<void> {
  return queue;
}

async function readRef(id: string, file: File, deps: PlanRefDeps): Promise<void> {
  const store = usePlanRefs.getState();
  if (!findRef(id)) return;
  try {
    if (!isVideo(file)) {
      store.update(id, { step: "Reading the picture" });
      const toJpeg = deps.imageJpeg ?? imageJpeg;
      const data = await toJpeg(file, IMAGE_MAX);
      const thumb = await toJpeg(file, THUMB).catch(() => "");
      store.update(id, { status: "ready", step: undefined, frames: [{ time: 0, data }], ...(thumb ? { thumb: `data:image/jpeg;base64,${thumb}` } : {}) });
      return;
    }
    store.update(id, { step: "Picking frames" });
    const seconds = await (deps.duration ?? videoDuration)(file);
    const grab = deps.grab ?? grabFrames;
    const frames: PlanRefFrame[] = await grab(file, frameTimes(seconds, [], REF_FRAMES));
    const [thumb] = await grab(file, [Math.min(1, seconds / 2)], THUMB).catch(() => []);
    store.update(id, { seconds, frames, ...(thumb ? { thumb: `data:image/jpeg;base64,${thumb.data}` } : {}), step: "Listening" });
    let transcript = "";
    try {
      const words = await (deps.transcribe ?? transcribeHere)(file, () => undefined);
      transcript = timedTranscript(words.filter((word) => word.start < REF_LISTEN_SECONDS));
    } catch {
      transcript = "";
    }
    store.update(id, { status: "ready", step: undefined, transcript });
  } catch (error) {
    store.update(id, { status: "failed", step: undefined, error: error instanceof Error ? error.message : "it could not be read" });
  }
}

/** The words for the agent about the files on a message. Empty with none. */
export function referencesContext(attachments: readonly MessageAttachment[]): string {
  if (!attachments.length) return "";
  const list = attachments
    .map((item) => `${item.id} "${item.name}" (${item.kind === "video" ? `video${item.seconds ? `, ${Math.round(item.seconds)} s` : ""}` : "image"})`)
    .join("; ");
  return [
    `The person attached ${attachments.length === 1 ? "a file" : `${attachments.length} files`} to this message: ${list}.`,
    "These are references, not footage: a bug to explain, a video they like, a screenshot. Call read_reference with an id to see it (images as images; videos as frames and a transcript).",
    "Never treat them as clips, never offer to edit them, and never put them in the plan's shots. Footage comes in only after the person presses Ready to edit.",
  ].join(" ");
}

export interface ToolResult {
  text: string;
  isError?: boolean;
  images?: Array<{ mimeType: string; data: string }>;
}

/** read_reference: a file the person added while planning. */
export function readReference(input: Record<string, unknown>): ToolResult {
  const id = typeof input.id === "string" ? input.id : "";
  const ref = findRef(id);
  if (!ref) {
    const known = usePlanRefs.getState().refs.map((item) => `${item.id} "${item.name}"`).join(", ");
    return { text: `Not done. ${id ? `No file ${id} was added.` : "Pass the id of a file the person added."}${known ? ` Files added: ${known}.` : " The person has not added any files while planning."}`, isError: true };
  }
  if (ref.status === "reading") return { text: `${ref.id} "${ref.name}" is still being read (${ref.step ?? "working"}). Try again in a moment.`, isError: true };
  if (ref.status === "failed") return { text: `${ref.id} "${ref.name}" could not be read: ${ref.error ?? "unknown error"}.`, isError: true };
  const rule = "A reference, not footage: never edit it, never use it as a clip or a shot.";
  if (ref.kind === "image") {
    return { text: `${ref.id} "${ref.name}": an image the person added while planning. ${rule}`, images: ref.frames.map((frame) => ({ mimeType: "image/jpeg", data: frame.data })) };
  }
  const lines = [
    `${ref.id} "${ref.name}": a video the person added while planning, ${ref.seconds ? `${ref.seconds.toFixed(1)} s` : "length unknown"}. ${rule}`,
    `Frames at: ${ref.frames.map((frame) => `${frame.time.toFixed(1)} s`).join(", ") || "none"}.`,
    ref.transcript ? `Transcript:\n${ref.transcript}` : "Nothing is said in it (or the speech could not be transcribed).",
    ref.studiedAs ? `Also studied as inspiration: ${ref.studiedAs} on the board.` : "",
  ].filter(Boolean);
  return { text: lines.join("\n"), images: ref.frames.map((frame) => ({ mimeType: "image/jpeg", data: frame.data })) };
}

/** "Study as inspiration" on a video attachment: the reel breakdown, saved to the board. Nothing else. */
export async function studyRefAsInspiration(id: string, deps: StudyDeps = {}): Promise<string | null> {
  const ref = findRef(id);
  const file = fileOf(id);
  if (!ref || ref.kind !== "video" || !file) return null;
  const item = await studyFile(file, deps);
  usePlanRefs.getState().update(id, { studiedAs: item.id });
  return item.id;
}

export { attachmentOf };
