import { hostedEditor } from "../hosted";
import { isDiskFull } from "../plain-errors";
import type { MediaItem, Subtitle, SubtitleWord } from "@openreel/core";
import { backgroundTasks } from "@openreel/core/tasks/task-registry";
import { WHISPER_SAMPLE_RATE } from "../../utils/whisper-audio";
import { findSpeechSpans } from "../../utils/speech-spans";
import { DEFAULT_WHISPER_MODEL, WHISPER_MODELS, type WhisperModelKey } from "../../workers/whisper-models";
import { browserModelState, subscribeBrowserModel, transcribeInBrowser, type WorkerChunk } from "./browser-whisper";
import {
  engineSetting,
  defaultCompanionDeps,
  readSpeechStatus,
  recordEngineOf,
  transcribeOnCompanion,
  waitForCompanionModel,
  type CompanionDeps,
  type EngineSetting,
} from "./speech-companion";
import { loadSpeechAudio, toInt16Pcm, type SpeechAudio } from "./speech-audio";
import {
  modelMessage,
  OFFLINE,
  PlainError,
  plainTranscribeError,
  RateMeter,
  readingSoundMessage,
  transcribingMessage,
} from "./progress-words";

export const mediaBlobOf = async (media: MediaItem): Promise<Blob | null> =>
  media.blob ?? (media.fileHandle ? await media.fileHandle.getFile().catch(() => null) : null);

const CUE_PAUSE = 0.7;
const CUE_MAX_WORDS = 40;
const SENTENCE_END = /[.!?…]["')\]”’]*$/;

/**
 * Whisper word chunks as cues that keep every word's own time. A cue ends at a sentence end, a silence or a length
 * limit.
 */
export function wordChunksToCues(chunks: readonly WorkerChunk[], duration: number, idPrefix: string): Subtitle[] {
  const limit = duration > 0 ? duration : Infinity;
  const words: SubtitleWord[] = [];
  for (const chunk of chunks) {
    const text = chunk.text.trim();
    if (!text) continue;
    const previousEnd = words[words.length - 1]?.endTime ?? 0;
    const startTime = Math.min(limit, Math.max(0, chunk.timestamp?.[0] ?? previousEnd));
    const endTime = Math.min(limit, Math.max(startTime, chunk.timestamp?.[1] ?? startTime + 0.2));
    // "co" and "-founder" are one word: apart, a caption began with "-founder have been".
    const before = words[words.length - 1];
    if (before && /^-\p{L}/u.test(text) && /\p{L}$/u.test(before.text)) {
      // A pause between the halves is not part of the word: it starts right before the second one.
      const starts = startTime - before.endTime > 0.4 ? startTime - Math.min(0.25, before.endTime - before.startTime) : before.startTime;
      words[words.length - 1] = { ...before, text: before.text + text, startTime: starts, endTime: Math.max(before.endTime, endTime) };
      continue;
    }
    words.push({ text, startTime, endTime });
  }
  const cues: Subtitle[] = [];
  let current: SubtitleWord[] = [];
  words.forEach((word, i) => {
    current.push(word);
    const next = words[i + 1];
    if (next && !SENTENCE_END.test(word.text) && next.startTime - word.endTime < CUE_PAUSE && current.length < CUE_MAX_WORDS) return;
    const startTime = current[0].startTime;
    cues.push({
      id: `${idPrefix}-${cues.length}`,
      text: current.map((w) => w.text).join(" "),
      startTime,
      endTime: Math.max(startTime + 0.05, word.endTime),
      words: current,
    });
    current = [];
  });
  return cues;
}

/** All of it a sound in brackets ("*sigh*"), or a word the listener makes of a quiet room. */
const SOUND = /^[*([♪][^*)\]]*[*)\]♪]?$/;
const NOISE = /^(?:(?:thank|thanks|you|for|watching|okay|ok|um+|uh+|oh|yeah|bye|so|much|very|hmm+)\b[\s,.!?…]*)+$/i;
/** Seconds the shortest word takes to say. */
const WORD_SECONDS = 0.15;

/**
 * Takes out what nobody said. In a quiet clip the listener writes "Thank you." again and again (prompt 29: forty times
 * in one clip of hands on a keyboard, which then counted as somebody talking). It goes when it is too short to have
 * been said, or when the clip has two or more of them and not one real line.
 */
