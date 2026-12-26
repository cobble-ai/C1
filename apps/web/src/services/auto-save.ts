import type { Project, ProjectVideoPlan } from "@openreel/core";
import { getProjectPreview, type ProjectPreview } from "./project-preview-cache";

interface AutoSaveConfig {
  interval: number;
  maxSlots: number;
  enabled: boolean;
  debounceTime: number;
}

/** What Home needs to know about a saved project without opening it. */
export interface PlanSummary {
  /** Lines in the video plan (0 = no plan). */
  lines: number;
  /** Media items in the library. */
  clips: number;
  /** Plan lines with a clip that says them (absent in saves made before prompt 13). */
  matched?: number;
  /** Clips on the timeline that carry a plan line: a cut was built from the plan. */
  tagged?: number;
  /** Clips on the timeline. */
  timelineClips?: number;
  /** The format chosen in the brief, e.g. "Storytime" (prompt 21's "Last video" line; absent when none is chosen). */
  format?: string;
  /** What it is about, for a card with nothing filmed yet: its hook, else the angle or the story (prompt 30). */
  words?: string;
}

/** The hook of a plan with nothing filmed yet, else what they said it is about. */
function planWords(plan: ProjectVideoPlan["plan"] | undefined): string {
  const hook = plan?.lines.find((line) => line.role === "hook" && line.text.trim()) ?? plan?.lines.find((line) => line.text.trim());
  const words = hook?.text ?? plan?.brief?.hook?.text ?? plan?.brief?.angle?.text ?? plan?.brief?.story?.text ?? "";
  return words.replace(/\s+/g, " ").trim().slice(0, 140);
}

export function summarisePlan(project: Pick<Project, "videoPlan" | "mediaLibrary"> & { timeline?: Pick<Project["timeline"], "tracks"> }): PlanSummary {
  const clips = (project.timeline?.tracks ?? []).flatMap((track) => track.clips ?? []);
  const words = planWords(project.videoPlan?.plan);
  return {
    lines: project.videoPlan?.plan.lines.length ?? 0,
    clips: project.mediaLibrary.items.length,
    matched: (project.videoPlan?.matches ?? []).filter((match) => match.status !== "missing").length,
    tagged: clips.filter((clip) => typeof (clip as { metadata?: Record<string, unknown> }).metadata?.planLineId === "string").length,
    timelineClips: clips.length,
    ...(project.videoPlan?.plan.brief?.format?.text ? { format: project.videoPlan.plan.brief.format.text } : {}),
    ...(words ? { words } : {}),
  };
}

export interface AutoSaveMetadata {
  id: string;
  projectId: string;
  projectName: string;
  timestamp: number;
  slot: number;
  isRecovery: boolean;
  preview?: ProjectPreview;
  plan?: PlanSummary;
}

interface AutoSaveRecord {
  id: string;
  projectId: string;
  projectName: string;
  timestamp: number;
  slot: number;
  data: string;
  preview?: ProjectPreview;
  plan?: PlanSummary;
}

const DEFAULT_CONFIG: AutoSaveConfig = {
  interval: 30000, // 30 seconds
  maxSlots: 3,
  enabled: true,
  debounceTime: 2000, // 2 seconds
};

const AUTO_SAVE_DB_NAME = "openreel-autosave";
const AUTO_SAVE_DB_VERSION = 1;
const AUTO_SAVE_STORE = "autosaves";

/** Adds the project's other versions to what is saved. Set by the versions module once it is loaded. */
let savedExtras: ((project: Project) => Partial<Project>) | null = null;

export function setSavedExtras(extras: ((project: Project) => Partial<Project>) | null): void {
  savedExtras = extras;
}

export function serializeProjectForAutoSave(project: Project): string {
  const mediaItems = project.mediaLibrary.items.map((item) => ({
    ...item,
    blob: null,
    fileHandle: null,
    waveformData: null,
    thumbnailUrl: item.thumbnailUrl?.startsWith("blob:")
      ? null
      : item.thumbnailUrl,
    filmstripThumbnails: undefined,
  }));

  return JSON.stringify({
    ...project,
    ...savedExtras?.(project),
    mediaLibrary: {
      ...project.mediaLibrary,
      items: mediaItems,
    },
  });
}

