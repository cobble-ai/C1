import { useEffect, useRef, useState } from "react";
import { Button } from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import type { AutoSaveMetadata } from "../../services/auto-save";
import { deleteProject, duplicateProject, groupSaves, listProjects, noteOpened, openedTimes, renameProject, type SavedProject } from "../../services/projects";

interface Props {
  saves: readonly AutoSaveMetadata[];
  /** Open a save. False means it could not be opened. */
  onOpen: (saveId: string) => boolean | void | Promise<boolean | void>;
  onNew: () => void;
  /** Back to the project that is open. Absent when none is. */
  onClose?: () => void;
  /** The open project, which cannot be deleted from here. */
  openId?: string;
}

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

type Translate = (source: string, vars?: Record<string, string | number>) => string;
const plain: Translate = (source, vars) => source.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? ""));

export function editedLabel(at: number, now: number, t: Translate = plain): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return t("Edited just now");
  if (minutes < 60) return t("Edited {minutes} min ago", { minutes });
  return t("Edited {date}", { date: date.format(at) });
}

export function openedLabel(at: number, now: number, t: Translate = plain): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return t("Opened just now");
  if (minutes < 60) return t("Opened {minutes} min ago", { minutes });
  return t("Opened {date}", { date: date.format(at) });
}

/** The newer of when it was last opened and last edited, in words. */
export function whenLabel(project: SavedProject, opened: number | undefined, now: number, t: Translate = plain): string {
  return opened !== undefined && opened > project.editedAt ? openedLabel(opened, now, t) : editedLabel(project.editedAt, now, t);
}

const lastTouched = (project: SavedProject, opened: Record<string, number>) => Math.max(project.editedAt, opened[project.id] ?? 0);

/** Most recently opened or edited first. */
export function sortProjects(projects: readonly SavedProject[], opened: Record<string, number>): SavedProject[] {
  return [...projects].sort((a, b) => lastTouched(b, opened) - lastTouched(a, opened));
}

/** The projects saved in this browser. Shown on launch when there are any. */
export function ProjectsPage({ saves, onOpen, onNew, onClose, openId }: Props) {
  const t = useT();
  const [projects, setProjects] = useState<SavedProject[]>(() => groupSaves(saves));
  const [opened, setOpened] = useState(openedTimes);
  const [busy, setBusy] = useState("");
  const [renaming, setRenaming] = useState("");
  const [deleting, setDeleting] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const working = useRef(false);

  useEffect(() => setProjects(groupSaves(saves)), [saves]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const run = async (id: string, work: () => Promise<unknown>, refresh = true) => {
    if (working.current) return;
    working.current = true;
    setBusy(id);
    setError("");
    try {
      await work();
      if (refresh) setProjects(await listProjects());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("That did not work. Try again."));
    } finally {
      working.current = false;
      setBusy("");
      setNow(Date.now());
    }
  };

  const open = (project: SavedProject) => run(project.id, async () => {
    if (project.id === openId && onClose) {
      noteOpened(project.id);
      return onClose();
    }
    if ((await onOpen(project.saveId)) === false) throw new Error(t("“{name}” could not be opened. Nothing was changed. Try again.", { name: project.name }));
    noteOpened(project.id);
    setOpened(openedTimes());
  }, false);
  const shown = sortProjects(projects, opened);

  return (
    <div role="dialog" aria-label={t("Your projects")} data-testid="projects-page" className="fixed inset-0 z-[60] overflow-y-auto bg-background text-fg">
      <div className="mx-auto w-full max-w-5xl px-6 py-10">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 flex-1 text-2xl font-semibold">{t("Your projects")}</h1>
          <Button type="button" disabled={busy !== ""} onClick={onNew}>{t("New project")}</Button>
          {onClose && <Button type="button" variant="ghost" disabled={busy !== ""} onClick={onClose} aria-label={t("Close projects")}>{t("Back to editor")}</Button>}
        </div>
        {error && <p role="alert" className="mb-4 text-sm text-red-400">{error}</p>}
        {!projects.length && <p className="text-sm text-fg-2">{t("No projects yet. Start a new one.")}</p>}
        <ul className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
          {shown.map((project) => (
            <li key={project.id} data-testid="project-card" className="overflow-hidden rounded-lg border border-border bg-bg-1">
              <button type="button" aria-label={t("Open {name}", { name: project.name })} disabled={busy !== ""} onClick={() => void open(project)} className="grid aspect-video w-full place-items-center bg-black">
                {project.thumbnailUrl
                  ? <img src={project.thumbnailUrl} alt="" className="h-full w-full object-contain" />
                  : <span className="text-xs text-fg-2">{t("No picture yet")}</span>}
              </button>
              <div className="p-3">
                {renaming === project.id ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      const name = new FormData(event.currentTarget).get("name");
                      void run(project.id, () => renameProject(project, String(name ?? ""))).then(() => setRenaming(""));
                    }}
                  >
                    <input name="name" aria-label={t("Project name")} defaultValue={project.name} autoFocus onKeyDown={(event) => { if (event.key === "Escape") setRenaming(""); }} className="w-full rounded border border-border bg-bg px-2 py-1 text-sm" />
                  </form>
                ) : <div className="truncate text-sm font-medium" title={project.name}>{project.name}</div>}
                <div className="text-xs text-fg-2">{busy === project.id ? t("Working…") : whenLabel(project, opened[project.id], now, t)}</div>
                {deleting === project.id ? (
                  <div className="mt-2 text-xs">
                    <p className="mb-1">{t("Delete this project and its media from this browser? Your original files stay. This cannot be undone.")}</p>
                    <button type="button" data-testid="project-delete-confirm" className="mr-3 text-red-400" disabled={busy !== ""} onClick={() => void run(project.id, () => deleteProject(project)).then(() => setDeleting(""))}>{t("Delete")}</button>
                    <button type="button" onClick={() => setDeleting("")}>{t("Keep it")}</button>
                  </div>
                ) : (
                  <div className="mt-2 flex gap-3 text-xs text-fg-2">
                    <button type="button" className="hover:text-fg" disabled={busy !== ""} onClick={() => void open(project)}>{t("Open")}</button>
                    <button type="button" className="hover:text-fg" disabled={busy !== ""} onClick={() => setRenaming(project.id)}>{t("Rename")}</button>
                    <button type="button" className="hover:text-fg" disabled={busy !== ""} onClick={() => void run(project.id, () => duplicateProject(project))}>{t("Duplicate")}</button>
                    {project.id !== openId && <button type="button" className="hover:text-fg" disabled={busy !== ""} onClick={() => setDeleting(project.id)}>{t("Delete")}</button>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
