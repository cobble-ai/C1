import { isDiskFull } from "../plain-errors";
import { megabytes, aboutTime, RateMeter } from "./progress-words";
import {
  defaultSleep,
  engineSetting,
  prepareSpeech,
  readSpeechStatus,
  type CompanionDeps,
  type EngineSetting,
  type SpeechStatus,
} from "./speech-companion";
import { MODELS_NOT_SET_UP, modelsSetUp } from "../../workers/model-base";

/**
 * Getting the speech model in the background from the first-run screen, so the first clip does not wait for it: the
 * companion's model when Cobble's companion answers, otherwise the browser's. Nothing here blocks setup.
 *
 * Local by default: the model comes from the internet (the site's model host), so it is downloaded only once the person has
 * said yes (the button on the first-run screen, or transcribing a clip). Until then this only checks what is here.
 */
export interface SpeechPrepState {
  phase: "idle" | "checking" | "ask" | "downloading" | "ready" | "failed" | "skipped";
  where: "companion" | "browser" | null;
  received: number;
  total: number;
  remaining: number | null;
  problem?: string;
}

export interface BrowserModelDeps {
  preload: () => Promise<void>;
  state: () => { loaded: number; total: number; ready: boolean };
  subscribe: (listener: () => void) => () => void;
}

export interface SpeechPrepDeps {
  companion: CompanionDeps;
  browser: () => Promise<BrowserModelDeps>;
  setting?: () => EngineSetting;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Whether to fetch the browser model at all (not under test automation unless asked). */
  allowBrowserDownload?: () => boolean;
  /** Whether the person has said yes to downloading the model. Default: the saved answer. */
  mayDownload?: () => boolean;
  /** Whether this site has a model host (VITE_COBBLE_MODEL_BASE). Default: the build's setting. */
  modelsSetUp?: () => boolean;
}

export const DOWNLOAD_OK_KEY = "cobble-speech-download-ok";

/** The person's yes to downloading the speech model, kept on this device. */
export function speechDownloadAllowed(): boolean {
  try {
    return globalThis.localStorage?.getItem(DOWNLOAD_OK_KEY) === "1";
  } catch {
    return false;
  }
}

export function allowSpeechDownload(): void {
  try {
    globalThis.localStorage?.setItem(DOWNLOAD_OK_KEY, "1");
  } catch {
    // No storage: the yes lasts for this page only, through the restart below.
  }
}

let state: SpeechPrepState = { phase: "idle", where: null, received: 0, total: 0, remaining: null };
const listeners = new Set<() => void>();
let started: Promise<void> | null = null;

const setState = (next: Partial<SpeechPrepState>) => {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
};

export const getSpeechPrep = (): SpeechPrepState => state;

