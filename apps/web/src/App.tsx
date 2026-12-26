import {
  useEffect,
  useCallback,
  useRef,
  useState,
  lazy,
  Suspense,
} from "react";
import { ToastContainer } from "./components/Toast";
import { MobileBlocker } from "./components/MobileBlocker";
import { useUIStore } from "./stores/ui-store";
import { useProjectStore } from "./stores/project-store";
import { useOnboardingStore } from "./stores/onboarding-store";
import { isDesktopRuntime } from "./components/onboarding/shell/desktop-runtime";
import { useRouter, VIDEO_PLAN_ROUTES } from "./hooks/use-router";
import { useCollabInvite } from "./hooks/useCollabInvite";
import { useProjectRecovery } from "./hooks/useProjectRecovery";
import { SHOW_SETUP, setupWanted } from "./services/first-run";
import { startSampleTour } from "./services/sample-tour";
import { leaveClipsForNewVideo } from "./services/new-video-handoff";
import { noteStart } from "./services/journey";
import { firstRunDue, SHOW_FIRST_RUN } from "./components/first-run/first-run-gate";
import { startPlanVideo } from "./video-plan/journey-actions";
import { watchDrags } from "./services/cobble-state";
import { SOCIAL_MEDIA_PRESETS, type SocialMediaCategory } from "@openreel/core";

import { getLoadedEditor, loadEditorModule } from "./editor-loader";
import { keyboardShortcuts } from "./services/keyboard-shortcuts";
import { createEditorProject } from "./services/project-creation";
import { toast } from "./stores/notification-store";
import { useSceneDetectionDialogStore } from "./stores/scene-detection-dialog-store";
import { translateNow } from "@openreel/i18n/translate";

// Polls accepted KieAI generations; loads after first paint so the poller and the KieAI client are not in the startup chunk.
const KieAIPollerHost = lazy(() => import("./hooks/KieAIPollerHost"));

const LazyEditorInterface = lazy(() =>
  loadEditorModule().then((m) => ({ default: m.EditorInterface })),
);
/** Renders synchronously when the chunk is already loaded (see editor-loader). */
const EditorInterface: React.FC = () => {
  const Loaded = getLoadedEditor();
  return Loaded ? <Loaded /> : <LazyEditorInterface />;
};
const HomePage = lazy(() =>
  import("./components/home/HomePage").then((m) => ({ default: m.HomePage })),
);
// Only mounted when Cobble was started by `pnpm cobble` (or asked for in Help), so it stays off the startup entry.
const SetupScreen = lazy(() =>
  import("./components/setup/SetupScreen").then((m) => ({ default: m.SetupScreen })),
);
const ScriptViewDialog = lazy(() =>
  import("./components/editor/ScriptViewDialog").then((m) => ({
    default: m.ScriptViewDialog,
  })),
);
const SceneDetectionDialog = lazy(() =>
  import("./components/editor/SceneDetectionDialog").then((m) => ({
    default: m.SceneDetectionDialog,
  })),
);
const SearchModal = lazy(() =>
  import("./components/editor/SearchModal").then((m) => ({
    default: m.SearchModal,
  })),
);
type VideoPlanScreen = "script" | "film" | "new-video" | "plan" | "cut" | "done";
const VideoPlanRoute = lazy(() =>
  import("./components/video-plan/VideoPlanRoute").then((m) => ({ default: m.VideoPlanRoute })),
);
const FirstRun = lazy(() =>
  import("./components/first-run/FirstRun").then((m) => ({ default: m.FirstRun })),
);
const SharePage = lazy(() =>
  import("./pages/SharePage").then((m) => ({ default: m.SharePage })),
);
const LoadingSpinner: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-screen w-screen bg-background flex flex-col items-center justify-center">
    <div className="w-10 h-10 border-2 border-primary border-t-transparent rounded-full animate-spin mb-3" />
    <span className="font-normal text-sm text-text-secondary">{message}</span>
  </div>
);

const PRESET_DIMENSIONS: Record<string, SocialMediaCategory> = {
  "1080x1920": "tiktok",
  "1920x1080": "youtube-video",
  "1080x1080": "instagram-post",
  "720x1280": "instagram-stories",
  "1280x720": "youtube-video",
};

