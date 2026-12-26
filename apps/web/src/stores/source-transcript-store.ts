import { createStore, useStore, type StoreApi } from "zustand";
import {
  createSourceTranscriptRecord,
  resolveCachedTranscript,
  sourceTranscriptOf,
  type MediaItem,
  type SourceTranscriptRecord,
  type Subtitle,
  type Transcript,
} from "@openreel/core";
import { hashMediaBlob } from "../services/source-transcripts/media-hash";
import { plainTranscribeError } from "../services/source-transcripts/progress-words";
import { getSourceTranscriptStorage, type SourceTranscriptStorage } from "../services/source-transcripts/storage";

/**
 * Per-asset transcripts of the project's media (loaded on demand; this module is only imported by the lazy Source
 * monitor Transcript tab). A transcript is cached in IndexedDB by media hash; this store holds what is loaded for the
 * media items of the open project. Transcripts are an analysis cache, not timeline edits, so nothing here touches
 * undo history.
 */
export type SourceTranscriptStatus =
  | "idle"
  | "checking"
  | "offline"
  | "none"
  | "queued"
  | "transcribing"
  | "ready"
  | "error";

export interface SourceTranscriptEntry {
  status: SourceTranscriptStatus;
  mediaHash?: string;
  record?: SourceTranscriptRecord;
  /** Built once per record; word list for display, search and selection. */
  transcript?: Transcript;
  progress?: number | null;
  message?: string;
  error?: string;
  /** Set when the media was relinked to different content and the earlier transcript was dropped. */
  relinked?: boolean;
  /** After a transcription in this session: which engine did it and how long it took, in plain words. */
  done?: string;
}

/** What a transcription gives back: its cues, and (from the real pipeline) which engine made them. */
export interface TranscribeDepOutcome {
  cues: Subtitle[];
  engine?: string;
  engineLabel?: string;
  note?: string;
  seconds?: number;
}

export interface SourceTranscriptDeps {
  storage: SourceTranscriptStorage;
  hash: (blob: Blob) => Promise<string>;
  blobOf: (media: MediaItem) => Promise<Blob | null>;
  transcribe: (
    media: MediaItem,
    onProgress: (fraction: number | null, message: string) => void,
  ) => Promise<Subtitle[] | TranscribeDepOutcome>;
  /** Failures as words for the person. Defaults to the error's own message. */
  describeError?: (error: unknown) => string;
}

export interface SourceTranscriptState {
  entries: Record<string, SourceTranscriptEntry>;
  /** Hash a media id had when last seen, to notice a relink. */
  seenHash: Record<string, string>;
  /** Look the media's transcript up in the cache (hashes the file, never transcribes). */
  refresh: (media: MediaItem, next?: { willTranscribe?: boolean }) => Promise<SourceTranscriptEntry>;
  refreshAll: (items: readonly MediaItem[]) => Promise<void>;
  /**
   * Transcribe in the background. Clips go one at a time, in the order asked; the rest wait. A clip that failed can be
   * asked again by itself; the others are not touched.
   */
  transcribe: (media: MediaItem) => Promise<SourceTranscriptEntry>;
  /** Use cues from a transcript file instead of transcribing. */
  adopt: (media: MediaItem, cues: readonly Subtitle[], engine: string) => Promise<SourceTranscriptEntry>;
  remove: (media: MediaItem) => Promise<void>;
}

const withTranscript = (record: SourceTranscriptRecord): Pick<SourceTranscriptEntry, "record" | "transcript"> => ({
  record,
  transcript: sourceTranscriptOf(record),
});