export function subscribeSpeechPrep(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For tests. */
export function resetSpeechPrep(): void {
  started = null;
  state = { phase: "idle", where: null, received: 0, total: 0, remaining: null };
}

/** The line the first-run screen shows. */
export function speechPrepMessage(prep: SpeechPrepState): string {
  switch (prep.phase) {
    case "ready":
      return "Speech model: Ready";
    case "downloading":
      if (!(prep.total > 0)) return "Speech model: getting it ready…";
      return `Speech model: ${megabytes(prep.received)} of ${megabytes(prep.total)} MB${prep.remaining === null ? "" : `, ${aboutTime(prep.remaining)} left`}`;
    case "failed":
      return prep.problem ?? "The speech model could not be downloaded. Cobble will try again when you transcribe a clip.";
    case "ask":
      return `Speech model: not on this computer yet. Transcripts need it: ${prep.total > 0 ? `${megabytes(prep.total)} MB` : "about 1 GB"}, downloaded once. Your audio stays here.`;
    case "skipped":
      return "Speech model: it downloads when you transcribe your first clip.";
    default:
      return "Speech model: checking…";
  }
}

function automated(): boolean {
  try {
    if (globalThis.localStorage?.getItem("cobble-preload-speech") === "1") return false;
  } catch {
    // No storage: decide by the browser alone.
  }
  return typeof navigator !== "undefined" && navigator.webdriver === true;
}

export function defaultSpeechPrepDeps(companion: CompanionDeps): SpeechPrepDeps {
  return {
    companion,
    browser: async () => {
      const whisper = await import("./browser-whisper");
      return {
        preload: () => whisper.preloadBrowserModel(),
        state: whisper.browserModelState,
        subscribe: (listener) => whisper.subscribeBrowserModel(listener),
      };
    },
    allowBrowserDownload: () => !automated(),
  };
}

/** Start once; later calls return the same work. */
export function startSpeechModelPrep(deps: SpeechPrepDeps): Promise<void> {
  started ??= run(deps).catch(() => setState({ phase: "failed" }));
  return started;
}

/** The person said yes: remember it and get the model now. */
export function agreeAndStartSpeechModelPrep(deps: SpeechPrepDeps): Promise<void> {
  allowSpeechDownload();
  if (state.phase === "ask" || state.phase === "failed") started = null;
  return startSpeechModelPrep({ ...deps, mayDownload: () => true });
}

async function run(deps: SpeechPrepDeps): Promise<void> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => defaultSleep(ms));
  const setting = (deps.setting ?? engineSetting)();
  const mayDownload = deps.mayDownload ?? speechDownloadAllowed;
  setState({ phase: "checking" });
  if (setting !== "browser") {
    let status: SpeechStatus | null = await readSpeechStatus(deps.companion);
    if (status) {
      setState({ where: "companion" });
      if (!status.ready && !status.model.downloading && !status.problem) {
        if (!mayDownload()) {
          setState({ phase: "ask", total: status.model.total || status.model.bytes });
          return;
        }
        status = (await prepareSpeech(deps.companion)) ?? status;
      }
      const meter = new RateMeter();
      while (status && !status.ready && !status.problem) {
        meter.add(status.model.received, now());
        setState({
          phase: "downloading",
          received: status.model.received,
          total: status.model.total || status.model.bytes,
          remaining: status.model.etaSeconds ?? meter.remaining(status.model.total || status.model.bytes),
        });
        await sleep(1_000);
        status = await readSpeechStatus(deps.companion);
      }
      if (status?.ready) {
        setState({ phase: "ready", remaining: null, received: status.model.bytes || state.total, total: status.model.bytes || state.total });
        return;
      }
      if (status?.problem) {
        setState({ phase: "failed", problem: isDiskFull(status.problem)
          ? "The disk is full, so the speech model could not be saved. Free 1 GB, then transcribe a clip."
          : "The speech model did not finish downloading. Check your internet and free disk space. The next clip tries again." });
        return;
      }
      // The companion went away while downloading: the browser can get its own model.
    }
    if (setting === "companion") {
      setState({ phase: "skipped" });
      return;
    }
  }
  if (!(deps.modelsSetUp ?? modelsSetUp)()) {
    setState({ phase: "failed", where: "browser", problem: MODELS_NOT_SET_UP });
    return;
  }
  if (deps.allowBrowserDownload && !deps.allowBrowserDownload()) {
    setState({ phase: "skipped", where: "browser" });
    return;
  }
  if (!mayDownload()) {
    setState({ phase: "ask", where: "browser", total: 0 });
    return;
  }
  const browser = await deps.browser();
  setState({ where: "browser", phase: "downloading", received: 0, total: 0, remaining: null });
  const meter = new RateMeter();
  const update = () => {
    const model = browser.state();
    if (model.ready) return;
    meter.add(model.loaded, now());
    setState({ phase: "downloading", received: model.loaded, total: model.total, remaining: meter.remaining(model.total) });
  };
  const stop = browser.subscribe(update);
  try {
    await browser.preload();
    setState({ phase: "ready", remaining: null, received: state.total });
  } catch (error) {
    setState({ phase: "failed", problem: isDiskFull(error) ? "The disk is full, so the speech model could not be saved. Free 1 GB, then transcribe a clip." : "The speech model could not be downloaded. Check your internet connection; Cobble will try again when you transcribe a clip." });
  } finally {
    stop();
  }
}