function App() {
  const activeModal = useUIStore((state) => state.activeModal);
  const closeModal = useUIStore((state) => state.closeModal);
  const openSearchModal = useUIStore((state) => state.openModal);
  const sceneDetectionClipId = useSceneDetectionDialogStore((state) => state.clipId);
  const [hasOpenedScriptView, setHasOpenedScriptView] = useState(false);
  const [isRecovering, setIsRecovering] = useState(false);
  const createNewProject = useProjectStore((state) => state.createNewProject);
  const hasOpenProject = useProjectStore((state) => state.hasOpenProject);
  const openProjectId = useProjectStore((state) => state.project.id);
  const { isChecking, showDialog, availableSaves, recover, dismiss, refresh } =
    useProjectRecovery();
  const [setupAsked, setSetupAsked] = useState(false);
  const [firstRun, setFirstRun] = useState(firstRunDue);

  const { route, params, navigate, parsedDimensions, fps } = useRouter();
  const hasHandledNewRoute = useRef(false);
  const handledNewKey = useRef<string | null>(null);
  const newRequestId = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useCollabInvite();
  useEffect(() => watchDrags(), []);
  const showHome = route === "home";
  const isVideoPlanRoute = VIDEO_PLAN_ROUTES.includes(route);
  const isSharePage = route === "share" && params.shareId;

  useEffect(() => {
    if (activeModal === "scriptView") setHasOpenedScriptView(true);
  }, [activeModal]);

  useEffect(() => {
    if (route !== "new") {
      hasHandledNewRoute.current = false;
      handledNewKey.current = null;
      newRequestId.current++;
      return;
    }
    const key = JSON.stringify(params);
    if (
      (hasHandledNewRoute.current && handledNewKey.current === key) ||
      isChecking ||
      showDialog ||
      isRecovering
    )
      return;

    if (route === "new") {
      hasHandledNewRoute.current = true;
      handledNewKey.current = key;
      const request = ++newRequestId.current;
      const requestedHash = window.location.hash;

      let projectName = "New Project";
      let width = 1920;
      let height = 1080;
      let frameRate = fps;

      if (params.preset) {
        const presetKey = params.preset as SocialMediaCategory;
        const preset = SOCIAL_MEDIA_PRESETS[presetKey];
        if (preset) {
          width = preset.width;
          height = preset.height;
          frameRate = params.fps ? fps : preset.frameRate || fps;
          projectName = `New ${presetKey.charAt(0).toUpperCase() + presetKey.slice(1).replace(/-/g, " ")} Project`;
        }
      } else if (parsedDimensions) {
        width = parsedDimensions.width;
        height = parsedDimensions.height;

        const dimensionKey = `${width}x${height}`;
        const matchingPreset = PRESET_DIMENSIONS[dimensionKey];
        if (matchingPreset) {
          const preset = SOCIAL_MEDIA_PRESETS[matchingPreset];
          frameRate = params.fps ? fps : preset.frameRate || fps;
        }

        const aspectRatio = width / height;
        if (aspectRatio < 1) {
          projectName = "New Vertical Video";
        } else if (aspectRatio > 1) {
          projectName = "New Horizontal Video";
        } else {
          projectName = "New Square Video";
        }
      }

      void (async () => {
        try {
          const created = await createEditorProject({
            name: projectName,
            settings: { width, height, frameRate },
            isCurrent: () =>
              mounted.current &&
              request === newRequestId.current &&
              window.location.hash === requestedHash,
          });
          if (
            !mounted.current ||
            request !== newRequestId.current ||
            window.location.hash !== requestedHash
          )
            return;
          noteStart(created.id, "blank");
          // The New project flow finished: retire onboarding now, not before it could be cancelled.
          if (isDesktopRuntime()) useOnboardingStore.getState().skip("user");
          navigate("editor");
        } catch (error) {
          if (
            !mounted.current ||
            request !== newRequestId.current ||
            window.location.hash !== requestedHash
          )
            return;
          toast.error(
            translateNow("Could not create project"),
            error instanceof Error
              ? error.message
              : translateNow("Your current project is still open. Please try again."),
          );
          navigate(
            useProjectStore.getState().hasOpenProject ? "editor" : "home",
          );
        }
      })();
    }
  }, [
    route,
    params,
    parsedDimensions,
    fps,
    createNewProject,
    navigate,
    isChecking,
    isRecovering,
  ]);

  // Saved projects found at launch: the editor URL with nothing open goes home, where they are listed. Then the check is over.
  useEffect(() => {
    if (isChecking || !showDialog) return;
    if (route === "editor" && !hasOpenProject) navigate("home");
    dismiss();
  }, [isChecking, showDialog, route, hasOpenProject, navigate, dismiss]);

  // Home lists what is saved now.
  useEffect(() => {
    if (route === "home" && !isChecking) void refresh();
  }, [route, isChecking, refresh]);

  useEffect(() => {
    const again = () => { setFirstRun(true); navigate("home"); };
    window.addEventListener(SHOW_FIRST_RUN, again);
    return () => window.removeEventListener(SHOW_FIRST_RUN, again);
  }, [navigate]);

  useEffect(() => {
    const ask = () => setSetupAsked(true);
    window.addEventListener(SHOW_SETUP, ask);
    return () => window.removeEventListener(SHOW_SETUP, ask);
  }, []);

  useEffect(() => {
    // Recovery owns the choice until it settles. A bare editor URL still needs
    // a real project for autosave and preview-proxy lifecycle subscriptions.
    if (
      showHome ||
      isSharePage ||
      route === "new" ||
      isVideoPlanRoute ||
      isChecking ||
      showDialog ||
      isRecovering ||
      hasOpenProject ||
      // On the way home, where the person chooses; the route catches up a moment later.
      window.location.hash.startsWith("#/home")
    )
      return;
    createNewProject("New Project");
  }, [
    showHome,
    isSharePage,
    isVideoPlanRoute,
    route,
    isChecking,
    showDialog,
    isRecovering,
    hasOpenProject,
    createNewProject,
  ]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const controlOwnsEscape =
        e.target instanceof Element &&
        e.target.closest(
          "input, textarea, select, [contenteditable], [role=dialog], [role=menu], [role=listbox]",
        );
      if (e.key === "Escape" && route !== "editor" && route !== "home" && !isVideoPlanRoute && !isSharePage && !controlOwnsEscape) {
        navigate("editor");
      }
      if (keyboardShortcuts.isSearchPaletteEvent(e)) {
        e.preventDefault();
        openSearchModal("search");
      }
    },
    [route, isSharePage, isVideoPlanRoute, navigate, openSearchModal],
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  return (
    <div className="h-screen h-[100dvh] w-screen bg-background text-text-primary overflow-clip">
      {/* overflow: clip, not hidden: a hidden box can still be scrolled by code (scrollIntoView), which slid the whole app up. */}
      {!isSharePage && <MobileBlocker />}
      <Suspense fallback={null}>
        <KieAIPollerHost />
      </Suspense>
      {isSharePage ? (
        <Suspense
          fallback={<LoadingSpinner message="Loading shared video..." />}
        >
          <SharePage shareId={params.shareId!} />
        </Suspense>
      ) : isVideoPlanRoute && !isChecking ? (
        <Suspense fallback={<LoadingSpinner message="Opening project..." />}>
          <VideoPlanRoute route={route as VideoPlanScreen} projectId={params.projectId} />
        </Suspense>
      ) : showHome ? (
        isChecking ? (
          <LoadingSpinner message="Checking for saved projects..." />
        ) : (
          <Suspense fallback={<LoadingSpinner message="Loading projects..." />}>
            <HomePage
              saves={availableSaves}
              openId={hasOpenProject ? openProjectId : undefined}
              onOpen={async (saveId) => {
                setIsRecovering(true);
                let success = false;
                try {
                  success = await recover(saveId);
                  if (success) navigate("editor");
                  return success;
                } finally {
                  setIsRecovering(false);
                }
              }}
              onNew={() => navigate("new")}
              onNewVideo={() => navigate("new-video")}
              onAddClips={(project) => navigate("new-video", { projectId: project.id })}
              onPlanVideo={async (words = "", files = []) => { if (words || files.length) await (await import("./services/buddy/idea-actions")).planFromWords(words, files); else await startPlanVideo(); }}
              onNext={async (project, action) => {
                if (action === "plan-next") await startPlanVideo();
                else if (action === "script" || action === "film") navigate(action, { projectId: project.id });
                else if (action === "make-cut") {
                  // Left halfway through adding clips: back to that screen, with the script still there.
                  const { unfinishedVideo } = await import("./services/new-video-handoff");
                  navigate(unfinishedVideo(project.id) ? "new-video" : "plan", { projectId: project.id });
                }
              }}
              onClose={hasOpenProject ? () => navigate("editor") : undefined}
              onFootage={async (files) => {
                // New video takes them and starts the project; they arrive already added.
                leaveClipsForNewVideo(files);
                navigate("new-video");
              }}
              onSample={async () => {
                // The guided first video: New video with the sample's clips and plan, then the real flow.
                await startSampleTour();
              }}
            />
          </Suspense>
        )
      ) : !hasOpenProject ? (
        <LoadingSpinner
          message={
            isChecking
              ? "Checking for saved projects..."
              : showDialog
                ? "Choose a project..."
                : "Opening project..."
          }
        />
      ) : (
        <Suspense fallback={<LoadingSpinner message="Loading editor..." />}>
          <EditorInterface />
        </Suspense>
      )}
      <ToastContainer />
      <Suspense fallback={null}>
        {(hasOpenedScriptView || activeModal === "scriptView") && (
          <ScriptViewDialog
            isOpen={activeModal === "scriptView"}
            onClose={closeModal}
          />
        )}
        {hasOpenProject && sceneDetectionClipId !== null && (
          <SceneDetectionDialog />
        )}
        {activeModal === "search" && (
          <SearchModal isOpen onClose={closeModal} />
        )}
      </Suspense>
      {!isSharePage && firstRun && (
        <Suspense fallback={null}>
          <FirstRun onFinish={() => { setFirstRun(false); navigate("home"); }} />
        </Suspense>
      )}
      {!isSharePage && !firstRun && (setupWanted() || setupAsked) && (
        <Suspense fallback={null}>
          <SetupScreen requested={setupAsked && !setupWanted()} />
        </Suspense>
      )}
    </div>
  );
}

export default App;
