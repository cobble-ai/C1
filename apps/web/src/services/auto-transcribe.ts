import { useProjectStore } from "../stores/project-store";
import { getSourceTranscriptStore } from "../stores/source-transcript-store";

/**
 * Footage on the timeline is transcribed without being asked, so an agent has
 * words to cut by. Only what is on the timeline: B-roll in the library waits.
 */
const tried = new Set<string>();
let busy = false;

async function next(): Promise<void> {
  if (busy) return;
  const { project, hasOpenProject } = useProjectStore.getState();
  if (!hasOpenProject) return;
  const used = new Set(project.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.mediaId)));
  const media = project.mediaLibrary.items.find((item) => used.has(item.id) && !tried.has(item.id) && !item.isPlaceholder
    && (item.type === "audio" || (item.type === "video" && item.metadata.channels > 0)) && item.metadata.duration >= 2);
  if (!media) return;
  busy = true;
  tried.add(media.id);
  try {
    const store = getSourceTranscriptStore().getState();
    const entry = await store.refresh(media);
    if (entry.status === "none") await store.transcribe(media);
  } catch {
    // The Takes panel shows the failure and can try again.
  } finally {
    busy = false;
    void next();
  }
}

let started = false;

export function startAutoTranscribe(): void {
  if (started) return;
  started = true;
  useProjectStore.subscribe((state) => state.project, () => void next());
  void next();
}
