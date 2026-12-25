/**
 * The video plan's screens, outside the editor: Script (#/project/<id>/script), New video
 * (#/new-video), Plan (#/project/<id>/plan) and Making the cut (#/project/<id>/cut).
 * A project screen first makes sure that project is the open one.
 */
import React, { lazy, Suspense, useEffect, useState } from "react";
import { Cobble } from "../brand/Cobble";
import { useProjectStore } from "../../stores/project-store";
import { useT } from "@openreel/i18n/react";
import { listProjects } from "../../services/projects";

const ScriptScreen = lazy(() => import("./ScriptScreen").then((m) => ({ default: m.ScriptScreen })));
const NewVideoScreen = lazy(() => import("./NewVideoScreen").then((m) => ({ default: m.NewVideoScreen })));
const PlanScreen = lazy(() => import("./PlanScreen").then((m) => ({ default: m.PlanScreen })));
const CutScreen = lazy(() => import("./CutScreen").then((m) => ({ default: m.CutScreen })));
const FilmScreen = lazy(() => import("./FilmScreen").then((m) => ({ default: m.FilmScreen })));
const DoneScreen = lazy(() => import("./DoneScreen").then((m) => ({ default: m.DoneScreen })));

export type VideoPlanScreen = "script" | "film" | "new-video" | "plan" | "cut" | "done";

/** Opens the saved project with this id if another one (or none) is open. */
export async function ensureProjectOpen(projectId: string): Promise<boolean> {
  const store = useProjectStore.getState();
  if (store.hasOpenProject && store.project.id === projectId) return true;
  const saved = (await listProjects()).find((p) => p.id === projectId);
  if (!saved) return false;
  return useProjectStore.getState().recoverFromAutoSave(saved.saveId);
}

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex h-full w-full items-center justify-center text-sm text-text-secondary" role="status">{children}</div>
);

export const VideoPlanRoute: React.FC<{ route: VideoPlanScreen; projectId?: string }> = ({ route, projectId }) => {
  const t = useT();
  const openId = useProjectStore((s) => (s.hasOpenProject ? s.project.id : null));
  const [missing, setMissing] = useState(false);
  const needsProject = route !== "new-video" || Boolean(projectId);

  // Auto-save starts with the open project here too, not only when the editor mounts: a video planned on Script, New
  // video and Plan was otherwise never saved, so a reload (or closing the tab) before the editor lost the script, the
  // clips and the plan (prompt 22's stranger test; prompt 21 saw it once and thought it was the dev server).
  useEffect(() => {
    if (openId && (!projectId || openId === projectId)) void useProjectStore.getState().initializeAutoSave().catch(console.error);
  }, [openId, projectId]);

  useEffect(() => {
    if (!needsProject || !projectId || openId === projectId) return;
    let live = true;
    setMissing(false);
    void ensureProjectOpen(projectId).then((ok) => {
      if (live && !ok) setMissing(true);
    });
    return () => {
      live = false;
    };
  }, [needsProject, projectId, openId]);

  if (needsProject && projectId && openId !== projectId) {
    return (
      <Centered>
        {missing ? (
          <span className="flex flex-col items-center gap-4 text-center">
            <Cobble size={84} place="missing" here={{ awake: true, stuck: true, working: false }} />
            <span>{t("That video is not saved in this browser.")}</span>
            <a className="cb-btn cb-main" data-primary="" href="#/home">{t("Go to Home")}</a>
          </span>
        ) : (
          t("Opening video…")
        )}
      </Centered>
    );
  }

  return (
    <Suspense fallback={<Centered>{t("Loading…")}</Centered>}>
      {route === "script" && <ScriptScreen />}
      {route === "new-video" && <NewVideoScreen projectId={projectId} />}
      {route === "plan" && <PlanScreen />}
      {route === "cut" && <CutScreen />}
      {route === "film" && <FilmScreen />}
      {route === "done" && <DoneScreen />}
    </Suspense>
  );
};