/** What Cobble itself fills in when a video opens. None of it is an edit. */
const BOOKKEEPING = new Set(["isPlaceholder", "thumbnailUrl", "filmstripThumbnails", "waveformData", "generatedShaders", "modifiedAt"]);
const authored = (data: string): string => {
  try { return JSON.stringify(JSON.parse(data), (key, value) => (BOOKKEEPING.has(key) ? undefined
    : value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value)); } catch { return data; }
};

type AutoSaveEventType = "saved" | "restored" | "error" | "recoveryAvailable";
type AutoSaveEventCallback = (data?: unknown) => void;

export class AutoSaveManager {
  private config: AutoSaveConfig;
  private db: IDBDatabase | null = null;
  private initializationPromise: Promise<void> | null = null;
  private savePromise: Promise<void> | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private debounceTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private lastSavedData: string = "";
  private lastSavedId: string = "";
  /** The open project as it was kept, for as long as nothing in it was changed. */
  private untouched: { authored: string; timestamp: number; thumbnailUrl?: string } | null = null;
  private currentSlot: number = 0;
  private listeners: Map<AutoSaveEventType, Set<AutoSaveEventCallback>> =
    new Map();

  private pendingProject: Project | null = null;
  private isDirty: boolean = false;
  private dirtyRevision = 0;
  private getProject: (() => Project) | null = null;

  private flushOnHide = (): void => {
    if (this.getProject) this.pendingProject = this.getProject();
    this.requestSave();
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") this.flushOnHide();
  };

  constructor(config: Partial<AutoSaveConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.config.maxSlots = Math.max(1, Math.floor(this.config.maxSlots) || 1);
  }

  isInitialized(): boolean {
    return this.db !== null;
  }

  async initialize(): Promise<void> {
    if (this.db) return;
    if (this.initializationPromise) return this.initializationPromise;

    this.initializationPromise = this.openDatabase()
      .then((db) => {
        this.db = db;
        db.onversionchange = () => {
          db.close();
          if (this.db === db) this.db = null;
        };
        db.onclose = () => { if (this.db === db) this.db = null; };
      })
      .catch((error) => {
        console.error("[AutoSave] Failed to initialize:", error);
        this.emit("error", { error, message: "Failed to initialize auto-save" });
      })
      .finally(() => {
        this.initializationPromise = null;
      });
    return this.initializationPromise;
  }

  private async createTransaction(mode: "readonly" | "readwrite"): Promise<IDBTransaction> {
    await this.initialize();
    const db = this.db;
    if (!db) throw new Error("Database not initialized");
    try {
      return db.transaction(AUTO_SAVE_STORE, mode);
    } catch (error) {
      // Safari can close a connection while a file chooser/background tab is open.
      // No transaction began, so reconnecting once cannot repeat a committed write.
      if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;
      if (this.db === db) this.db = null;
      await this.initialize();
      if (!this.db) throw error;
      return this.db.transaction(AUTO_SAVE_STORE, mode);
    }
  }

