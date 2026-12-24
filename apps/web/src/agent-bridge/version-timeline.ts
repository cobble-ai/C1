import { ActionHistory, addVersion, currentVersion, emptyEdits, createVersionSet, replaceEdits, type Action, type ActionResult, type Project, type Timeline, type VersionEdits, type VersionSet } from "@openreel/core";
import { autoSaveManager, setSavedExtras } from "../services/auto-save";
import { LazyActionExecutor } from "../services/lazy-action-executor";
import { getLoadedEngineModules } from "../services/lazy-engines";
import { onProjectOpened } from "../services/project-opened";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";

/**
 * The cuts of a project. One is in front: it is the open project itself. The
 * others wait here, each with its whole timeline and its own undo steps.
 *
 * An agent can also edit a cut that is not in front (`onVersion`). That work
 * happens on a copy, never in the open project, so the screen and the cut in
 * front do not change.
 */
interface Memory {
  timeline: Timeline;
  textClips: unknown[];
  shapeClips: unknown[];
  svgClips: unknown[];
  stickerClips: unknown[];
  codeOverlays: unknown[];
  undo: unknown[];
  redo: unknown[];
}

const memory = new Map<string, Memory>();
/** The project the versions in memory belong to. */
let owner = "";

type Titled = { id: string; text?: string };

function memoryOf(project: Project, history: ActionHistory): Memory {
  return structuredClone({
    timeline: project.timeline,
    textClips: [...(project.textClips ?? [])],
    shapeClips: [...(project.shapeClips ?? [])],
    svgClips: [...(project.svgClips ?? [])],
    stickerClips: [...(project.stickerClips ?? [])],
    codeOverlays: [...(project.codeOverlays ?? [])],
    undo: [...history.getHistoryEntries()],
    redo: [...history.getRedoEntries()],
  }) as Memory;
}

function editsFrom(saved: Memory): VersionEdits {
  const titles = saved.textClips as Titled[];
  return {
    // The opening is the title edit_opening placed, so undoing the title undoes the opening.
    opening: titles.find((clip) => clip.id.startsWith("opening-"))?.text?.replace(/\s+/g, " ").trim() ?? "",
    clips: saved.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({
      id: String(clip.id),
      mediaId: String(clip.mediaId),
      track: track.id,
      start: Number(clip.startTime),
      duration: Number(clip.duration),
      inPoint: Number(clip.inPoint),
      outPoint: Number(clip.outPoint),
      volume: Number(clip.volume ?? 1),
      speed: Number(clip.speed ?? 1),
    }))),
    captions: (saved.timeline.subtitles ?? []).map((cue) => ({
      id: cue.id,
      text: cue.text,
      start: cue.startTime,
      end: cue.endTime,
      // What the viewer sees of the style, so two caption styles are a difference (AUDIT.md M8).
      style: cue.style || cue.animationStyle
        ? JSON.stringify([cue.style?.fontFamily, cue.style?.fontSize, cue.style?.color, cue.style?.position, cue.animationStyle ?? null, cue.style?.fontWeight ?? null, cue.style?.strokeWidth ?? null, cue.style?.shadowBlur ?? null, cue.style?.backgroundColor ?? null])
        : "default",
    })),
    broll: [],
    overlays: [
      ...titles.map((clip) => clip.text?.replace(/\s+/g, " ").trim() ?? ""),
      ...(saved.shapeClips as Array<{ shapeType?: string; startTime?: number }>).map((clip) => `${clip.shapeType}@${clip.startTime}`),
      ...(saved.codeOverlays as Array<{ template?: string; code?: string; start?: number; duration?: number; params?: unknown }>)
        .map((item) => `${item.template ?? item.code}@${item.start}+${item.duration}${JSON.stringify(item.params ?? {})}`),
    ],
  };
}

function frontId(): string {
  return currentVersion(useVersions.getState().set).id;
}

function store(id: string, saved: Memory): void {
  memory.set(id, saved);
  const set = replaceEdits(useVersions.getState().set, id, editsFrom(saved));
  if (JSON.stringify(set) !== JSON.stringify(useVersions.getState().set)) useVersions.setState({ set });
}