export function dropNoiseCues(cues: Subtitle[]): Subtitle[] {
  const words = cues.filter((cue) => !SOUND.test(cue.text.trim()));
  const noise = words.filter((cue) => NOISE.test(cue.text.trim()));
  const nothingSaid = noise.length >= 2 && !words.some((cue) => !NOISE.test(cue.text.trim()) && cue.text.trim().split(/\s+/).length >= 3);
  return words.filter((cue) => !NOISE.test(cue.text.trim()) || !(nothingSaid || cue.endTime - cue.startTime < WORD_SECONDS * cue.text.trim().split(/\s+/).length));
}

/** Whisper phrase chunks as cues in source seconds (word timings inside a phrase are estimated by the transcript model). */
export function chunksToCues(chunks: readonly WorkerChunk[], duration: number, idPrefix: string): Subtitle[] {
  const cues: Subtitle[] = [];
  for (const chunk of chunks) {
    const text = chunk.text.trim();
    if (!text) continue;
    const startTime = Math.max(0, chunk.timestamp?.[0] ?? 0);
    const rawEnd = chunk.timestamp?.[1] ?? startTime + 3;
    const endTime = Math.max(startTime + 0.05, duration > 0 ? Math.min(duration, rawEnd) : rawEnd);
    cues.push({ id: `${idPrefix}-${cues.length}`, text, startTime, endTime });
  }
  return cues;
}

export interface TranscribeOptions {
  model?: WhisperModelKey;
  language?: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number | null, message: string) => void;
  /** Stand-ins for tests. */
  companion?: CompanionDeps;
  setting?: EngineSetting;
  now?: () => number;
}

export interface TranscribeOutcome {
  cues: Subtitle[];
  /** Kept in the transcript record: "whisper.cpp", "whisper-words" (browser, word times) or "whisper" (phrases). */
  engine: string;
  /** Said to the person: which engine did the work, and where. */
  engineLabel: string;
  /** Set when the first choice of engine could not be used. */
  note?: string;
  /** Seconds the whole job took. */
  seconds: number;
}

const BROWSER_LABEL = "Whisper in this browser";

/**
 * Transcribe one media item's first audio track. The companion's whisper.cpp engine is used when it is ready (it waits
 * while the companion gets its model); otherwise, or if it fails, the browser's Whisper model does the work, once.
 */
export async function transcribeMediaItem(media: MediaItem, options: TranscribeOptions = {}): Promise<TranscribeOutcome> {
  const now = options.now ?? (() => performance.now());
  const began = now();
  const blob = await mediaBlobOf(media);
  if (!blob) throw new PlainError(OFFLINE);
  return transcribeAudioBlob(blob, { name: media.name, duration: media.metadata.duration, id: media.id }, { ...options, now, began });
}

/**
 * The same path for any recording, not only a clip in the project: the Script screen's dictation (prompt 17) records
 * the person and sends the recording here, so it uses the engine their clips use.
 */
