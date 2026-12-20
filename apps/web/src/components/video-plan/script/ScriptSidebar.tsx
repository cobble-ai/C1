/**
 * The Script screen's sidebar (prompt 17), like a chat app's history: Cobble, New video, the person's videos newest
 * first with their stage, the current one highlighted, Home, and the profile menu (Your style holds the script rules).
 */
import { useEffect, useState } from "react";
import { Home, PanelLeftClose, Plus } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { listProjects, type SavedProject } from "../../../services/projects";
import { useProjectStore } from "../../../stores/project-store";
import { startPlanVideo } from "../../../video-plan/journey-actions";
import { type Stage } from "../../../video-plan/project-stage";
import { stageOfSaved } from "../../home/HomePage";
import { ProfileMenu } from "../../home/ProfileMenu";
import { ensureProjectOpen } from "../VideoPlanRoute";
import { YourStyle } from "./YourStyle";

/** The stage as a word in the list: where the video is on its path. */
export const SIDEBAR_STAGE: Record<Stage, string> = {
  planning: "Script",
  "needs-clips": "Clips",
  "ready-to-cut": "Cut",
  editing: "Editing",
  exported: "Done",
};

function openVideo(project: SavedProject, stage: Stage): void {
  const id = encodeURIComponent(project.id);
  if (stage === "planning") window.location.hash = `#/project/${id}/script`;
  else if (stage === "needs-clips") window.location.hash = `#/project/${id}/film`;
  else if (stage === "ready-to-cut") window.location.hash = `#/project/${id}/plan`;
  else void ensureProjectOpen(project.id).then((ok) => { if (ok) window.location.hash = "#/editor"; });
}

export function ScriptSidebar({ onClose }: { onClose: () => void }) {
  const t = useT();
  const currentId = useProjectStore((s) => s.project.id);
  const currentName = useProjectStore((s) => s.project.name);
  const [videos, setVideos] = useState<SavedProject[]>([]);
  const [style, setStyle] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void listProjects().then((all) => { if (live) setVideos(all); }).catch(() => undefined);
    return () => { live = false; };
  }, [currentId, currentName]);
  // listProjects is newest first.
  const sorted = [...videos];
  if (!sorted.some((v) => v.id === currentId)) sorted.unshift({ id: currentId, name: currentName, saveId: "", editedAt: Date.now() });

  return (
    <nav className="cb-s2-side" aria-label={t("Videos")} data-testid="script-sidebar">
      <div className="cb-s2-side-head">
        <span className="cb-s2-brand">{t("Cobble")}</span>
        <button type="button" className="cb-s2-icon" data-testid="script-sidebar-close" aria-label={t("Close the sidebar")} title={t("Close the sidebar")} onClick={onClose}><PanelLeftClose aria-hidden /></button>
      </div>
      <button type="button" className="cb-s2-new" data-testid="script-new-video" disabled={busy} onClick={() => { setBusy(true); void startPlanVideo().finally(() => setBusy(false)); }}>
        <Plus aria-hidden /> {t("New video")}
      </button>
      <a className="cb-s2-side-link" href="#/home" data-testid="script-home"><Home aria-hidden /> {t("Home")}</a>
      <h2 className="cb-s2-side-title">{t("Videos")}</h2>
      <ul className="cb-s2-videos">
        {sorted.map((video) => {
          const stage = video.id === currentId ? "planning" : stageOfSaved(video);
          return (
            <li key={video.id}>
              <button type="button" data-testid="script-video" data-current={video.id === currentId || undefined} aria-current={video.id === currentId ? "page" : undefined}
                onClick={() => { if (video.id !== currentId) openVideo(video, stage); }}>
                <span className="name">{video.name || t("Untitled video")}</span>
                <span className="stage">{t(SIDEBAR_STAGE[stage])}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="cb-s2-side-foot">
        <ProfileMenu onStyle={() => setStyle(true)} />
        {style && <YourStyle onClose={() => setStyle(false)} />}
      </div>
    </nav>
  );
}