/** The speeds the video engine plays this cut's clips at. */
export function syncSpeeds(project: Project): void {
  const engine = getLoadedEngineModules()?.getSpeedEngine();
  if (!engine) return;
  for (const clip of project.timeline.tracks.flatMap((track) => track.clips)) {
    const span = clip.outPoint - clip.inPoint;
    engine.setClipSpeed(clip.id, Math.abs(clip.speed ?? 1), span);
    engine.setReverse(clip.id, clip.reversed === true || (clip.speed ?? 1) < 0, span);
    // Held frames (a freeze) live on the clip; the engine keeps its own copy, in memory only.
    const data = engine.getClipSpeedData(clip.id);
    if (data && (clip.freezeFrames?.length || data.freezeFrames.length)) data.freezeFrames = (clip.freezeFrames ?? []).map((freeze) => ({ ...freeze }));
  }
}

function install(saved: Memory): void {
  const copy = structuredClone(saved);
  useProjectStore.setState((state) => ({
    project: {
      ...state.project,
      timeline: copy.timeline,
      textClips: copy.textClips,
      shapeClips: copy.shapeClips,
      svgClips: copy.svgClips,
      stickerClips: copy.stickerClips,
      codeOverlays: copy.codeOverlays,
      modifiedAt: Date.now(),
    } as Project,
    clipUndoStack: [],
    clipRedoStack: [],
    templateUndoStack: [],
    templateRedoStack: [],
  }));
  const state = useProjectStore.getState();
  state.syncRenderProcessingFrom(state.project);
  state.actionExecutor.getHistory().replaceStacks(copy.undo as never[], copy.redo as never[]);
}

/**
 * The cut in front as it is now, with its undo steps: a chat checkpoint (prompt 24). Opaque to the caller; hand it back
 * to restoreFrontCut to put it on screen again.
 */
export function captureFrontCut(): unknown {
  const state = useProjectStore.getState();
  return memoryOf(state.getFullProject(), state.actionExecutor.getHistory());
}

/** Put a cut from captureFrontCut back on screen, undo steps and all. */
export function restoreFrontCut(saved: unknown): void {
  if (saved && typeof saved === "object" && "timeline" in saved) install(saved as Memory);
}

/** Store the timeline and its undo steps on the version that is in front. */
export function rememberVersion(): void {
  if (desk) return; // A cut off screen is stored when its call ends.
  const state = useProjectStore.getState();
  owner = state.project.id;
  store(frontId(), memoryOf(state.getFullProject(), state.actionExecutor.getHistory()));
}

/** The new version starts as a copy of the picture, with its own empty undo steps, and comes to the front. */
export function forkOntoNewVersion(name: string): void {
  rememberVersion();
  const leaving = memory.get(frontId())!;
  useVersions.getState().fork(name);
  store(frontId(), { ...structuredClone(leaving), undo: [], redo: [] });
  useProjectStore.getState().actionExecutor.getHistory().replaceStacks([], []);
}

/** Copy one version into several new ones. Nothing on screen changes. Returns their ids. */
export function addVersions(specs: ReadonlyArray<{ name: string; brief: string }>, from?: string): string[] {
  rememberVersion();
  const source = from ?? useVersions.getState().set.mainId;
  const saved = memory.get(source);
  if (!saved) throw new Error(`No version ${source}.`);
  const ids: string[] = [];
  for (const spec of specs) {
    const added = addVersion(useVersions.getState().set, source, spec.name, spec.brief);
    memory.set(added.id, { ...structuredClone(saved), undo: [], redo: [] });
    useVersions.setState({ set: added.set });
    ids.push(added.id);
  }
  return ids;
}

/** Put that version's timeline and its own undo steps on screen. */
export function switchToVersion(versionId: string): void {
  if (frontId() === versionId) return;
  if (!useVersions.getState().set.versions.some((version) => version.id === versionId)) throw new Error(`No version ${versionId}.`);
  rememberVersion();
  useVersions.getState().switchTo(versionId);
  const saved = memory.get(versionId);
  if (saved) install(saved);
  else useProjectStore.getState().actionExecutor.getHistory().replaceStacks([], []);
}