export async function transcribeAudioBlob(
  blob: Blob,
  source: { name: string; duration?: number; id: string },
  options: TranscribeOptions & { began?: number } = {},
): Promise<TranscribeOutcome> {
  const now = options.now ?? (() => performance.now());
  const began = options.began ?? now();
  const signal = options.signal;
  const report = (fraction: number | null, message: string) => options.onProgress?.(fraction, message);
  const name = source.name;
  const media = { id: source.id, metadata: { duration: source.duration ?? 0 } };

  report(0, readingSoundMessage(name, null));
  let audio: SpeechAudio;
  try {
    audio = await loadSpeechAudio(blob, { signal, onProgress: (f) => report(f * 0.1, readingSoundMessage(name, f)) });
  } catch (error) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    throw new PlainError(plainTranscribeError(error));
  }
  const duration = media.metadata.duration > 0 ? media.metadata.duration : audio.duration;
  const idPrefix = `st-${media.id.slice(0, 8)}`;
  const spans = findSpeechSpans(audio.samples, WHISPER_SAMPLE_RATE);
  const finish = (heard: Subtitle[], engine: string, engineLabel: string, note?: string): TranscribeOutcome => ({
    cues: dropNoiseCues(heard),
    engine,
    engineLabel,
    ...(note ? { note } : {}),
    seconds: (now() - began) / 1000,
  });
  if (!spans.length) return finish([], "none", "");

  const setting = options.setting ?? engineSetting();
  const deps = options.companion ?? defaultCompanionDeps();
  let note: string | undefined;

  if (setting !== "browser") {
    let status = await readSpeechStatus(deps, signal);
    if (status && !status.ready && !status.problem) {
      const meter = new RateMeter();
      status = await waitForCompanionModel(
        deps,
        status,
        (waiting) => {
          meter.add(waiting.model.received, now());
          const remaining = waiting.model.etaSeconds ?? meter.remaining(waiting.model.total);
          report(0.1, modelMessage(waiting.model.received, waiting.model.total, remaining));
        },
        signal,
      );
    }
    if (status?.ready) {
      try {
        const pcm = await toInt16Pcm(audio.samples, signal);
        const meter = new RateMeter();
        meter.add(0, now());
        report(0.15, transcribingMessage(name, 0, null));
        const result = await transcribeOnCompanion(deps, pcm, {
          language: options.language,
          signal,
          onProgress: (fraction) => {
            meter.add(fraction, now());
            report(0.15 + fraction * 0.85, transcribingMessage(name, fraction, meter.remaining(1)));
          },
        });
        const chunks = result.words.map((word) => ({ text: word.text, timestamp: [word.start, word.end] as [number, number] }));
        return finish(wordChunksToCues(chunks, duration, idPrefix), recordEngineOf(result.engine), `${result.engine} on this computer`);
      } catch (error) {
        if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) throw error;
        // A full disk stops the browser's model too: say that, instead of trying what can't work.
        if (isDiskFull(error)) throw new PlainError("The disk is full, so this clip could not be transcribed. Free some space, then try again.");
        if (setting === "companion") throw new PlainError("Cobble's speech engine on this computer stopped. Try again.");
        note = "Cobble's speech engine on this computer stopped, so this clip was transcribed in the browser instead.";
      }
    } else if (setting === "companion") {
      throw new PlainError(
        status === null
          ? hostedEditor() ? "Cobble's speech engine is not running. Start the bridge, then try again." : "Cobble's speech engine is not running. Start Cobble with pnpm cobble, then try again."
          : "Cobble's speech engine on this computer is not ready. Try again in a minute.",
      );
    }
  }

  const model = options.model ?? DEFAULT_WHISPER_MODEL;
  const meter = new RateMeter();
  let loadingShown = false;
  const showLoading = () => {
    const state = browserModelState();
    if (state.ready) return;
    loadingShown = true;
    report(0.15, modelMessage(state.loaded, state.total, null, `Loading ${WHISPER_MODELS[model].shortLabel}`));
  };
  const stop = subscribeBrowserModel(() => {
    if (!browserModelState().ready) showLoading();
  });
  try {
    report(0.15, transcribingMessage(name, 0, null));
    const result = await transcribeInBrowser(audio.samples, {
      spans,
      language: options.language,
      model,
      signal,
      onModelLoading: showLoading,
      onProgress: (fraction) => {
        if (loadingShown) {
          loadingShown = false;
          meter.reset();
        }
        meter.add(fraction, now());
        report(0.15 + fraction * 0.85, transcribingMessage(name, fraction, meter.remaining(1)));
      },
    });
    const toCues = result.words ? wordChunksToCues : chunksToCues;
    return finish(toCues(result.chunks, duration, idPrefix), result.words ? "whisper-words" : "whisper", BROWSER_LABEL, note);
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) throw error;
    // Not one byte of the model arrived: it was the download, whatever the model's own error says.
    const { ready, total } = browserModelState();
    const reason = plainTranscribeError(!ready && total === 0 && !isDiskFull(error) ? new Error("The speech model download failed") : error);
    if (!note) throw new PlainError(reason);
    throw new PlainError(`Cobble's speech engine on this computer stopped, and the browser could not take over: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`);
  } finally {
    stop();
  }
}

/** Transcribe as a tracked background task, so it shows in the Background Tasks panel and can be cancelled. */
export const transcribeMediaTracked = (media: MediaItem, options: Omit<TranscribeOptions, "signal"> = {}): Promise<TranscribeOutcome> =>
  backgroundTasks.track({ kind: "transcription", source: "transcription", title: `Transcribing ${media.name}` }, (ctx) =>
    transcribeMediaItem(media, {
      ...options,
      signal: ctx.signal,
      onProgress: (fraction, message) => {
        ctx.progress(fraction, message);
        options.onProgress?.(fraction, message);
      },
    }),
  );
