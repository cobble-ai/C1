import { currentVersion, replaceEdits, type Clip, type VersionEdits } from "@openreel/core";
import { useEngineStore } from "../stores/engine-store";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";

interface SavedClip {
  trackId: string;
  clip: Clip;
}

interface Memory {
  clips: SavedClip[];
  subtitles: unknown[];
  /** Titles, including the opening line, belong to one version. */
  textClips: unknown[];
  /** Motion overlays belong to one version too. */
  codeOverlays: unknown[];
  undo: unknown[];
  redo: unknown[];
}

const memory = new Map<string, Memory>();

function capture(): Memory {
  const store = useProjectStore.getState();
  const history = store.actionExecutor.getHistory();
  const clips: SavedClip[] = store.project.timeline.tracks.flatMap((track) =>
    track.clips.map((clip) => ({ trackId: track.id, clip: structuredClone(clip) })),
  );
  return {
    clips,
    subtitles: structuredClone(store.project.timeline.subtitles ?? []),
    textClips: structuredClone(useEngineStore.getState().getTitleEngine()?.getAllTextClips() ?? store.project.textClips ?? []),
    codeOverlays: structuredClone(store.project.codeOverlays ?? []),
    undo: structuredClone(history.getHistoryEntries()),
    redo: structuredClone(history.getRedoEntries()),
  };
}

function editsFrom(versionId: string, saved: Memory): VersionEdits {
  const current = useVersions.getState().set.versions.find((version) => version.id === versionId);
  return {
    opening: current?.edits.opening ?? "",
    clips: saved.clips.map((entry) => ({
      id: String(entry.clip.id),
      mediaId: String(entry.clip.mediaId),
      track: entry.trackId,
      start: Number(entry.clip.startTime),
      duration: Number(entry.clip.duration),
      inPoint: Number(entry.clip.inPoint),
      outPoint: Number(entry.clip.outPoint),
      volume: Number(entry.clip.volume ?? 1),
      speed: Number(entry.clip.speed ?? 1),
    })),
    captions: (saved.subtitles as Array<{ id: string; text: string; startTime: number; endTime: number; style?: Record<string, unknown>; animationStyle?: string }>).map((cue) => ({
      id: cue.id,
      text: cue.text,
      start: cue.startTime,
      end: cue.endTime,
      // What the viewer sees of the style, so two caption styles are a difference (AUDIT.md M8).
      style: cue.style || cue.animationStyle
        ? JSON.stringify([cue.style?.fontFamily, cue.style?.fontSize, cue.style?.color, cue.style?.position, cue.animationStyle ?? null])
        : "default",
    })),
    broll: [],
  };
}

function install(saved: Memory): void {
  useProjectStore.setState((state) => {
    const byTrack = new Map<string, unknown[]>();
    for (const entry of saved.clips) {
      const list = byTrack.get(entry.trackId) ?? [];
      list.push(structuredClone(entry.clip));
      byTrack.set(entry.trackId, list);
    }
    return {
      project: {
        ...state.project,
        textClips: structuredClone(saved.textClips) as typeof state.project.textClips,
        codeOverlays: structuredClone(saved.codeOverlays ?? []) as typeof state.project.codeOverlays,
        modifiedAt: Date.now(),
        timeline: {
          ...state.project.timeline,
          tracks: state.project.timeline.tracks.map((track) => ({
            ...track,
            clips: (byTrack.get(track.id) ?? []) as typeof track.clips,
          })),
          subtitles: structuredClone(saved.subtitles) as typeof state.project.timeline.subtitles,
        },
      },
    };
  });
  useEngineStore.getState().getTitleEngine()?.loadTextClips(structuredClone(saved.textClips) as never[]);
  const history = useProjectStore.getState().actionExecutor.getHistory();
  history.replaceStacks(saved.undo as never[], saved.redo as never[]);
}

/** Store the timeline and its undo stack on the version that is in front. */
export function rememberVersion(versionId?: string): void {
  const versions = useVersions.getState();
  const id = versionId ?? currentVersion(versions.set).id;
  const saved = capture();
  memory.set(id, saved);
  useVersions.setState({ set: replaceEdits(versions.set, id, editsFrom(id, saved)) });
}

/** The new version starts as a copy of the picture, with its own empty undo stack. */
export function forkOntoNewVersion(name: string): void {
  const leaving = currentVersion(useVersions.getState().set).id;
  rememberVersion(leaving);
  useVersions.getState().fork(name);
  const arrived = currentVersion(useVersions.getState().set).id;
  const copied = memory.get(leaving);
  memory.set(arrived, {
    clips: structuredClone(copied?.clips ?? []),
    subtitles: structuredClone(copied?.subtitles ?? []),
    textClips: structuredClone(copied?.textClips ?? []),
    codeOverlays: structuredClone(copied?.codeOverlays ?? []),
    undo: [],
    redo: [],
  });
  useProjectStore.getState().actionExecutor.getHistory().replaceStacks([], []);
}

/** Put that version's timeline and its own undo stack on screen. */
export function switchToVersion(versionId: string): void {
  const leaving = currentVersion(useVersions.getState().set).id;
  if (leaving === versionId) return;
  rememberVersion(leaving);
  useVersions.getState().switchTo(versionId);
  const saved = memory.get(versionId);
  if (saved) install(saved);
  else useProjectStore.getState().actionExecutor.getHistory().replaceStacks([], []);
}
