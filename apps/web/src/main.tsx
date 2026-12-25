import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
// Brand v2: the tokens (the source of truth, docs/brand/), the self-hosted fonts, then the app's derived tokens.
import "../../../docs/brand/tokens.css";
import "./brand/fonts.css";
import "./brand/app-tokens.css";
import "./index.css";
import "./cobble-ui.css";
import "./components/brand/brand.css";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CrashScreen } from "./components/problem-report/CrashScreen";
import { ProblemReportHost } from "./components/problem-report/ProblemReport";
import { noteError } from "./services/problem-log";
import { AppProviders } from "./components/AppProviders";
import { registerServiceWorker } from "./services/service-worker";
import { initCustomFonts } from "./components/editor/inspector/font-options";
import { setEncoderBackendFactory } from "@openreel/core/export/encoder-backend";
import { installRawWorker } from "./services/raw-worker-client";
import { startRawThumbnailSync } from "./services/raw-thumbnails";
import { compositionIdFromHash } from "./services/linked-comp-protocol";
import { segmentWorkerFromHash } from "./services/export-queue/segment-worker-protocol";
import { initWebI18n } from "./i18n/init";
import { followLanguageDictionary } from "@openreel/i18n/translate";
import { installOverlayPainter } from "./agent-bridge/overlay-renderer";
import { installLastExportFile } from "./services/last-export-file";

// Code overlays are drawn by one painter for the preview, playback and export.
installOverlayPainter();
// The end screen plays the file an export just saved.
installLastExportFile();

performance.mark("openreel:entry");
initWebI18n();
followLanguageDictionary();

// Camera RAW is developed off the main thread.
installRawWorker();
startRawThumbnailSync();

if (import.meta.env.VITE_OPENREEL_E2E === "1") {
  if (!import.meta.env.DEV) void import("./e2e-modules").then((module) => module.installE2EModules());
  void import("./e2e-hook").then(async (module) => {
    await module.prepareE2EHook();
    module.installE2EHook();
  });
}

const isDesktop =
  typeof window !== "undefined" && window.openreel?.platform === "desktop";

// Desktop native decode, path hydration and the ffmpeg export backend are desktop-only, so they load as a
// separate chunk instead of sitting in the web entry. The first render waits for them (in parallel with the
// DesktopApp chunk, see renderApplication), so no import, decode or export can start before they are installed.
const desktopNativeReady: Promise<void> = !isDesktop
  ? Promise.resolve()
  : Promise.all([
    import("./services/native-decode"),
    import("./services/native-path-hydration"),
    import("./services/native-ffmpeg-backend"),
  ]).then(([decode, hydration, backend]) => {
    decode.installDesktopNativeDecode();
    hydration.startNativePathHydration();
    setEncoderBackendFactory(
      () =>
        new backend.NativeFFmpegBackend(
          () =>
            (window as { __openreelExportPath?: string }).__openreelExportPath ??
            "",
        ),
    );
  })
  .catch((error: unknown) => {
    console.error("[openreel] desktop native decode / export backend failed to load", error);
  });

// Hosted audio plugins (desktop): report plugins a project uses that this computer lacks, whenever a project opens.
if (isDesktop) void import("./services/native-plugin-report").then((report) => report.startNativePluginReport());

// The editor chunk (1.6 MB) and engine init are warmed by DesktopApp's idle callback
// once the welcome screen is mounted. Queueing them here instead made the editor
// chunk's synchronous evaluation compete with (and delay) the welcome screen's first
// render by ~300 ms on a cold launch.

registerServiceWorker().then((registration) => {
  if (registration) {
  }
});

void initCustomFonts();

// "Something wrong?": errors go into this tab's own log, already cut down. Nothing is sent.
window.addEventListener("error", (event) => noteError(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => { if ((event.reason as { name?: unknown } | null)?.name !== "AbortError") noteError(event.reason); });

/** A crash of the whole screen: save what is open before the person reloads. */
function keepWork(): void {
  void Promise.all([import("./services/auto-save"), import("./stores/project-store")])
    .then(([{ autoSaveManager }, { useProjectStore }]) => {
      if (!useProjectStore.getState().hasOpenProject) return;
      const project = useProjectStore.getState().getFullProject();
      // A project that is itself broken is not saved over the last good copy: every reload would crash again.
      if (typeof project.name !== "string" || !Array.isArray(project.timeline?.tracks) || !Array.isArray(project.mediaLibrary?.items)) return;
      return autoSaveManager.forceSave(project);
    })
    .catch(() => undefined);
}

const root = document.getElementById("root")!;

async function renderCompositionWindow(compositionId: string): Promise<void> {
  const { CompositionWindow } = await import("./components/composition/CompositionWindow");
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <AppProviders>
        <CompositionWindow compositionId={compositionId} />
      </AppProviders>
    </React.StrictMode>,
  );
}

async function renderApplication(): Promise<void> {
  // A hidden worker window of a parallel export renders segments or audio and shows nothing.
  const worker = isDesktop ? segmentWorkerFromHash(window.location.hash) : null;
  if (worker) {
    await desktopNativeReady;
    void import("./services/export-queue/segment-worker").then((module) => module.runSegmentWorker(worker.sessionId, worker.role));
    return;
  }
  // A linked composition window shows only that composition's editor (see linked-comp-bridge).
  const compositionId = compositionIdFromHash(window.location.hash);
  if (compositionId) {
    await desktopNativeReady;
    await renderCompositionWindow(compositionId);
    return;
  }
  // Desktop: resolve the (tiny) DesktopApp chunk BEFORE the first render instead of
  // suspending on React.lazy. A Suspense fallback that has already committed makes
  // React hold the resolved content back until 300 ms after the fallback appeared,
  // which showed up as ~250 ms of dead time between chunk arrival and the welcome
  // screen on a cold launch.
  let application: React.ReactNode = <App />;
  if (isDesktop) {
    const loadDesktopApp = () => import("./desktop/DesktopApp");
    // A failed chunk fetch must not leave a blank window: retry once, then fall back to the
    // lazy/Suspense path so the failure surfaces through React like it did before.
    const [module] = await Promise.all([
      loadDesktopApp()
        .catch(() => new Promise<void>((resolve) => setTimeout(resolve, 400)).then(loadDesktopApp))
        .catch(() => null),
      desktopNativeReady,
    ]);
    if (module) {
      application = <module.DesktopApp />;
    } else {
      const LazyDesktopApp = React.lazy(() => loadDesktopApp().then((m) => ({ default: m.DesktopApp })));
      application = (
        <React.Suspense fallback={<div className="h-screen w-screen bg-bg text-fg" data-testid="desktop-boot-shell" />}>
          <LazyDesktopApp />
        </React.Suspense>
      );
    }
  }

  // Watches what is done, for the report. After the first screen is up, so it costs the start nothing.
  window.setTimeout(() => void import("./services/problem-recorder").then((module) => module.startProblemRecorder()).catch(() => undefined), 1_500);
  performance.mark("openreel:first-render");
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <ErrorBoundary fallback={<CrashScreen />} onError={keepWork}>
        <AppProviders>{application}</AppProviders>
      </ErrorBoundary>
      <ProblemReportHost />
    </React.StrictMode>,
  );
}

void renderApplication();
