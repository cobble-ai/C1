import type { MediaItem } from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";

/**
 * Every clip with sound is transcribed without being asked, so an agent has words to cut by: clips on the timeline
 * first, then the rest of the library, shortest first: a founder watches this list, and one 11-minute clip in the
 * middle of it held up ten short ones (prompt 29). One at a time; a clip that fails is skipped and the
 * queue goes on (the Footage panel can try it again).
 */
const tried = new Set<string>();
const failures = new Map<string, number>();
let busy = false;

/** Clips with a sound track, which is all that can be transcribed. */
export function hasSound(item: MediaItem): boolean {
  if (item.isPlaceholder) return false;
  if (item.type === "audio") return true;
  return item.type === "video" && ((item.metadata.channels ?? 0) > 0 || item.metadata.hasAudio === true);
}

/** Which clip to transcribe next: on the timeline first, then the shortest. */
export function nextToTranscribe(items: readonly MediaItem[], onTimeline: ReadonlySet<string>, done: (id: string) => boolean): MediaItem | undefined {
  const waiting = items.filter((item) => hasSound(item) && !done(item.id) && (item.metadata.duration ?? 0) >= 0.5);
  return waiting.find((item) => onTimeline.has(item.id)) ?? [...waiting].sort((a, b) => (a.metadata.duration ?? 0) - (b.metadata.duration ?? 0))[0];
}

async function next(): Promise<void> {
  if (busy) return;
  const { project, hasOpenProject } = useProjectStore.getState();
  if (!hasOpenProject) return;
  const used = new Set(project.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.mediaId)));
  // A clip that already has words, or is being transcribed, is left alone: its entry is not refreshed over.
  const entries = getSourceTranscriptStore().getState().entries;
  const settled = (id: string) => ["ready", "transcribing", "queued"].includes(entries[id]?.status ?? "");
  const media = nextToTranscribe(project.mediaLibrary.items, used, (id) => tried.has(id) || settled(id));
  if (!media) return;
  busy = true;
  tried.add(media.id);
  try {
    const store = getSourceTranscriptStore().getState();
    const entry = await store.refresh(media, { willTranscribe: true });
    if (entry.status === "none") await store.transcribe(media);
  } catch {
    // Reading the file failed before the store could record why: try it again later, at most twice more, so it does
    // not sit as "waiting" for ever. (A failed transcription is recorded by the store and not retried here.)
    const count = (failures.get(media.id) ?? 0) + 1;
    failures.set(media.id, count);
    if (count < 3) setTimeout(() => {
      tried.delete(media.id);
      void next();
    }, 5_000);
  } finally {
    busy = false;
    void next();
  }
}

let started = false;

export function startAutoTranscribe(): void {
  if (started) return;
  started = true;
  // A moment after the project changes, so words that come with a project (the sample, a saved transcript) land first.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void next(), SETTLE_MS);
  };
  useProjectStore.subscribe((state) => state.project, soon);
  soon();
}

const SETTLE_MS = 1500;