  private openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB not supported"));
        return;
      }

      const request = indexedDB.open(AUTO_SAVE_DB_NAME, AUTO_SAVE_DB_VERSION);

      request.onerror = () => {
        reject(
          new Error(
            `Failed to open auto-save database: ${request.error?.message}`,
          ),
        );
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains(AUTO_SAVE_STORE)) {
          const store = db.createObjectStore(AUTO_SAVE_STORE, {
            keyPath: "id",
          });
          store.createIndex("projectId", "projectId", { unique: false });
          store.createIndex("timestamp", "timestamp", { unique: false });
          store.createIndex("slot", "slot", { unique: false });
        }
      };
    });
  }

  start(getProject: () => Project): void {
    this.stop();
    this.getProject = getProject;
    this.pendingProject = getProject();

    if (!this.config.enabled) {
      return;
    }

    this.requestSave();

    // Set up periodic saves
    this.intervalId = setInterval(() => {
      this.pendingProject = getProject();
      this.requestSave();
    }, this.config.interval);

    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", this.flushOnHide);
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.debounceTimeoutId) {
      clearTimeout(this.debounceTimeoutId);
      this.debounceTimeoutId = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", this.flushOnHide);
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.getProject = null;
  }

  markDirty(project?: Project): void {
    // Capture the state that caused this dirty notification. The debounce can
    // fire well before the periodic refresh in start(), so relying on the
    // previous pendingProject would save an older snapshot.
    if (project) {
      this.pendingProject = project;
    } else if (this.getProject) {
      this.pendingProject = this.getProject();
    }
    this.isDirty = true;
    this.dirtyRevision += 1;

    if (!this.config.enabled) return;

    // Debounce the save
    if (this.debounceTimeoutId) {
      clearTimeout(this.debounceTimeoutId);
    }

    this.debounceTimeoutId = setTimeout(() => {
      this.debounceTimeoutId = null;
      this.requestSave();
    }, this.config.debounceTime);
  }

  private requestSave(): void {
    // Background failures are reported by flushPending; explicit forceSave calls
    // keep the rejection so callers cannot report an unsuccessful save as saved.
    void this.saveIfDirty().catch(() => {});
  }

  private async saveIfDirty(force = false): Promise<void> {
    if (!this.config.enabled && !force) return;
    if (this.savePromise) {
      await this.savePromise;
      if (force && this.isDirty) await this.saveIfDirty(true);
      return;
    }

    const pending = this.flushPending(force);
    this.savePromise = pending;
    try {
      await pending;
    } finally {
      this.savePromise = null;
    }
  }

  private async flushPending(force: boolean): Promise<void> {
    try {
      while (this.pendingProject && this.isDirty && (this.config.enabled || force)) {
        const project = this.pendingProject;
        const revision = this.dirtyRevision;
        const data = serializeProjectForAutoSave(project);

        if (data !== this.lastSavedData) {
          await this.save(project, data);
          this.lastSavedData = data;
        } else {
          // Runtime media updates can mark an unchanged authoring snapshot
          // dirty. Tell the UI it is already persisted without rotating a slot.
          this.emit("saved", { projectId: project.id, unchanged: true });
        }

        // Edits arriving while IndexedDB commits must be saved in a subsequent
        // snapshot. Never let an older write mark those newer edits as clean.
        this.isDirty = revision !== this.dirtyRevision;
      }
    } catch (error) {
      console.error("[AutoSave] Save failed:", error);
      this.emit("error", { error, message: "Auto-save failed" });
      throw error;
    }
  }

  private async save(project: Project, data: string): Promise<void> {
    if (!this.db) await this.initialize();
    if (!this.db) {
      throw new Error("Auto-save database not initialized");
    }

    // Opening a video is not editing it: until something in it is changed, its saves keep the date and the picture it had.
    if (this.lastSavedId !== project.id) {
      const kept = await this.newestOf(project.id);
      this.untouched = kept && { authored: authored(kept.data), timestamp: kept.timestamp, thumbnailUrl: kept.preview?.thumbnailUrl };
    }
    if (this.untouched && this.untouched.authored !== authored(data)) this.untouched = null;
    const picture = this.untouched?.thumbnailUrl;
    const record: AutoSaveRecord = {
      id: `${project.id}-slot-${this.currentSlot}`,
      projectId: project.id,
      projectName: project.name,
      timestamp: this.untouched?.timestamp ?? Date.now(),
      slot: this.currentSlot,
      data,
      preview: getProjectPreview(project.id, project.modifiedAt) ?? {
        duration: project.timeline.duration,
        modifiedAt: project.modifiedAt,
        ...(picture ? { thumbnailUrl: picture } : {}),
      },
      plan: summarisePlan(project),
    };

    await this.saveRecord(record);
    this.lastSavedId = project.id;

    this.currentSlot = (this.currentSlot + 1) % this.config.maxSlots;

    this.emit("saved", {
      projectId: project.id,
      timestamp: record.timestamp,
      slot: record.slot,
    });
  }

  private async saveRecord(record: AutoSaveRecord): Promise<void> {
    const tx = await this.createTransaction("readwrite");
    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject(new Error("Database not initialized"));
        return;
      }

      const store = tx.objectStore(AUTO_SAVE_STORE);
      const request = store.put(record);

      // A successful request is still provisional until its transaction commits.
      // Keep retention in this transaction and read keys only, avoiding copies
      // of every large project snapshot on every auto-save.
      const retainedIds = new Set(
        Array.from({ length: this.config.maxSlots }, (_, slot) =>
          `${record.projectId}-slot-${slot}`,
        ),
      );
      const keys = store.index("projectId").getAllKeys(record.projectId);
      keys.onsuccess = () => {
        for (const id of keys.result) {
          if (!retainedIds.has(String(id))) store.delete(id);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Auto-save transaction aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("Auto-save transaction failed"));
      request.onerror = () =>
        reject(new Error(`Failed to save: ${request.error?.message}`));
      keys.onerror = () => reject(keys.error ?? new Error("Failed to prune auto-saves"));
    });
  }

  /** The newest save of one project, or null when there is none (or it can't be read: the new save must not wait on it). */
  private async newestOf(projectId: string): Promise<AutoSaveRecord | null> {
    try {
      const tx = await this.createTransaction("readonly");
      const saves = await new Promise<AutoSaveRecord[]>((resolve, reject) => {
        const request = tx.objectStore(AUTO_SAVE_STORE).index("projectId").getAll(projectId);
        request.onsuccess = () => resolve(request.result as AutoSaveRecord[]);
        request.onerror = () => reject(request.error);
      });
      return saves.reduce<AutoSaveRecord | null>((newest, save) => (!newest || save.timestamp > newest.timestamp ? save : newest), null);
    } catch { return null; }
  }

  private async getAllSaves(): Promise<AutoSaveRecord[]> {
    const tx = await this.createTransaction("readonly");
    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject(new Error("Database not initialized"));
        return;
      }

      const store = tx.objectStore(AUTO_SAVE_STORE);
      const request = store.getAll();

      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(new Error(`Failed to get saves: ${request.error?.message}`));
    });
  }

  async checkForRecovery(projectId?: string): Promise<AutoSaveMetadata[]> {
    if (!this.db) {
      await this.initialize();
    }

    try {
      const allSaves = await this.getAllSaves();

      let saves = allSaves;
      if (projectId) {
        saves = allSaves.filter((s) => s.projectId === projectId);
      }

      const metadata: AutoSaveMetadata[] = saves
        .sort((a, b) => b.timestamp - a.timestamp)
        .map((s) => ({
          id: s.id,
          projectId: s.projectId,
          projectName: s.projectName,
          timestamp: s.timestamp,
          slot: s.slot,
          isRecovery: true,
          ...(s.preview ? { preview: s.preview } : {}),
          ...(s.plan ? { plan: s.plan } : {}),
        }));

      if (metadata.length > 0) {
        this.emit("recoveryAvailable", { saves: metadata });
      }

      return metadata;
    } catch (error) {
      console.error("[AutoSave] Failed to check for recovery:", error);
      return [];
    }
  }

  async recover(saveId: string): Promise<Project | null> {
    if (!this.db) {
      await this.initialize();
    }

    try {
      const record = await this.getRecord(saveId);
      if (!record) {
        console.warn(`[AutoSave] No save found with id: ${saveId}`);
        return null;
      }

      const project = JSON.parse(record.data) as Project;

      this.emit("restored", { project, timestamp: record.timestamp });
      return project;
    } catch (error) {
      console.error("[AutoSave] Recovery failed:", error);
      this.emit("error", { error, message: "Failed to recover project" });
      return null;
    }
  }

  private async getRecord(id: string): Promise<AutoSaveRecord | null> {
    const tx = await this.createTransaction("readonly");
    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject(new Error("Database not initialized"));
        return;
      }

      const store = tx.objectStore(AUTO_SAVE_STORE);
      const request = store.get(id);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () =>
        reject(new Error(`Failed to get record: ${request.error?.message}`));
    });
  }

  /** The newest saved copy of a project, as it was written. */
  async latestRecord(projectId: string): Promise<{ data: string; name: string; preview?: ProjectPreview; plan?: PlanSummary } | null> {
    await this.initialize();
    const saves = (await this.getAllSaves()).filter((save) => save.projectId === projectId).sort((a, b) => b.timestamp - a.timestamp);
    if (!saves.length) return null;
    const preview = saves.find((save) => save.preview?.thumbnailUrl)?.preview ?? saves[0].preview;
    return { data: saves[0].data, name: saves[0].projectName, ...(preview ? { preview } : {}), ...(saves[0].plan ? { plan: saves[0].plan } : {}) };
  }

  /** Write a saved copy of a project that is not open, replacing the ones it had. */
  async replaceSaves(projectId: string, name: string, data: string, timestamp: number, preview?: ProjectPreview, plan?: PlanSummary): Promise<void> {
    await this.initialize();
    await this.clearProjectSaves(projectId);
    await this.saveRecord({ id: `${projectId}-slot-0`, projectId, projectName: name, timestamp, slot: 0, data, ...(preview ? { preview } : {}), ...(plan ? { plan } : {}) });
  }

  /**
   * Fill in what a saved project was missing (a name, a picture, what it is about), in every copy it has. Not an edit: the
   * dates, the copies and everything else in them stay as they were.
   */
  async patchSaves(projectId: string, patch: { name?: string; thumbnailUrl?: string; words?: string; plan?: PlanSummary }): Promise<void> {
    await this.initialize();
    for (const save of (await this.getAllSaves()).filter((one) => one.projectId === projectId)) {
      await this.saveRecord({
        ...save,
        ...(patch.name ? { projectName: patch.name, data: JSON.stringify({ ...(JSON.parse(save.data) as Project), name: patch.name }) } : {}),
        ...(patch.thumbnailUrl ? { preview: { duration: 0, modifiedAt: 0, ...save.preview, thumbnailUrl: patch.thumbnailUrl } } : {}),
        ...(patch.words || patch.plan ? { plan: { lines: 0, clips: 0, ...patch.plan, ...save.plan, ...(patch.words ? { words: patch.words } : {}) } } : {}),
      });
    }
  }

  async getMostRecentSave(projectId: string): Promise<AutoSaveMetadata | null> {
    const saves = await this.checkForRecovery(projectId);
    return saves.length > 0 ? saves[0] : null;
  }

  async clearProjectSaves(projectId: string): Promise<void> {
    if (!this.db) return;

    // Keys-only index scan in one transaction: reading every record would
    // copy each project's full JSON snapshot just to learn its id.
    const tx = await this.createTransaction("readwrite");
    await new Promise<void>((resolve, reject) => {
      const store = tx.objectStore(AUTO_SAVE_STORE);
      const keys = store.index("projectId").getAllKeys(projectId);
      keys.onsuccess = () => {
        for (const id of keys.result) store.delete(id);
      };
      keys.onerror = () => reject(keys.error ?? new Error("Failed to list auto-saves"));
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Auto-save clear aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("Auto-save clear failed"));
    });
  }

  async clearAllSaves(): Promise<void> {
    if (!this.db) return;

    const tx = await this.createTransaction("readwrite");
    return new Promise((resolve, reject) => {
      const store = tx.objectStore(AUTO_SAVE_STORE);
      const request = store.clear();

      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Clearing auto-saves aborted"));
      tx.onerror = () => reject(tx.error ?? new Error("Clearing auto-saves failed"));
      request.onerror = () =>
        reject(new Error(`Failed to clear: ${request.error?.message}`));
    });
  }

  updateConfig(config: Partial<AutoSaveConfig>): void {
    this.config = { ...this.config, ...config };
    this.config.maxSlots = Math.max(1, Math.floor(this.config.maxSlots) || 1);
    this.currentSlot %= this.config.maxSlots;
    if (this.getProject) this.start(this.getProject);
  }

  getConfig(): AutoSaveConfig {
    return { ...this.config };
  }

  on(event: AutoSaveEventType, callback: AutoSaveEventCallback): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
  }

  off(event: AutoSaveEventType, callback: AutoSaveEventCallback): void {
    this.listeners.get(event)?.delete(callback);
  }

  private emit(event: AutoSaveEventType, data?: unknown): void {
    this.listeners.get(event)?.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[AutoSave] Event callback error:", error);
      }
    });
  }

  async forceSave(project: Project): Promise<void> {
    this.pendingProject = project;
    this.isDirty = true;
    this.dirtyRevision += 1;
    await this.saveIfDirty(true);
  }

  /**
   * Whether the given project has edits that have not been persisted to the
   * latest auto-save slot. Returns false for a pristine session (no edits yet)
   * and once the pending edits have been flushed. Used by the desktop
   * unsaved-changes guard on quit/close.
   */
  hasUnsavedChanges(project: Project): boolean {
    if (!this.isDirty) {
      return false;
    }
    return serializeProjectForAutoSave(project) !== this.lastSavedData;
  }

  destroy(): void {
    this.stop();
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.listeners.clear();
  }
}

export const autoSaveManager = new AutoSaveManager();

export async function initializeAutoSave(): Promise<void> {
  await autoSaveManager.initialize();
}

export async function checkForRecovery(
  projectId?: string,
): Promise<AutoSaveMetadata[]> {
  return autoSaveManager.checkForRecovery(projectId);
}