/** Make a version the main one, and show it. */
export function makeMainVersion(versionId: string): void {
  switchToVersion(versionId);
  useVersions.getState().makeMainVersion(versionId);
}

/** Remove a version. The main version comes to the front if the removed one was there. */
export function removeVersion(versionId: string): void {
  const { set } = useVersions.getState();
  if (versionId === set.mainId) throw new Error("The main version stays. Make another one main first.");
  if (versionId === set.currentId) switchToVersion(set.mainId);
  useVersions.getState().remove(versionId);
  memory.delete(versionId);
}

/** A version as a project of its own, for drawing or exporting it off screen. Its titles and graphics travel with it. */
export function projectOfVersion(versionId: string): Project {
  const state = useProjectStore.getState();
  const full = state.getFullProject();
  const saved = versionId === frontId() ? memoryOf(full, new ActionHistory()) : structuredClone(memory.get(versionId));
  if (!saved) throw new Error(`No version ${versionId}.`);
  return asProject(full, saved, true);
}

function asProject(base: Project, saved: Memory, drawn: boolean): Project {
  const { textClips, shapeClips, svgClips, stickerClips } = saved;
  return {
    ...base,
    timeline: drawn ? { ...saved.timeline, ownOverlays: { textClips, shapeClips, svgClips, stickerClips } as never } : saved.timeline,
    textClips,
    shapeClips,
    svgClips,
    stickerClips,
    codeOverlays: saved.codeOverlays,
  } as Project;
}

/** Run `draw` with the video engine's speeds set for this cut, then for the one on screen again. */
export function withSpeedsOf<T>(project: Project, draw: () => Promise<T>): Promise<T> {
  // One at a time: the engine has one set of speeds.
  const turn = speeds.then(async () => {
    syncSpeeds(project);
    try {
      return await draw();
    } finally {
      syncSpeeds(useProjectStore.getState().project);
    }
  });
  speeds = turn.catch(() => undefined);
  return turn;
}

let speeds: Promise<unknown> = Promise.resolve();

// --- Editing a cut that is not in front ---

/** What the bridge's tools need from a cut. The project store is one; so is a cut off screen. */
export interface Cut {
  readonly versionId: string;
  readonly project: Project;
  readonly hasOpenProject: boolean;
  getFullProject(): Project;
  executeAction(action: Action): Promise<ActionResult>;
  undo(): Promise<ActionResult>;
  redo(): Promise<ActionResult>;
  beginHistoryGroup(description?: string, id?: string): void;
  endHistoryGroup(): void;
}

class Desk implements Cut {
  project: Project;
  readonly hasOpenProject = true;
  readonly history = new ActionHistory();
  readonly projectId: string;
  changed = false;
  private readonly executor = new LazyActionExecutor(this.history);

  constructor(readonly versionId: string, saved: Memory) {
    const state = useProjectStore.getState();
    const copy = structuredClone(saved);
    this.projectId = state.project.id;
    // The media library is only read by timeline edits; the outer object is a copy so nothing here reaches the open project.
    this.project = asProject({ ...state.project, mediaLibrary: { ...state.project.mediaLibrary, items: [...state.project.mediaLibrary.items] } }, copy, false);
    this.history.replaceStacks(copy.undo as never[], copy.redo as never[]);
  }

  getFullProject(): Project {
    return this.project;
  }

  private async run(work: () => Promise<ActionResult>): Promise<ActionResult> {
    const result = await work();
    if (result.success) {
      this.changed = true;
      this.project = { ...this.project };
    }
    return result;
  }

  executeAction(action: Action): Promise<ActionResult> {
    return this.run(() => this.executor.execute(action, this.project));
  }

  undo(): Promise<ActionResult> {
    return this.run(() => this.executor.undo(this.project));
  }

  redo(): Promise<ActionResult> {
    return this.run(() => this.executor.redo(this.project));
  }

  beginHistoryGroup(description?: string, id?: string): void {
    this.history.beginGroup(description, id);
  }

  endHistoryGroup(): void {
    this.history.endGroup();
  }
}

let desk: Desk | null = null;