export function createSourceTranscriptStore(deps: SourceTranscriptDeps): StoreApi<SourceTranscriptState> {
  const running = new Map<string, Promise<SourceTranscriptEntry>>();
  /** The queue: each job starts when the one before it has finished, whatever its outcome. */
  let tail: Promise<unknown> = Promise.resolve();
  const describe = deps.describeError ?? ((error: unknown) => (error instanceof Error ? error.message : "Transcription failed."));

  return createStore<SourceTranscriptState>((set, get) => {
    const put = (mediaId: string, entry: SourceTranscriptEntry) => {
      set((state) => ({ entries: { ...state.entries, [mediaId]: entry } }));
      return entry;
    };
    const patch = (mediaId: string, change: Partial<SourceTranscriptEntry>) =>
      put(mediaId, { ...(get().entries[mediaId] ?? { status: "idle" }), ...change });

    const refresh = async (media: MediaItem, next?: { willTranscribe?: boolean }): Promise<SourceTranscriptEntry> => {
      const blob = await deps.blobOf(media);
      if (!blob) return put(media.id, { status: "offline" });
      const hash = await deps.hash(blob);
      const previousHash = get().seenHash[media.id];
      const relinked = previousHash !== undefined && previousHash !== hash;
      set((state) => ({ seenHash: { ...state.seenHash, [media.id]: hash } }));
      if (!relinked) {
        const current = get().entries[media.id];
        if (current?.mediaHash === hash && (current.status === "ready" || current.status === "transcribing" || current.status === "queued")) return current;
      }
      const { raw } = await deps.storage.get(hash);
      const resolved = resolveCachedTranscript(raw, hash, media.metadata.duration);
      if (resolved.record) return put(media.id, { status: "ready", mediaHash: hash, ...withTranscript(resolved.record) });
      const none: SourceTranscriptEntry = { status: "none", mediaHash: hash, ...(relinked ? { relinked: true } : {}) };
      // About to be heard: it never looks finished in between. The last clip did, for a moment, and New video went on
      // to the plan without it (prompt 29).
      if (next?.willTranscribe) put(media.id, { ...none, status: "queued", progress: null, message: "Waiting" });
      else put(media.id, none);
      return none;
    };

    const finish = async (media: MediaItem, cues: readonly Subtitle[], engine: string, hash: string, done?: string) => {
      if (!cues.length) {
        return put(media.id, { status: "error", mediaHash: hash, error: "No speech was found in this clip." });
      }
      const record = createSourceTranscriptRecord({
        mediaHash: hash,
        duration: media.metadata.duration,
        cues,
        engine,
      });
      await deps.storage.save(record);
      return put(media.id, { status: "ready", mediaHash: hash, ...withTranscript(record), ...(done ? { done } : {}) });
    };

    return {
      entries: {},
      seenHash: {},
      refresh,
      refreshAll: async (items) => {
        for (const media of items) {
          if (media.type === "image") continue;
          try {
            await refresh(media);
          } catch {
            put(media.id, { status: "error", error: "This media could not be read." });
          }
        }
      },
      transcribe: (media) => {
        const active = running.get(media.id);
        if (active) return active;
        const before = get().entries[media.id];
        const waiting = running.size > 0;
        if (waiting) {
          patch(media.id, { status: "queued", progress: null, message: "Waiting", error: undefined, done: undefined });
        }
        const run = async (): Promise<SourceTranscriptEntry> => {
          try {
            const blob = await deps.blobOf(media);
            if (!blob) return put(media.id, { status: "offline" });
            const hash = await deps.hash(blob);
            set((state) => ({ seenHash: { ...state.seenHash, [media.id]: hash } }));
            patch(media.id, { status: "transcribing", mediaHash: hash, progress: 0, message: "Starting…", error: undefined, done: undefined });
            const outcome = await deps.transcribe(media, (progress, message) =>
              patch(media.id, { status: "transcribing", progress, message }),
            );
            const result: TranscribeDepOutcome = Array.isArray(outcome) ? { cues: outcome } : outcome;
            const engine = result.engine ?? (result.cues.every((cue) => cue.words?.length) ? "whisper-words" : "whisper");
            const done = result.engineLabel
              ? [
                  `Transcribed with ${result.engineLabel}${typeof result.seconds === "number" ? ` in ${formatSeconds(result.seconds)}` : ""}.`,
                  result.note,
                ].filter(Boolean).join(" ")
              : undefined;
            return await finish(media, result.cues, engine, hash, done);
          } catch (error) {
            const cancelled = error instanceof DOMException && error.name === "AbortError";
            const hash = get().entries[media.id]?.mediaHash ?? before?.mediaHash;
            return put(media.id, {
              status: cancelled ? "none" : "error",
              ...(cancelled ? {} : { error: describe(error) }),
              ...(hash ? { mediaHash: hash } : {}),
            });
          } finally {
            running.delete(media.id);
          }
        };
        const job = tail.then(run, run);
        tail = job.catch(() => undefined);
        running.set(media.id, job);
        return job;
      },
      adopt: async (media, cues, engine) => {
        const blob = await deps.blobOf(media);
        if (!blob) return put(media.id, { status: "offline" });
        const hash = await deps.hash(blob);
        set((state) => ({ seenHash: { ...state.seenHash, [media.id]: hash } }));
        return finish(media, cues, engine, hash);
      },
      remove: async (media) => {
        const hash = get().entries[media.id]?.mediaHash;
        if (hash) await deps.storage.remove(hash);
        put(media.id, { status: "none", ...(hash ? { mediaHash: hash } : {}) });
      },
    };
  });
}

function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}

let singleton: StoreApi<SourceTranscriptState> | null = null;

/** The app's store: real hashing, IndexedDB cache and the on-device Whisper pipeline (loaded on first transcription). */
export function getSourceTranscriptStore(): StoreApi<SourceTranscriptState> {
  singleton ??= createSourceTranscriptStore({
    storage: getSourceTranscriptStorage(),
    hash: hashMediaBlob,
    blobOf: async (media) => {
      const { mediaBlobOf } = await import("../services/source-transcripts/transcribe");
      return mediaBlobOf(media);
    },
    transcribe: async (media, onProgress) => {
      const { transcribeMediaTracked } = await import("../services/source-transcripts/transcribe");
      return transcribeMediaTracked(media, { onProgress });
    },
    describeError: (error) => plainTranscribeError(error),
  });
  return singleton;
}

export function useSourceTranscripts<T>(selector: (state: SourceTranscriptState) => T): T {
  return useStore(getSourceTranscriptStore(), selector);
}
