import { FolderClosed, Home, Laptop, Palette, Plus } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../../stores/project-store";
import { useVersions } from "../../../stores/versions-store";
import { switchToVersion } from "../../../agent-bridge/version-timeline";
import { useRouter } from "../../../hooks/use-router";
import { SHOW_PROJECTS } from "../../../hooks/useProjectRecovery";

/**
 * The projects sidebar, where Projects moved from the title bar. Folded by default; the sidebar icon at the top left opens it.
 * Home, all projects and Style, then the open project with its versions under it.
 */
export function ProjectsNav() {
  const t = useT();
  const { navigate } = useRouter();
  const name = useProjectStore((state) => state.project.name);
  const set = useVersions((state) => state.set);
  return (
    <nav aria-label={t("Projects")} data-testid="projects-nav" className="cb-nav">
      <button type="button" className="cb-nav-item" onClick={() => navigate("welcome")}><Home aria-hidden />{t("Home")}</button>
      <button type="button" className="cb-nav-item" data-testid="open-projects" onClick={() => window.dispatchEvent(new Event(SHOW_PROJECTS))}><FolderClosed aria-hidden />{t("All projects")}</button>
      <button type="button" className="cb-nav-item" onClick={() => window.dispatchEvent(new Event("cobble:style"))}><Palette aria-hidden />{t("Style")}</button>
      <div className="cb-nav-group">
        <span>{t("Open projects")}</span>
        <button type="button" className="cb-nav-add" aria-label={t("New project")} title={t("New project")} onClick={() => navigate("new")}><Plus aria-hidden /></button>
      </div>
      <div className="cb-nav-item" data-on="true" title={name}><FolderClosed aria-hidden /><span className="truncate">{name}</span></div>
      {set.versions.map((version) => (
        <button key={version.id} type="button" className="cb-nav-item cb-nav-sub" data-testid="nav-version" data-on={version.id === set.currentId}
          aria-current={version.id === set.currentId ? "true" : undefined} onClick={() => switchToVersion(version.id)}>
          <span className="truncate">{version.id === set.mainId ? t("Main") : version.name}</span>
        </button>
      ))}
      <div className="cb-nav-foot"><Laptop aria-hidden />{t("On this computer")}</div>
    </nav>
  );
}