/** The cut the current call works on: the one on screen, or one off screen. */
export function theCut(): Cut {
  return desk ?? Object.assign(Object.create(useProjectStore.getState()) as ReturnType<typeof useProjectStore.getState>, { versionId: frontId() });
}

/** True while the current call works on a cut that is not on screen. */
export function offScreen(): boolean {
  return desk !== null;
}

/**
 * Run a call on one version. On the version in front this is an ordinary call.
 * On any other, the work is done on a copy and stored when it ends, unless the
 * person opened that version meanwhile: then their screen wins.
 */
export async function onVersion<T>(versionId: string | undefined, work: () => Promise<T>): Promise<T> {
  const { set } = useVersions.getState();
  if (!versionId || versionId === set.currentId) return work();
  const saved = memory.get(versionId);
  if (!saved || !set.versions.some((version) => version.id === versionId)) {
    throw new Error(`Not done. No version ${versionId}. Call list_versions.`);
  }
  const mine = new Desk(versionId, saved);
  desk = mine;
  try {
    const result = await work();
    if (mine.changed) {
      const now = useVersions.getState().set;
      if (useProjectStore.getState().project.id !== mine.projectId) throw new Error("Not done. The person opened another project meanwhile.");
      if (now.currentId === versionId) throw new Error(`Not done. The person opened ${versionId} in the editor meanwhile, so nothing was changed. Read it and try again.`);
      if (!memory.has(versionId)) throw new Error(`Not done. The person deleted ${versionId} meanwhile.`);
      store(versionId, memoryOf(mine.project, mine.history));
    }
    return result;
  } finally {
    desk = null;
  }
}

// --- Saving versions with the project ---

interface SavedVersions {
  format: 1;
  set: VersionSet;
  cuts: Record<string, Omit<Memory, "undo" | "redo">>;
}

/** The versions that are not in front, for the saved project. Undo steps are not saved, as for the project itself. */
function savedVersions(project: Project): Partial<Project> {
  if (project.id !== owner) return {};
  const { set } = useVersions.getState();
  if (set.versions.length < 2) return { cutVersions: undefined };
  const cuts: SavedVersions["cuts"] = {};
  for (const version of set.versions) {
    const saved = memory.get(version.id);
    if (!saved || version.id === set.currentId) continue;
    const { undo: _undo, redo: _redo, ...cut } = saved;
    cuts[version.id] = cut;
  }
  return { cutVersions: { format: 1, set, cuts } satisfies SavedVersions };
}

function isSaved(value: unknown): value is SavedVersions {
  const saved = value as SavedVersions | undefined;
  return saved?.format === 1 && Array.isArray(saved.set?.versions) && typeof saved.cuts === "object"
    && saved.set.versions.some((version) => version.id === saved.set.currentId)
    && saved.set.versions.every((version) => version.id === saved.set.currentId || Array.isArray(saved.cuts[version.id]?.timeline?.tracks));
}

function openVersions(project: Project): void {
  memory.clear();
  owner = project.id;
  if (!isSaved(project.cutVersions)) {
    useVersions.setState({ set: createVersionSet(emptyEdits()) });
    return;
  }
  const saved = structuredClone(project.cutVersions);
  for (const [id, cut] of Object.entries(saved.cuts)) memory.set(id, { ...cut, undo: [], redo: [] });
  useVersions.setState({ set: { ...saved.set, versions: saved.set.versions.map((version) => ({ ...version, undo: [], redo: [] })) } });
}

let installed = false;

/** Keep versions with their project: opened with it, saved with it. Called once, with the editor. */
export function installVersions(): void {
  if (installed) return;
  installed = true;
  if (useProjectStore.getState().hasOpenProject) openVersions(useProjectStore.getState().project);
  onProjectOpened(openVersions);
  setSavedExtras(savedVersions);
  useVersions.subscribe((state, previous) => {
    const { project, hasOpenProject, getFullProject } = useProjectStore.getState();
    if (state.set !== previous.set && hasOpenProject && project.id === owner && autoSaveManager.isInitialized()) autoSaveManager.markDirty(getFullProject());
  });
}
