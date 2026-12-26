/** One of the person's videos: a picture, its name, and what to do next. A tap does that; the rest is behind “…”. */
import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import type { SavedProject } from "../../services/projects";
import { NEXT_ACTION, NEXT_LABEL, type NextAction, type Stage } from "../../video-plan/project-stage";
import { BuildCardLine } from "../video-plan/cut/BuildCardLine";
import { useAway } from "../../hooks/use-away";

/** Home's own next step: a script that's done is filmed first, and its clips are added after. */
export type HomeAction = NextAction | "film";
export interface CardActions {
  open: (project: SavedProject) => void;
  next: (project: SavedProject, action: HomeAction) => void;
  rename: (project: SavedProject, name: string) => Promise<unknown>;
  duplicate: (project: SavedProject) => void;
  remove: (project: SavedProject) => Promise<unknown>;
}

/** What to do next, in the words on the card. */
export const HOME_NEXT: Record<Stage, string> = {
  planning: "Finish the script", "needs-clips": "Ready to film", "ready-to-cut": "Make the cut", editing: "Finish the cut", exported: "Done",
};
const TAP: Record<Stage, HomeAction> = { planning: "script", "needs-clips": "film", "ready-to-cut": "make-cut", editing: "open", exported: "open" };

export function VideoCard({ project, name, stage, about, busy, locked, isOpen, empty, act }: {
  project: SavedProject;
  /** What it's called on Home: its name, or a plain one while it has none. */
  name: string;
  stage: Stage;
  /** When, and how long, for the pointer. */
  about: string;
  busy: boolean; locked: boolean; isOpen: boolean;
  /** Nothing in it at all. */
  empty?: boolean;
  act: CardActions;
}) {
  const t = useT();
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const box = useAway(menu, () => setMenu(false));
  const next = empty ? t("Nothing in it yet") : t(HOME_NEXT[stage]);
  const more = NEXT_ACTION[stage];
  const pick = (work: () => void) => () => { setMenu(false); work(); };
  const item = (label: string, work: () => void, props: { testId?: string; action?: string } = {}) => <li key={label} role="none"><button type="button" role="menuitem" data-testid={props.testId} data-action={props.action} onClick={pick(work)}>{label}</button></li>;
  return (
    <li data-testid="project-card" data-stage={stage} data-menu={menu || undefined} className="cb-video">
      <button type="button" className="cb-video-go" data-testid="project-next" data-action={TAP[stage]} title={about} aria-label={`${name}. ${next}`} disabled={locked} onClick={() => (empty ? act.open(project) : act.next(project, TAP[stage]))}>
        <span className="cb-video-pic">
          {project.thumbnailUrl ? <img src={project.thumbnailUrl} alt="" /> : <span className="cb-video-hook" data-testid="project-hook" data-own aria-hidden>{project.words || name}</span>}
        </span>
        <span className="cb-video-words">
          <b data-testid="project-name" data-own>{name}</b>
          <span data-testid="project-stage" data-stage={stage}>{busy ? t("Working…") : next}</span>
          <BuildCardLine projectId={project.id} />
        </span>
      </button>
      <div className="cb-hm cb-video-more" ref={box}>
        <button type="button" className="cb-round" data-testid="project-more" aria-haspopup="menu" aria-expanded={menu} aria-label={t("More for {name}", { name })} disabled={locked} onClick={() => setMenu((on) => !on)}><MoreHorizontal aria-hidden /></button>
        {menu && (
          <ul className="cb-hm-list" role="menu">
            {item(t("Open"), () => act.open(project))}
            {!empty && more === "add-clips" && item(t(NEXT_LABEL[more]), () => act.next(project, more), { testId: "project-add-clips", action: more })}
            {!empty && more === "plan-next" && item(t(NEXT_LABEL[more]), () => act.next(project, more), { testId: "project-plan-next", action: more })}
            {item(t("Rename"), () => setRenaming(true))}
            {item(t("Duplicate"), () => act.duplicate(project))}
            {!isOpen && item(t("Delete"), () => setDeleting(true))}
          </ul>
        )}
      </div>
      {renaming && (
        <form className="cb-video-over" onSubmit={(event) => { event.preventDefault(); void act.rename(project, String(new FormData(event.currentTarget).get("name") ?? "")).then(() => setRenaming(false)); }}>
          <input name="name" aria-label={t("Video name")} defaultValue={name} autoFocus onFocus={(event) => event.target.select()} onBlur={() => setRenaming(false)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setRenaming(false); } }} />
        </form>
      )}
      {deleting && (
        <div className="cb-video-over" role="alertdialog" aria-label={t("Delete {name}?", { name })} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setDeleting(false); } }}>
          <p>{t("Delete for good? Your clips stay.")}</p>
          <button type="button" data-testid="project-delete-confirm" className="cb-tap cb-home-danger" disabled={locked} onClick={() => void act.remove(project).then(() => setDeleting(false))}>{t("Delete")}</button>
          <button type="button" className="cb-tap" data-quiet autoFocus onClick={() => setDeleting(false)}>{t("Keep it")}</button>
        </div>
      )}
    </li>
  );
}
