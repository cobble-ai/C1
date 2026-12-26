/** One of the person's videos: its picture, name, when, how long, and what comes next. The rest is behind "…". */
import { useState } from "react";
import { ChevronRight, Clapperboard, MoreHorizontal, PenLine } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import type { SavedProject } from "../../services/projects";
import { NEXT_ACTION, NEXT_LABEL, STAGE_LABEL, type NextAction, type Stage } from "../../video-plan/project-stage";
import { BuildCardLine } from "../video-plan/cut/BuildCardLine";
import { useAway } from "../../hooks/use-away";

export interface CardActions {
  open: (project: SavedProject) => void;
  next: (project: SavedProject, action: NextAction) => void;
  rename: (project: SavedProject, name: string) => Promise<unknown>;
  duplicate: (project: SavedProject) => void;
  remove: (project: SavedProject) => Promise<unknown>;
}

/** The next step in a word or two; the button's name says it in full. */
const SHORT: Record<NextAction, string> = { script: "Script", "add-clips": "Add clips", "make-cut": "Make the cut", open: "Open", "plan-next": "Plan the next" };

export function VideoCard({ project, stage, length, when, busy, locked, isOpen, act }: {
  project: SavedProject; stage: Stage; length: string; when: { short: string; long: string }; busy: boolean; locked: boolean; isOpen: boolean; act: CardActions;
}) {
  const t = useT();
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const box = useAway(menu, () => setMenu(false));
  const action = NEXT_ACTION[stage];
  const pick = (work: () => void) => () => { setMenu(false); work(); };
  return (
    <li data-testid="project-card" data-stage={stage} className="cb-home-card">
      <button type="button" aria-label={t("Open {name}", { name: project.name })} disabled={locked} onClick={() => act.open(project)} className="cb-home-thumb">
        {project.thumbnailUrl ? <img src={project.thumbnailUrl} alt="" /> : <span className="cb-home-blank" aria-hidden>{project.clipCount ? <Clapperboard /> : <PenLine />}</span>}
      </button>
      {length && <span className="cb-home-length" data-testid="project-length">{length}</span>}
      <div className="cb-home-meta">
        {renaming ? (
          <form onSubmit={(event) => { event.preventDefault(); void act.rename(project, String(new FormData(event.currentTarget).get("name") ?? "")).then(() => setRenaming(false)); }}>
            <input name="name" aria-label={t("Video name")} defaultValue={project.name} autoFocus onFocus={(event) => event.target.select()} onKeyDown={(event) => { if (event.key === "Escape") setRenaming(false); }} className="cb-home-rename" />
          </form>
        ) : (
          <div className="cb-home-title">
            <div className="cb-home-name" title={project.name}>{project.name}</div>
            <div className="cb-hm" ref={box}>
              <button type="button" className="cb-round" data-small data-testid="project-more" aria-haspopup="menu" aria-expanded={menu} aria-label={t("More for {name}", { name: project.name })} disabled={locked} onClick={() => setMenu((on) => !on)}><MoreHorizontal aria-hidden /></button>
              {menu && (
                <ul className="cb-hm-list" role="menu">
                  <li role="none"><button type="button" role="menuitem" onClick={pick(() => act.open(project))}>{t("Open")}</button></li>
                  <li role="none"><button type="button" role="menuitem" onClick={pick(() => setRenaming(true))}>{t("Rename")}</button></li>
                  <li role="none"><button type="button" role="menuitem" onClick={pick(() => act.duplicate(project))}>{t("Duplicate")}</button></li>
                  {!isOpen && <li role="none"><button type="button" role="menuitem" onClick={pick(() => setDeleting(true))}>{t("Delete")}</button></li>}
                </ul>
              )}
            </div>
          </div>
        )}
        {deleting ? (
          <div className="cb-home-confirm" role="alertdialog" aria-label={t("Delete {name}?", { name: project.name })}>
            <p>{t("Delete for good? Your clips stay.")}</p>
            <button type="button" data-testid="project-delete-confirm" className="cb-tap cb-home-danger" disabled={locked} onClick={() => void act.remove(project).then(() => setDeleting(false))}>{t("Delete")}</button>
            <button type="button" className="cb-tap" data-quiet autoFocus onClick={() => setDeleting(false)}>{t("Keep it")}</button>
          </div>
        ) : (
          <div className="cb-home-sub">
            <span className="cb-stage" data-testid="project-stage" data-stage={stage}>{t(STAGE_LABEL[stage])}</span>
            <time title={when.long} data-own>{busy ? t("Working…") : when.short}</time>
            {action !== "open" && <button type="button" className="cb-tap cb-next" data-testid="project-next" data-action={action} aria-label={`${t(NEXT_LABEL[action])}: ${project.name}`} disabled={locked} onClick={() => act.next(project, action)}>{t(SHORT[action])}<ChevronRight aria-hidden /></button>}
          </div>
        )}
        <BuildCardLine projectId={project.id} />
      </div>
    </li>
  );
}
